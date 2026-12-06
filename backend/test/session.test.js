// AEP mode: the credential session cookie, Load Sandboxes (including the
// permission error) and Connect — with Adobe's APIs replaced by a fake axios,
// so nothing leaves the machine.
const { test, before, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { startBackend, mockModule } = require('./helpers/backend')

const CONFIG = {
  API_KEY: 'test-client-id',
  CLIENT_SECRET: 'test-client-secret',
  SCOPES: 'openid, AdobeID',
  IMS_ORG: 'TESTORG@AdobeOrg',
}

// ── fake Adobe ──
const calls = []
let routes
const httpError = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } })
function defaultRoutes() {
  return {
    token: (body) => body.get('client_secret') === 'wrong'
      ? Promise.reject(httpError(400, { error: 'invalid_client', error_description: 'invalid client_secret parameter' }))
      : Promise.resolve({ data: { access_token: 'fake-token' } }),
    sandboxes: () => Promise.resolve({ data: { sandboxes: [{ name: 'prod', title: 'Production', type: 'production' }, { name: 'dev', title: 'Dev' }] } }),
    sandbox: () => Promise.resolve({ data: { name: 'dev' } }),
    connectionParameters: () => Promise.resolve({ data: { host: 'acme.platform-query.adobe.io', port: 80, dbName: 'dev:all', username: 'TESTORG@AdobeOrg', token: 'pg-token' } }),
  }
}
const fakeAxios = {
  post(url, body, opts) {
    calls.push({ method: 'POST', url, headers: opts?.headers, body, timeout: opts?.timeout })
    if (url.includes('/ims/token')) return routes.token(body)
    return Promise.reject(new Error(`unexpected POST ${url}`))
  },
  get(url, opts) {
    calls.push({ method: 'GET', url, headers: opts?.headers, timeout: opts?.timeout })
    if (url.endsWith('/sandbox-management/sandboxes')) return routes.sandboxes(opts)
    if (url.includes('/sandbox-management/sandboxes/')) return routes.sandbox(url)
    if (url.endsWith('/query/connection_parameters')) return routes.connectionParameters()
    return Promise.reject(new Error(`unexpected GET ${url}`))
  },
  patch: (url) => Promise.reject(new Error(`unexpected PATCH ${url}`)),
}

let api
before(async () => {
  mockModule('axios', fakeAxios)
  mockModule('pg', { Client: class { on() {} async connect() {} async end() {} }, Query: class {} })
  api = await startBackend(4121)
})
beforeEach(() => { routes = defaultRoutes(); calls.length = 0 })

// sign in only when needed (POST /session is rate limited, though only refused attempts count)
async function ensureSession() {
  if ((await api.request('GET', '/session')).status !== 200) await signIn()
}

async function signIn(client = api) {
  const r = await client.request('POST', '/session', CONFIG)
  assert.equal(r.status, 200, r.text)
  return r
}

test('routes need a session', async () => {
  for (const route of ['/sandboxes', '/connect', '/query']) {
    const r = await new api.constructor(api.base).request('POST', route, {})
    assert.equal(r.status, 401, route)
    assert.equal(r.data.code, 'SESSION_REQUIRED')
  }
})

test('an incomplete config is rejected without calling Adobe', async () => {
  const r = await api.request('POST', '/session', { ...CONFIG, CLIENT_SECRET: '' })
  assert.equal(r.status, 400)
  assert.match(r.data.error, /CLIENT_SECRET/)
  assert.equal(calls.length, 0)
})

test('credentials IMS rejects get 401 and no cookie', async () => {
  const client = new api.constructor(api.base)
  const r = await client.request('POST', '/session', { ...CONFIG, CLIENT_SECRET: 'wrong' })
  assert.equal(r.status, 401)
  assert.match(r.data.error, /invalid client_secret parameter/)
  assert.equal(client.cookies.aep_session, undefined)
})

test('a session cookie is sealed and HttpOnly; only the org comes back', async () => {
  const r = await signIn()
  assert.deepEqual(Object.keys(r.data).sort(), ['IMS_ORG', 'expiresAt'])
  const cookie = r.setCookies.find(c => c.startsWith('aep_session='))
  assert.match(cookie, /HttpOnly/i)
  assert.match(cookie, /SameSite=Strict/i)
  for (const secret of [CONFIG.CLIENT_SECRET, CONFIG.API_KEY]) {
    assert.ok(!cookie.includes(secret) && !r.text.includes(secret))
  }
  // scopes are normalised (no spaces after commas) before going to IMS
  assert.equal(calls.find(c => c.url.includes('/ims/token')).body.get('scope'), 'openid,AdobeID')
  const s = await api.request('GET', '/session')
  assert.equal(s.data.IMS_ORG, CONFIG.IMS_ORG)
})

test('Load Sandboxes returns the list and the tenant', async () => {
  await signIn()
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 200, r.text)
  assert.deepEqual(r.data.sandboxes, [{ name: 'prod', title: 'Production' }, { name: 'dev', title: 'Dev' }])
  assert.equal(r.data.tenant, 'acme')
  const list = calls.find(c => c.url.endsWith('/sandboxes'))
  assert.equal(list.headers['x-api-key'], CONFIG.API_KEY)
  assert.equal(list.headers['x-gw-ims-org-id'], CONFIG.IMS_ORG)
})

test('client-sent credentials are replaced by the session ones', async () => {
  await signIn()
  await api.request('POST', '/sandboxes', { API_KEY: 'injected', IMS_ORG: 'OTHER@AdobeOrg' })
  const list = calls.find(c => c.url.endsWith('/sandboxes'))
  assert.equal(list.headers['x-api-key'], CONFIG.API_KEY)
  assert.equal(list.headers['x-gw-ims-org-id'], CONFIG.IMS_ORG)
})

test('Load Sandboxes reads every page of the list', async () => {
  await ensureSession()
  const all = Array.from({ length: 450 }, (_, i) => ({ name: `sb${i}`, title: `Sandbox ${i}` }))
  const pages = []
  routes.sandboxes = (opts) => {
    const { limit, offset } = opts.params
    pages.push(offset)
    const sandboxes = all.slice(offset, offset + limit)
    return Promise.resolve({ data: { sandboxes, _links: offset + limit < all.length ? { next: { href: 'next' } } : {} } })
  }
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 200, r.text)
  assert.equal(r.data.sandboxes.length, 450)
  assert.equal(r.data.sandboxes[449].name, 'sb449')
  assert.deepEqual(pages, [0, 200, 400])
})

test('sign-ins that succeed do not count towards the rate limit', async () => {
  // 20 refused attempts are allowed per window; 25 good sign-ins must all go through
  for (let i = 0; i < 25; i++) await signIn()
})

test('a credential without sandbox permission gets SANDBOX_PERMISSION', async () => {
  await signIn()
  routes.sandboxes = () => Promise.reject(httpError(403, {
    title: 'The user does not have READ permission to access the sandbox. Contact your administrator to gain access.',
  }))
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 403)
  assert.equal(r.data.code, 'SANDBOX_PERMISSION')
  assert.equal(r.data.error, 'This API credential is not allowed to list sandboxes\n[Adobe returned 403: The user does not have READ permission to access the sandbox]')
  assert.match(r.data.hint, /View Sandboxes/)
})

test("Adobe's 401 on sandboxes is not passed through as a session expiry", async () => {
  await signIn()
  routes.sandboxes = () => Promise.reject(httpError(401, { message: 'Oauth token is not valid' }))
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 403)
  assert.equal(r.data.code, 'SANDBOX_PERMISSION')
})

test('sandboxes still load when the tenant lookup fails', async () => {
  await signIn()
  routes.connectionParameters = () => Promise.reject(httpError(403, { title: 'No Query Service access' }))
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 200)
  assert.equal(r.data.sandboxes.length, 2)
  assert.equal(r.data.tenant, '')
  assert.match(r.data.tenantError, /no Query Service access in the prod sandbox/)
})

test('other Adobe failures return 502', async () => {
  await signIn()
  routes.sandboxes = () => Promise.reject(httpError(500, { title: 'Internal error' }))
  const r = await api.request('POST', '/sandboxes', {})
  assert.equal(r.status, 502)
  assert.equal(r.data.error, 'Internal error')
})

test('Connect returns the connection details and the tenant, never the Query Service token', async () => {
  await signIn()
  const r = await api.request('POST', '/connect', { SANDBOX_NAME: 'dev-2' })
  assert.equal(r.status, 200, r.text)
  assert.ok(calls.some(c => c.url.endsWith('/sandboxes/dev-2')))
  assert.deepEqual(r.data, { host: 'acme.platform-query.adobe.io', port: 80, dbName: 'dev:all', username: 'TESTORG@AdobeOrg', tenant: 'acme' })
  assert.equal(await api.request('POST', '/connect', {}).then(x => x.status), 400)
})

test('a sandbox name that isn\'t lowercase letters, digits and hyphens is refused before calling Adobe', async () => {
  await ensureSession()
  for (const name of ['dev/../x', 'Dev', 'dev_1', '-dev', 'dev 1', 'dev\r\nx', 'a'.repeat(256), ['dev']]) {
    calls.length = 0
    const r = await api.request('POST', '/connect', { SANDBOX_NAME: name })
    assert.equal(r.status, 400, JSON.stringify(name))
    assert.match(r.data.error, /lowercase letters, digits and hyphens/)
    assert.equal(calls.length, 0, JSON.stringify(name))
  }
})

test('Connect goes on when the sandbox details are refused (no View Sandboxes permission)', async () => {
  await ensureSession()
  for (const status of [401, 403]) {
    routes.sandbox = () => Promise.reject(httpError(status, { message: 'The user does not have READ permission to access the sandbox.' }))
    calls.length = 0
    const r = await api.request('POST', '/connect', { SANDBOX_NAME: 'dev' })
    assert.equal(r.status, 200, `${status}: ${r.text}`)
    assert.equal(r.data.tenant, 'acme')
    assert.ok(calls.some(c => c.url.endsWith('/query/connection_parameters')))
  }
  // other failures still stop it
  routes.sandbox = () => Promise.reject(httpError(500, { message: 'Internal error' }))
  const r = await api.request('POST', '/connect', { SANDBOX_NAME: 'dev' })
  assert.equal(r.status, 500)
  assert.match(r.data.error, /Internal error/)
})

test('an unknown sandbox gets SANDBOX_NOT_FOUND, from Sandbox Management or from Query Service', async () => {
  await ensureSession()
  routes.sandbox = () => Promise.reject(httpError(404, { message: 'The sandbox was not found. Refresh the page and try again.' }))
  let r = await api.request('POST', '/connect', { SANDBOX_NAME: 'nope' })
  assert.equal(r.status, 404)
  assert.equal(r.data.code, 'SANDBOX_NOT_FOUND')
  assert.match(r.data.error, /Sandbox "nope" was not found in this organization/)
  assert.doesNotMatch(r.data.error, /Refresh the page/)
  // without the permission the details are refused, and Query Service says it
  routes.sandbox = () => Promise.reject(httpError(403, { message: 'no READ permission' }))
  routes.connectionParameters = () => Promise.reject(httpError(400, { message: 'Sandbox with name = nope not found' }))
  r = await api.request('POST', '/connect', { SANDBOX_NAME: 'nope' })
  assert.equal(r.status, 404)
  assert.equal(r.data.code, 'SANDBOX_NOT_FOUND')
  // a Query Service refusal is passed on as it is
  routes.connectionParameters = () => Promise.reject(httpError(403, { message: 'User is missing required permissions to use Query Service API' }))
  r = await api.request('POST', '/connect', { SANDBOX_NAME: 'nope' })
  assert.equal(r.status, 500)
  assert.match(r.data.error, /missing required permissions to use Query Service/)
})

test('Dataset Explorer: datasets stream by page, filtered, with merge policies', async () => {
  await signIn()
  const page = {
    a1: { name: 'web_events', classification: { managedBy: 'CUSTOMER' }, tags: { 'adobe/pqs/table': ['web_events'], unifiedProfile: ['enabled:true'] }, schemaRef: { id: 'https://ns.adobe.com/acme/schemas/s1' }, extensions: { adobe_lakeHouse: { metrics: { rowCount: 42 } } } },
    a2: { name: 'Profile-Snapshot-Export-1', classification: { managedBy: 'SYSTEM' }, tags: { unifiedProfile: ['mergePolicyId:mp-1'] } },
    a3: { name: 'internal thing', classification: { managedBy: 'SYSTEM' } },
    a4: { name: 'Journeys', classification: { managedBy: 'SYSTEM' } },
  }
  const pages = [page, {}]
  const realGet = fakeAxios.get
  fakeAxios.get = (url, opts) => {
    if (url.endsWith('/catalog/dataSets')) return Promise.resolve({ data: pages[opts.params.start / 100] || {} })
    if (url.includes('/mergePolicies/')) return Promise.resolve({ data: { name: 'Default Time-based', default: true } })
    return realGet(url, opts)
  }
  try {
    const r = await api.request('POST', '/datasets', { SANDBOX_NAME: 'dev' })
    assert.equal(r.status, 200)
    const msgs = r.text.trim().split('\n').map(l => JSON.parse(l))
    const datasets = msgs.find(m => m.type === 'page').datasets
    assert.deepEqual(datasets.map(d => [d.id, d.kind]), [['a1', 'standard'], ['a2', 'snapshot'], ['a4', 'system']])
    assert.equal(datasets[0].rowCount, 42)
    assert.equal(datasets[0].profileEnabled, true)
    assert.equal(datasets[1].mergePolicyId, 'mp-1')
    assert.deepEqual(msgs.find(m => m.type === 'mergePolicies').policies, { 'mp-1': { name: 'Default Time-based', default: true, isActiveOnEdge: false } })
    assert.deepEqual(msgs.at(-1), { type: 'done', scanned: 4, total: 3 })
  } finally {
    fakeAxios.get = realGet
  }
})

test('Dataset Explorer stops paging when the browser goes away', async () => {
  await signIn()
  let catalogCalls = 0
  const signals = []
  const realGet = fakeAxios.get
  // an endless catalog: every page has new ids
  fakeAxios.get = async (url, opts) => {
    if (!url.endsWith('/catalog/dataSets')) return realGet(url, opts)
    catalogCalls++
    signals.push(opts.signal)
    await new Promise(r => setTimeout(r, 20))
    return { data: { [`id-${opts.params.start}`]: { name: `ds ${opts.params.start}`, classification: { managedBy: 'CUSTOMER' } } } }
  }
  try {
    const ac = new AbortController()
    const res = await fetch(`${api.base}/datasets`, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', Cookie: api.cookieHeader() },
      body: JSON.stringify({ SANDBOX_NAME: 'dev' }),
    })
    const reader = res.body.getReader()
    await reader.read() // the first page arrived
    ac.abort()
    await new Promise(r => setTimeout(r, 150))
    const afterAbort = catalogCalls
    await new Promise(r => setTimeout(r, 300))
    assert.equal(catalogCalls, afterAbort, 'no more Catalog pages are requested once the browser has gone')
    assert.ok(afterAbort < 20, `${afterAbort} pages were requested`)
    assert.ok(signals.at(-1).aborted, 'the Adobe request in flight was aborted too')
  } finally {
    fakeAxios.get = realGet
  }
})

test('a config too long for a browser cookie is refused instead of silently lost', async () => {
  const fresh = new api.constructor(api.base)
  const r = await fresh.request('POST', '/session', { ...CONFIG, SCOPES: 'openid,' + 'x'.repeat(3500) })
  assert.equal(r.status, 400, r.text)
  assert.match(r.data.error, /too long/)
  assert.equal(r.setCookies.length, 0)
})

test('cancel picks the matching query that started closest to this run, not the newest', () => {
  const { closestToStart } = require('../routes/cancel')
  const start = Date.parse('2026-12-06T10:00:00Z')
  const q = (id, t) => ({ id, created: new Date(start + t).toISOString() })
  assert.equal(closestToStart([q('colleague-later', 8000), q('ours', 1500), q('older', -30000)], start).id, 'ours')
  assert.equal(closestToStart([{ id: 'no-time' }, q('timed', 50000)], start).id, 'timed')
  assert.equal(closestToStart([], start), null)
})

test('Dataset Explorer: schema fields become a tree', async () => {
  await signIn()
  const realGet = fakeAxios.get
  let schemaUrl
  fakeAxios.get = (url, opts) => {
    if (url.includes('/schemaregistry/')) {
      schemaUrl = url
      return Promise.resolve({ data: { title: 'Web', properties: {
        _acme: { type: 'object', properties: { tier: { type: 'string' } } },
        timestamp: { type: 'string', format: 'date-time' },
        tags: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      } } })
    }
    return realGet(url, opts)
  }
  try {
    const r = await api.request('POST', '/schema', { SANDBOX_NAME: 'dev', schemaId: 'https://ns.adobe.com/acme/schemas/s1' })
    assert.equal(r.status, 200, r.text)
    assert.ok(schemaUrl.endsWith('/schemas/_acme.schemas.s1'))
    assert.deepEqual(r.data, { schemaId: 'https://ns.adobe.com/acme/schemas/s1', title: 'Web', fields: [
      { name: '_acme', type: 'object', children: [{ name: 'tier', type: 'string' }] },
      { name: 'timestamp', type: 'date-time' },
      { name: 'tags', type: 'array', itemType: 'string', arrayDims: 2 },
    ] })
    assert.equal((await api.request('POST', '/schema', { SANDBOX_NAME: 'dev' })).status, 400)
  } finally {
    fakeAxios.get = realGet
  }
})

test('sign out clears the cookie', async () => {
  await signIn()
  const r = await api.request('DELETE', '/session')
  assert.equal(r.status, 204)
  assert.equal(api.cookies.aep_session, undefined)
  assert.equal((await api.request('GET', '/session')).status, 401)
})

test('after sign out, a copy of the cookie is refused too', async () => {
  await signIn()
  const copy = new api.constructor(api.base)
  copy.cookies.aep_session = api.cookies.aep_session
  assert.equal((await copy.request('GET', '/session')).status, 200)
  assert.equal((await api.request('DELETE', '/session')).status, 204)
  const r = await copy.request('POST', '/sandboxes', {})
  assert.equal(r.status, 401)
  assert.equal(r.data.code, 'SESSION_REQUIRED')
  assert.equal((await copy.request('GET', '/session')).status, 401)
})

test('signing in again ends the session it replaces', async () => {
  await signIn()
  const old = api.cookies.aep_session
  await signIn()
  assert.notEqual(api.cookies.aep_session, old)
  const copy = new api.constructor(api.base)
  copy.cookies.aep_session = old
  assert.equal((await copy.request('GET', '/session')).status, 401)
  assert.equal((await api.request('GET', '/session')).status, 200)
})

test('a cookie that is not valid URL-encoding counts as no session and can be replaced', async () => {
  const client = new api.constructor(api.base)
  client.cookies.aep_session = '%E0%A4%A'
  client.cookies.aep_direct = '%E0%A4%A'
  assert.equal((await client.request('GET', '/session')).status, 401)
  assert.equal((await client.request('GET', '/connect/direct')).status, 401)
  const r = await client.request('POST', '/sandboxes', {})
  assert.equal(r.status, 401)
  assert.equal(r.data.code, 'SESSION_REQUIRED')
  assert.equal((await client.request('DELETE', '/session')).status, 204)
  assert.equal((await client.request('DELETE', '/connect/direct')).status, 204)
  client.cookies.aep_session = '%E0%A4%A'
  await signIn(client) // signing in replaces it
  assert.equal((await client.request('GET', '/session')).status, 200)
})

test('an AEP request for an org the session no longer holds gets 409 CONNECTION_CHANGED', async () => {
  await ensureSession()
  assert.equal((await api.request('POST', '/sandboxes', { expectOrg: CONFIG.IMS_ORG })).status, 200)
  calls.length = 0
  for (const [route, body] of [
    ['/sandboxes', {}],
    ['/connect', { SANDBOX_NAME: 'dev' }],
    ['/query', { SANDBOX_NAME: 'dev', queries: ['select 1'] }],
    ['/datasets', { SANDBOX_NAME: 'dev' }],
    ['/schema', { SANDBOX_NAME: 'dev', schemaId: 'https://ns.adobe.com/acme/schemas/1' }],
  ]) {
    const r = await api.request('POST', route, { ...body, expectOrg: 'OTHERORG@AdobeOrg' })
    assert.equal(r.status, 409, route)
    assert.equal(r.data.code, 'CONNECTION_CHANGED')
  }
  assert.equal(calls.length, 0, 'nothing is sent to Adobe')
})

test('AEP routes refuse a missing or non-text sandbox name before calling Adobe', async () => {
  await ensureSession()
  for (const [route, body] of [
    ['/connect', {}],
    ['/query', { queries: ['select 1'] }],
    ['/query', { SANDBOX_NAME: ['dev', 'prod'], queries: ['select 1'] }],
    ['/datasets', { SANDBOX_NAME: { name: 'dev' } }],
    ['/schema', { SANDBOX_NAME: '  ', schemaId: 'https://ns.adobe.com/acme/schemas/1' }],
    ['/schema', { SANDBOX_NAME: 'dev', schemaId: ['x'] }],
  ]) {
    calls.length = 0
    const r = await api.request('POST', route, body)
    assert.equal(r.status, 400, `${route} ${JSON.stringify(body)}`)
    assert.equal(calls.length, 0, route)
  }
})

test('every Adobe API call has a time limit, and a timeout reads as one', async () => {
  const { ADOBE_TIMEOUT_MS, adobeErrorMessage } = require('../lib/aep')
  await ensureSession()
  assert.equal((await api.request('POST', '/sandboxes', {})).status, 200)
  assert.equal((await api.request('POST', '/connect', { SANDBOX_NAME: 'dev' })).status, 200)
  await api.request('POST', '/session', CONFIG) // the token call
  assert.ok(calls.length >= 5)
  for (const c of calls) assert.equal(c.timeout, ADOBE_TIMEOUT_MS, `${c.method} ${c.url}`)
  const timedOut = Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' })
  assert.match(adobeErrorMessage(timedOut), /did not answer within 30 s/)
  // a database connection error keeps its own message
  assert.equal(adobeErrorMessage(Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:80'), { code: 'ETIMEDOUT' })), 'connect ETIMEDOUT 10.0.0.1:80')
})

test('only INSERT INTO and CTAS go to the Query Service cancel API; leading comments are skipped as Query Service reads them', () => {
  const { isQsCancellable } = require('../routes/cancel')
  assert.ok(isQsCancellable('-- note\n/* a */ insert into t select 1'))
  // Query Service ends a block comment at the first */
  assert.ok(isQsCancellable('/* a /* b */ insert into t select 1'))
  assert.ok(isQsCancellable('create table t as select 1'))
  assert.ok(!isQsCancellable('select 1'))
  assert.ok(!isQsCancellable('/* unclosed insert into t'))
})
