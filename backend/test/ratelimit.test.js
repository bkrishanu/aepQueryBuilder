// Shared rate-limit counters: the limiter uses a Redis REST store (a fake
// Upstash server here) so attempts counted by one server instance count on
// every other. The pg driver is faked, so no database is contacted.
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
