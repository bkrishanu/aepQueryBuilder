// Direct Connection target policy, TLS verification, CORS and rate limits —
// with a fake pg driver, so no connection is ever made. Runs with the default
// policy plus two public hosts used as allowed targets (needs DNS).
const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const { startBackend, mockModule } = require('./helpers/backend')

const connects = []
class FakeClient {
  constructor(cfg) { this.cfg = cfg; this.processID = 1; this.secretKey = 2 }
  on() {}
  async connect() { connects.push({ host: this.cfg.host, port: this.cfg.port, tlsVerify: this.cfg.ssl?.rejectUnauthorized, servername: this.cfg.ssl?.servername }) }
  async end() {}
}

let api
// refused attempts so far: only those count towards the rate limit
let connectAttempts = 0
const connectDirect = async (host, port = '5432') => {
  const r = await api.request('POST', '/connect/direct', { host, port, dbName: 'db', user: 'u', password: 'p' })
  if (r.status >= 400) connectAttempts++
  return r
}

before(async () => {
  mockModule('pg', { Client: FakeClient, Query: class {} })
  api = await startBackend(4123, {
    // the default (*.platform-query.adobe.io) plus two public hosts to connect "successfully"
    DIRECT_ALLOWED_HOSTS: '*.platform-query.adobe.io,platform.adobe.io,example.com',
    // explicit, so a developer's backend/.env can't change them
    DIRECT_ALLOW_PRIVATE: 'false',
    DIRECT_ALLOWED_PORTS: '80,5432',
  })
})

for (const [name, host, port] of [
  ['a host not on the allow-list', 'not-allowed.example.org', '5432'],
  ['localhost', 'localhost', '5432'],
  ['the cloud metadata address', '169.254.169.254', '80'],
  ['a look-alike domain', 'evil.platform-query.adobe.io.attacker.example', '80'],
  ['a port not on the allow-list', 'example.com', '22'],
]) {
  test(`blocks ${name}`, async () => {
    const before = connects.length
    const r = await connectDirect(host, port)
    assert.equal(r.status, 403, r.text)
    assert.equal(connects.length, before, 'the driver was never called')
  })
}

test('blocks an unknown Query Service tenant (resolves to a loopback address)', async () => {
  const before = connects.length
  const r = await connectDirect('no-such-tenant-zq7x.platform-query.adobe.io', '80')
  assert.notEqual(r.status, 200, r.text) // 403 when DNS answers 127.0.0.2; an error when offline
  assert.equal(connects.length, before)
})

test('an allowed host reaches the driver; TLS is verified for adobe.io only', async () => {
  let r = await connectDirect('example.com', '5432')
  assert.equal(r.status, 200, r.text)
  assert.equal(connects.at(-1).tlsVerify, false)
  r = await connectDirect('platform.adobe.io', '80')
  assert.equal(r.status, 200, r.text)
  assert.equal(connects.at(-1).tlsVerify, true)
})

test('connects to the address the policy checked, with the host name kept for TLS (no DNS rebinding)', async () => {
  const r = await connectDirect('example.com', '5432')
  assert.equal(r.status, 200, r.text)
  const { host, servername } = connects.at(-1)
  assert.ok(require('net').isIP(host), `connected to "${host}", not an IP address`)
  assert.equal(servername, 'example.com')
})

test('no CORS headers are sent to other origins', async () => {
  const res = await fetch(`${api.base}/session`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  })
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

test('/api/config reports in-memory rate limits when no shared store is set', async () => {
  const r = await api.request('GET', '/config')
  assert.equal(r.data.rateLimitStore, 'memory')
})

test('API answers carry nosniff, no-framing and no-store headers', async () => {
  const res = await fetch(`${api.base}/config`)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('the framework is not advertised', async () => {
  const res = await fetch(`${api.base}/config`)
  assert.equal(res.headers.get('x-powered-by'), null)
})

const post = (route, body, type = 'application/json') =>
  fetch(`${api.base}${route}`, { method: 'POST', headers: { 'Content-Type': type }, body })
const jsonError = async (res) => {
  assert.match(res.headers.get('content-type'), /application\/json/)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  return res.json()
}

test('malformed JSON gets a JSON 400, not an HTML page', async () => {
  const res = await post('/query', '{bad')
  assert.equal(res.status, 400)
  assert.equal((await jsonError(res)).code, 'BAD_JSON')
})

test('a body over 1 MB gets a readable JSON 413', async () => {
  const res = await post('/query', JSON.stringify({ queries: ['select 1 -- ' + 'x'.repeat(1_100_000)] }))
  assert.equal(res.status, 413)
  const body = await jsonError(res)
  assert.equal(body.code, 'TOO_LARGE')
  assert.match(body.error, /too large/)
})

test('long SQL under 1 MB reaches the route', async () => {
  // past the old 100 KB default: refused only for the missing session
  const res = await post('/query', JSON.stringify({ queries: ['select 1 -- ' + 'x'.repeat(500_000)] }))
  assert.equal(res.status, 401)
  assert.equal((await res.json()).code, 'SESSION_REQUIRED')
})

test('an unknown API path gets a JSON 404', async () => {
  const res = await fetch(`${api.base}/no-such-route`)
  assert.equal(res.status, 404)
  assert.equal((await jsonError(res)).code, 'NOT_FOUND')
})

test('connect/direct is rate limited at 20 refused attempts per window; connects that succeed do not count', async () => {
  let r
  while (connectAttempts < 20) {
    r = await connectDirect('not-allowed.example.org')
    assert.notEqual(r.status, 429, `limited after only ${connectAttempts} attempts`)
  }
  r = await connectDirect('not-allowed.example.org')
  assert.equal(r.status, 429)
  assert.equal(r.data.code, 'RATE_LIMITED')
})

test('session upload has its own limit; other routes are not limited', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await api.request('POST', '/session', {})).status, 400)
  assert.equal((await api.request('POST', '/session', {})).status, 429)
  assert.equal((await api.request('GET', '/config')).status, 200)
})

test('IPv6 forms that can wrap a private IPv4 address are refused too', () => {
  const { isPrivateAddress } = require('../lib/directPolicy')
  for (const a of [
    '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', // IPv4-mapped
    '::127.0.0.1', '::1', '::',                   // IPv4-compatible, loopback, unspecified
    '64:ff9b::a9fe:a9fe', '64:ff9b:1::1',         // NAT64
    '2002:7f00:1::1', '2001:0:4136:e378::1',      // 6to4, Teredo
    'fec0::1', '100::1', '2001:db8::1', 'fd00::1', 'fe80::1', 'ff02::1',
    '192.0.2.1', '198.51.100.1', '203.0.113.1', '100.64.0.1',
  ]) assert.equal(isPrivateAddress(a), true, a)
  for (const a of ['8.8.8.8', '52.1.2.3', '2600::1', '2a00:1450:4001::1', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateAddress(a), false, a)
  }
})
