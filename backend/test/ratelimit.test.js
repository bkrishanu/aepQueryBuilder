// The shared Redis database (a fake Upstash server here): rate-limit counters,
// so attempts counted by one server instance count on every other, and the
// list of ended sessions. The pg driver is faked, so no database is contacted.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { startBackend, mockModule } = require('./helpers/backend')

// ── fake Upstash REST API: POST /pipeline [[cmd, ...args], …] ───────────────
const TOKEN = 'test-token'
const data = new Map() // key → { value, expiresAt }
let down = false
const commands = []
const live = (k) => { const e = data.get(k); if (e && e.expiresAt && e.expiresAt <= Date.now()) data.delete(k); return data.get(k) }
const run = ([cmd, k, ...args]) => {
  commands.push(cmd)
  switch (cmd) {
    case 'INCR': case 'DECR': {
      const e = live(k) || { value: 0 }
      e.value += cmd === 'INCR' ? 1 : -1
      data.set(k, e)
      return e.value
    }
    case 'PEXPIRE': {
      const e = live(k)
      if (!e || (args[1] === 'NX' && e.expiresAt)) return 0
      e.expiresAt = Date.now() + Number(args[0])
      return 1
    }
    case 'PTTL': { const e = live(k); return !e ? -2 : e.expiresAt ? e.expiresAt - Date.now() : -1 }
    case 'DEL': return data.delete(k) ? 1 : 0
    case 'SET': {
      assert.equal(args[1], 'PX')
      data.set(k, { value: args[0], expiresAt: Date.now() + Number(args[2]) })
      return 'OK'
    }
    case 'EXISTS': return live(k) ? 1 : 0
    case 'EVAL': {
      // only the store's take-back script: DECR, and delete the counter at 0 or below
      const { TAKE_BACK_SCRIPT } = require('../lib/rateLimitStore')
      assert.equal(k, TAKE_BACK_SCRIPT)
      assert.equal(args[0], '1')
      const key = args[1]
      const e = live(key) || { value: 0 }
      e.value -= 1
      if (e.value <= 0) data.delete(key)
      else data.set(key, e)
      return e.value
    }
    default: throw new Error(`unknown command ${cmd}`)
  }
}
const redis = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => { body += c })
  req.on('end', () => {
    if (down) { res.writeHead(503); return res.end() }
    if (req.url !== '/pipeline' || req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401); return res.end() }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(JSON.parse(body).map(c => ({ result: run(c) }))))
  })
})

let api
before(async () => {
  await new Promise(r => redis.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${redis.address().port}`
  mockModule('pg', { Client: class { on() {} async connect() {} async end() {} }, Query: class {} })
  // Adobe IMS accepts any credentials here, so a sign-in succeeds
  mockModule('axios', { post: async () => ({ data: { access_token: 'fake-token' } }), get: async () => { throw new Error('unexpected GET') } })
  api = await startBackend(4124, {
    RATE_LIMIT_REDIS_URL: url,
    RATE_LIMIT_REDIS_TOKEN: TOKEN,
    DIRECT_ALLOWED_HOSTS: 'not-allowed-only.invalid',
    DIRECT_ALLOW_PRIVATE: 'false',
    DIRECT_ALLOWED_PORTS: '80,5432',
  })
})
after(() => redis.close())

const attempt = () => api.request('POST', '/connect/direct', { host: 'blocked.example.org', port: '5432', dbName: 'd', user: 'u', password: 'p' })

test('/api/config reports the shared store', async () => {
  const r = await api.request('GET', '/config')
  assert.equal(r.data.rateLimitStore, 'shared')
})

test('attempts are counted in the shared store, with the window set once', async () => {
  const r = await attempt()
  assert.equal(r.status, 403, r.text)
  assert.deepEqual(commands, ['INCR', 'PEXPIRE', 'PTTL'])
  const [key] = data.keys()
  assert.match(key, /^aepqb:rl:direct:[\w-]{43}$/, 'prefixed per route; the address is hashed, never stored')
  assert.ok(!key.includes('127.0.0.1'))
})

test('attempts counted by another instance count here too', async () => {
  // another server instance: its own store object, the same database
  const { RedisRestStore } = require('../lib/rateLimitStore')
  const other = new RedisRestStore('direct', { url: `http://127.0.0.1:${redis.address().port}`, token: TOKEN })
  other.init({ windowMs: 15 * 60 * 1000 })
  for (let i = 0; i < 19; i++) await other.increment('127.0.0.1') // 1 here + 19 there = the limit
  const r = await attempt()
  assert.equal(r.status, 429, r.text)
  assert.equal(r.data.code, 'RATE_LIMITED')
})

test('a sign-in that succeeds is taken off the shared counter again', async () => {
  commands.length = 0
  const r = await api.request('POST', '/session', { API_KEY: 'k', CLIENT_SECRET: 's', SCOPES: 'openid', IMS_ORG: 'ORG@AdobeOrg' })
  assert.equal(r.status, 200, r.text)
  // taken off once the answer has been sent
  for (let i = 0; i < 40 && !commands.includes('EVAL'); i++) await new Promise(res => setTimeout(res, 25))
  assert.ok(commands.includes('INCR') && commands.includes('EVAL'), commands.join(' '))
  // back to no attempts: the counter is gone rather than left at 0
  assert.equal([...data.keys()].filter(k => k.startsWith('aepqb:rl:session:') && live(k)).length, 0)
})

test('a success taken back after its window ended leaves no counter behind', async () => {
  const { RedisRestStore } = require('../lib/rateLimitStore')
  const store = new RedisRestStore('window-edge', { url: `http://127.0.0.1:${redis.address().port}`, token: TOKEN })
  store.init({ windowMs: 50 })
  await store.increment('10.0.0.1')
  await new Promise(res => setTimeout(res, 80)) // the window ends while the sign-in is checked
  await store.decrement('10.0.0.1')
  // a plain DECR would have left -1 with no expiry: an extra attempt, kept forever
  assert.equal([...data.keys()].filter(k => k.startsWith('aepqb:rl:window-edge:')).length, 0)
  const next = await store.increment('10.0.0.1')
  assert.equal(next.totalHits, 1, 'the next attempt starts a new window at 1')
  const [key] = [...data.keys()].filter(k => k.startsWith('aepqb:rl:window-edge:'))
  assert.ok(data.get(key).expiresAt, 'with an expiry')
})

test('taking back one of several attempts keeps the others counted', async () => {
  const { RedisRestStore } = require('../lib/rateLimitStore')
  const store = new RedisRestStore('several', { url: `http://127.0.0.1:${redis.address().port}`, token: TOKEN })
  store.init({ windowMs: 60_000 })
  for (let i = 0; i < 3; i++) await store.increment('10.0.0.2')
  await store.decrement('10.0.0.2')
  const [key] = [...data.keys()].filter(k => k.startsWith('aepqb:rl:several:'))
  assert.equal(live(key).value, 2)
  assert.ok(live(key).expiresAt, 'the window is kept')
})

test('each route has its own counter', async () => {
  // /api/session is not limited by /connect/direct's attempts (400: the body is empty, but it was let through)
  const r = await api.request('POST', '/session', {})
  assert.equal(r.status, 400, r.text)
})

test('if the store is unreachable, requests are let through rather than refused', async () => {
  // the counter is over the limit (previous test), so a 403 rather than a 429 means the store was skipped
  down = true
  const error = console.error
  console.error = () => {} // express-rate-limit logs the store error
  try {
    const r = await attempt()
    assert.equal(r.status, 403, r.text)
  } finally {
    console.error = error
    down = false
  }
})

// ── ended sessions ──────────────────────────────────────────────────────────
test('an ended session is listed in the shared database until its cookie would expire', async () => {
  const { endSession, isSessionEnded, SHARED } = require('../lib/revocation')
  assert.equal(SHARED, true)
  await endSession('sid-ended-here', Date.now() + 60_000)
  const e = data.get('aepqb:ended:sid-ended-here')
  assert.ok(e, 'listed under its id')
  assert.ok(e.expiresAt > Date.now() + 55_000 && e.expiresAt <= Date.now() + 60_000)
  assert.equal(await isSessionEnded('sid-ended-here'), true)
  assert.equal(await isSessionEnded('sid-never-ended'), false)
})

test('a session ended by another instance is refused here too', async () => {
  const { isSessionEnded } = require('../lib/revocation')
  // another instance wrote it straight to the database
  data.set('aepqb:ended:sid-ended-elsewhere', { value: '1', expiresAt: Date.now() + 60_000 })
  assert.equal(await isSessionEnded('sid-ended-elsewhere'), true)
})

test('if the database is unreachable, sessions are let through rather than refused', async () => {
  const { isSessionEnded } = require('../lib/revocation')
  data.set('aepqb:ended:sid-unreachable', { value: '1', expiresAt: Date.now() + 60_000 })
  down = true
  const error = console.error
  const logged = []
  console.error = (line) => logged.push(line)
  try {
    assert.equal(await isSessionEnded('sid-unreachable'), false)
    assert.equal(await isSessionEnded('sid-unreachable'), false)
    assert.equal(await isSessionEnded('sid-unreachable'), false)
    // reported once, not once per request
    assert.equal(logged.filter(l => /Ended-session check failed/.test(l)).length, 1)
  } finally {
    console.error = error
    down = false
  }
})
