// Direct Connection end to end against a fake PostgreSQL server: the cookie
// session, query streaming, SQL errors, cancel and the statement timeout.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { startBackend } = require('./helpers/backend')
const { startFakePostgres } = require('./helpers/fake-postgres')

let pg = null
let api
let creds

before(async () => {
  pg = await startFakePostgres()
  if (!pg) return
  api = await startBackend(4122, {
    DIRECT_ALLOWED_HOSTS: '127.0.0.1',
    DIRECT_ALLOWED_PORTS: String(pg.port),
    DIRECT_ALLOW_PRIVATE: 'true',
    QUERY_USE_CURSOR: 'false',
    QUERY_MAX_ROWS: '3',
    QUERY_MAX_RUN_ROWS: '5',
    QUERY_STATEMENT_TIMEOUT: '1',
    LOG_REQUESTS: 'true',
  })
  creds = { host: '127.0.0.1', port: String(pg.port), dbName: 'db', user: 'tester', password: 'pg-password-123' }
})
after(() => pg?.close())

// Every test needs the fake server; without openssl there is none, so they skip.
const pgTest = (name, opts, fn) => test(name, opts, (t) =>
  pg ? fn(t) : t.skip('openssl is not available to make the fake server certificate'))

pgTest('connect sets a sealed HttpOnly cookie and never echoes the password', {}, async () => {
  const r = await api.request('POST', '/connect/direct', creds)
  assert.equal(r.status, 200, r.text)
  assert.deepEqual(Object.keys(r.data).sort(), ['dbName', 'expiresAt', 'host', 'port', 'user'])
  assert.ok(!r.text.includes(creds.password))
  const cookie = r.setCookies.find(c => c.startsWith('aep_direct='))
  assert.ok(cookie, 'aep_direct cookie set')
  assert.match(cookie, /HttpOnly/i)
  assert.match(cookie, /SameSite=Strict/i)
  assert.match(cookie, /Path=\/api/i)
  assert.ok(!cookie.includes(creds.password))
})

pgTest('a reloaded page can ask which Direct Connection the cookie holds — never the password', {}, async () => {
  const r = await api.request('GET', '/connect/direct')
  assert.equal(r.status, 200, r.text)
  assert.deepEqual(Object.keys(r.data).sort(), ['dbName', 'expiresAt', 'host', 'port', 'user'])
  assert.equal(r.data.host, creds.host)
  assert.ok(!r.text.includes(creds.password))
  const anon = await new api.constructor(api.base).request('GET', '/connect/direct')
  assert.equal(anon.status, 401)
  assert.equal(anon.data.code, 'DIRECT_SESSION_REQUIRED')
})

pgTest('a rejected login returns an error and no cookie', {}, async () => {
  const fresh = await startClientLike(api)
  const r = await fresh.request('POST', '/connect/direct', { ...creds, user: 'reject' })
  assert.equal(r.status, 500)
  assert.match(r.data.error, /password authentication failed/)
  assert.ok(!r.setCookies.some(c => c.startsWith('aep_direct=') && !c.startsWith('aep_direct=;')))
})

pgTest('missing fields are rejected before connecting', {}, async () => {
  const r = await api.request('POST', '/connect/direct', { ...creds, dbName: '' })
  assert.equal(r.status, 400)
})

pgTest('each request logs one JSON line without SQL, passwords or error text', {}, async () => {
  const lines = []
  const log = console.log
  console.log = (line) => lines.push(String(line))
  try {
    await api.request('POST', '/connect/direct', creds)
    await api.query('/query/direct', { queries: ["select 'private literal' as x", 'selec error'] })
    await new Promise(r => setTimeout(r, 50)) // the line is written when the response closes
  } finally {
    console.log = log
  }
  const entries = lines.map(l => JSON.parse(l))
  const connect = entries.find(e => e.path === '/api/connect/direct')
  assert.equal(connect.status, 200)
  const run = entries.find(e => e.path === '/api/query/direct')
  assert.equal(run.method, 'POST')
  assert.equal(run.status, 200)
  assert.equal(run.host, '127.0.0.1')
  assert.equal(run.statements, 2)
  assert.equal(run.rows, 1)
  assert.equal(run.errors, 1)
  assert.deepEqual(run.errorCodes, ['42601'])
  assert.equal(typeof run.ms, 'number')
  for (const leak of [creds.password, 'private literal', 'syntax error', 'selec']) {
    assert.ok(!lines.some(l => l.includes(leak)), `log contains "${leak}"`)
  }
})

pgTest('a query streams columns and rows', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select 1 as x'] })
  assert.equal(r.status, 200)
  assert.equal(r.started.limits.maxRows, 3)
  assert.equal(typeof r.started.cancelToken, 'string')
  assert.equal(r.results.length, 1)
  assert.equal(r.results[0].status, 'success')
  assert.deepEqual(r.columns[0].columns.map(c => c.label), ['x'])
  assert.deepEqual(r.rows(0), [[1]])
})

pgTest('a query sent without a JSON body is refused cleanly, not with a crash', {}, async () => {
  const res = await fetch(`${api.base}/query/direct`, { method: 'POST', headers: { Cookie: api.cookieHeader(), 'Content-Type': 'text/plain' }, body: 'select 1' })
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /Query cannot be empty/)
})

pgTest('host and password in the body are ignored: the cookie decides', {}, async () => {
  const r = await api.query('/query/direct', { host: 'evil.example', password: 'other', queries: ['select 1'] })
  assert.equal(r.results[0]?.status, 'success')
})

pgTest('dates, times and timestamps come back exactly as the database sent them', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select dates'] })
  assert.equal(r.results[0]?.status, 'success', JSON.stringify(r.results))
  assert.deepEqual(r.rows(0), [[
    '2024-01-01', '10:00:00.123456', '2024-01-01 10:00:00.123456', '2024-01-01 10:00:00.123456+05:30',
    '10:00:00+05:30', '1 day 02:03:04', ['2024-01-01', '2024-12-31'], ['2024-01-01 10:00:00.5', null],
  ]])
})

pgTest('a query for a connection the page no longer holds gets 409 CONNECTION_CHANGED', {}, async () => {
  const shown = { host: creds.host, port: creds.port, dbName: creds.dbName, user: creds.user }
  assert.equal((await api.query('/query/direct', { expect: shown, queries: ['select 1'] })).results[0]?.status, 'success')
  // another tab of the same browser connects to another database
  assert.equal((await api.request('POST', '/connect/direct', { ...creds, dbName: 'other' })).status, 200)
  const r = await api.request('POST', '/query/direct', { expect: shown, queries: ['select 1'] })
  assert.equal(r.status, 409)
  assert.equal(r.data.code, 'CONNECTION_CHANGED')
  assert.equal((await api.request('POST', '/query/direct', { expect: 'nonsense', queries: ['select 1'] })).status, 409)
  // the tab showing the new connection still runs
  assert.equal((await api.query('/query/direct', { expect: { ...shown, dbName: 'other' }, queries: ['select 1'] })).results[0]?.status, 'success')
  assert.equal((await api.request('POST', '/connect/direct', creds)).status, 200)
})

pgTest('duplicate column names keep both values with distinct labels', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select dup'] })
  assert.deepEqual(r.columns[0].columns.map(c => c.label), ['_id', '_id (2)'])
  assert.deepEqual(r.rows(0), [['left', 'right']])
})

pgTest('QUERY_MAX_ROWS caps a result set and marks it truncated', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select many'] })
  assert.equal(r.rows(0).length, 3)
  assert.equal(r.results[0].truncated, true)
})

pgTest('QUERY_MAX_RUN_ROWS caps the rows of the whole run, across result sets', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select many', 'select many', 'select many', 'select 1'] })
  assert.deepEqual(r.results.map(x => x.rowCount), [3, 2, 0, 0])
  assert.deepEqual(r.results.map(x => !!x.truncated), [true, true, true, true])
  // the first stopped at its own limit, the rest at the run's
  assert.deepEqual(r.results.map(x => !!x.runLimit), [false, true, true, true])
  assert.ok(r.results.every(x => x.status === 'success'))
  // a new run starts with a fresh budget
  const again = await api.query('/query/direct', { queries: ['select many'] })
  assert.equal(again.rows(0).length, 3)
  assert.ok(!again.results[0].runLimit)
})

pgTest('one statement with two result sets gives two entries', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select two sets'] })
  assert.equal(r.results.length, 2)
  assert.deepEqual(r.rows(1), [['x'], ['y']])
})

pgTest('a SQL error is reported in its entry and the run continues', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['selec error', 'select 1'] })
  const [bad, good] = r.results
  assert.equal(bad.status, 'error')
  assert.equal(bad.code, '42601')
  assert.equal(bad.position, 1)
  assert.equal(bad.httpStatus, 400)
  assert.equal(good.status, 'success')
})

pgTest('empty and oversized requests are rejected with 400', {}, async () => {
  assert.equal((await api.request('POST', '/query/direct', { queries: ['  '] })).status, 400)
  assert.equal((await api.request('POST', '/query/direct', { queries: Array(101).fill('select 1') })).status, 400)
})

pgTest('Cancel stops the running statement and skips the rest', {}, async () => {
  const res = await fetch(`${api.base}/query/direct`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: api.cookieHeader() },
    body: JSON.stringify({ queries: ['select slow', 'select 1'] }),
  })
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const messages = []
  let buf = ''
  let cancelled = false
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
      messages.push(m)
      if (m.type === 'statement' && !cancelled) {
        cancelled = true
        const token = messages.find(x => x.type === 'started').cancelToken
        const c = await api.request('POST', '/query/cancel', { token, statement: 'select slow', startedAt: m.startedAt })
        assert.equal(c.status, 200)
        assert.equal(c.data.sent, true)
        assert.equal(c.data.api, null) // Direct mode: no Query Service API path
      }
    }
  }
  const results = messages.find(m => m.type === 'done').results
  assert.equal(results[0].status, 'cancelled')
  assert.equal(results[1].status, 'skipped')
})

pgTest('a forged cancel token is refused', {}, async () => {
  const r = await api.request('POST', '/query/cancel', { token: 'AAAA'.repeat(20) })
  assert.equal(r.status, 400)
})

pgTest('a statement over QUERY_STATEMENT_TIMEOUT is stopped and the run continues', {}, async () => {
  const r = await api.query('/query/direct', { queries: ['select slow', 'select 1'] })
  const [slow, next] = r.results
  assert.equal(slow.status, 'error')
  assert.equal(slow.timedOut, true)
  assert.equal(slow.code, '57014')
  assert.equal(slow.httpStatus, 504)
  assert.match(slow.error, /timed out after 1 s/)
  assert.equal(next.status, 'success')
  assert.ok(r.ms >= 1000 && r.ms < 4000, `took ${r.ms} ms`)
})

pgTest('a server that ignores the cancel loses the connection after the grace period', { timeout: 30000 }, async () => {
  const r = await api.query('/query/direct', { queries: ['select stubborn', 'select 1'] })
  const [stuck, next] = r.results
  assert.equal(stuck.timedOut, true)
  assert.equal(next.status, 'skipped')
  assert.ok(r.ms >= 11000 && r.ms < 16000, `took ${r.ms} ms`)
})

pgTest('/api/config reports the limits', {}, async () => {
  const r = await api.request('GET', '/config')
  assert.equal(r.data.limits.statementTimeoutMs, 1000)
  assert.equal(r.data.limits.maxRows, 3)
  assert.equal(r.data.limits.maxRunRows, 5)
})

pgTest('a tampered cookie is refused', {}, async () => {
  const forged = await startClientLike(api)
  const v = api.cookies.aep_direct
  forged.cookies.aep_direct = v.slice(0, -4) + (v.endsWith('AAAA') ? 'BBBB' : 'AAAA')
  const r = await forged.request('POST', '/query/direct', { queries: ['select 1'] })
  assert.equal(r.status, 401)
  assert.equal(r.data.code, 'DIRECT_SESSION_REQUIRED')
})

pgTest('disconnect clears the cookie and queries are refused afterwards', {}, async () => {
  const copy = startClientLike(api)
  copy.cookies.aep_direct = api.cookies.aep_direct
  assert.equal((await copy.request('GET', '/connect/direct')).status, 200)
  const d = await api.request('DELETE', '/connect/direct')
  assert.equal(d.status, 204)
  assert.equal(api.cookies.aep_direct, undefined)
  const r = await api.request('POST', '/query/direct', { queries: ['select 1'] })
  assert.equal(r.status, 401)
  assert.equal(r.data.code, 'DIRECT_SESSION_REQUIRED')
  // a copy of the cookie taken before Disconnect no longer works either
  const c = await copy.request('POST', '/query/direct', { queries: ['select 1'] })
  assert.equal(c.status, 401)
  assert.equal(c.data.code, 'DIRECT_SESSION_REQUIRED')
})

/** A second browser: same server, empty cookie jar. */
function startClientLike(client) {
  return new client.constructor(client.base)
}
