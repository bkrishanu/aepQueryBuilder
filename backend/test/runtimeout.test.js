// QUERY_RUN_TIMEOUT: a time limit on a whole run, so several slow statements
// can't outlast the host's function time limit. Fake PostgreSQL server.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { startBackend } = require('./helpers/backend')
const { startFakePostgres } = require('./helpers/fake-postgres')

let pg = null
let api

before(async () => {
  pg = await startFakePostgres()
  if (!pg) return
  api = await startBackend(4125, {
    DIRECT_ALLOWED_HOSTS: '127.0.0.1',
    DIRECT_ALLOWED_PORTS: String(pg.port),
    DIRECT_ALLOW_PRIVATE: 'true',
    QUERY_USE_CURSOR: 'false',
    QUERY_STATEMENT_TIMEOUT: '30', // well above the run limit, so only the run limit applies
    QUERY_RUN_TIMEOUT: '2',
  })
  const r = await api.request('POST', '/connect/direct', { host: '127.0.0.1', port: String(pg.port), dbName: 'db', user: 'tester', password: 'pw' })
  assert.equal(r.status, 200, r.text)
})
after(() => pg?.close())

const pgTest = (name, fn) => test(name, (t) =>
  pg ? fn(t) : t.skip('openssl is not available to make the fake server certificate'))

pgTest('/api/config reports the run limit', async () => {
  const r = await api.request('GET', '/config')
  assert.equal(r.data.limits.runTimeoutMs, 2000)
  assert.equal(r.data.limits.statementTimeoutMs, 30000)
})

pgTest('a run that reaches QUERY_RUN_TIMEOUT stops the running statement and skips the rest', async () => {
  const r = await api.query('/query/direct', { queries: ['select 1', 'select slow', 'select 1'] })
  const [first, slow, rest] = r.results
  assert.equal(first.status, 'success')
  assert.equal(slow.status, 'error')
  assert.equal(slow.timedOut, true)
  assert.equal(slow.httpStatus, 504)
  assert.match(slow.error, /run reached its 2 s time limit \(QUERY_RUN_TIMEOUT\)/)
  assert.equal(rest.status, 'skipped')
  assert.match(rest.error, /QUERY_RUN_TIMEOUT/)
  assert.ok(r.ms >= 1800 && r.ms < 5000, `took ${r.ms} ms`)
})

pgTest('a run within the limit is unaffected', async () => {
  const r = await api.query('/query/direct', { queries: ['select 1', 'select 1'] })
  assert.deepEqual(r.results.map(x => x.status), ['success', 'success'])
})
