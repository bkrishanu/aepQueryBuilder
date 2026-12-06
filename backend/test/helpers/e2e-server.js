// The backend for the browser test (frontend/e2e): the real server.js, with
// Adobe's APIs replaced by a fake axios and PostgreSQL by the fake server in
// fake-postgres.js, so nothing leaves the machine and no credentials are needed.
//   node test/helpers/e2e-server.js        (PORT, default 4130)
// AEP mode accepts any config whose CLIENT_SECRET isn't "wrong" ("nosandbox" is a
// credential that may not list sandboxes and may use only "dev"), offers the
// sandboxes "prod" and "dev" (two customer datasets, one of them in Profile, a
// profile snapshot, an AJO system dataset and a segment snapshot each), and
// connects them to the fake PostgreSQL server;
// Direct mode may reach that server on 127.0.0.1. Prints "ready <pg port>"
// once it answers.
const { startBackend, mockModule } = require('./backend')
const { startFakePostgres } = require('./fake-postgres')

const httpError = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } })

async function main() {
  const pg = await startFakePostgres()
  if (!pg) throw new Error('openssl is needed to make the fake PostgreSQL server certificate')

  mockModule('axios', {
    post(url, body) {
      if (!url.includes('/ims/token')) return Promise.reject(new Error(`unexpected POST ${url}`))
      const secret = body.get('client_secret')
      return secret === 'wrong'
        ? Promise.reject(httpError(400, { error: 'invalid_client', error_description: 'invalid client_secret parameter' }))
        : Promise.resolve({ data: { access_token: secret === 'nosandbox' ? 'fake-token-restricted' : 'fake-token' } })
    },
    get(url, opts) {
      const sandbox = opts?.headers?.['x-sandbox-name']
      const restricted = opts?.headers?.Authorization === 'Bearer fake-token-restricted'
      const known = sandbox === 'prod' || sandbox === 'dev'
      // the restricted credential (CLIENT_SECRET "nosandbox"), as a real one seen live: no
      // View Sandboxes permission, and Query Service / Catalog only in "dev"
      if (restricted && url.includes('/sandbox-management/sandboxes')) {
        return Promise.reject(httpError(403, { message: 'The user does not have READ permission to access the sandbox. Contact your administrator to gain access.' }))
      }
      if (restricted && sandbox === 'prod' && url.endsWith('/query/connection_parameters')) {
        return Promise.reject(httpError(403, { message: 'User is missing required permissions to use Query Service API' }))
      }
      if (restricted && sandbox === 'prod' && url.endsWith('/catalog/dataSets')) {
        return Promise.reject(httpError(403, { title: 'ForbiddenError', message: 'Given user does not have permission to resource action READ status 403' }))
      }
      // a sandbox that doesn't exist, answered as Adobe does
      if (!known && url.includes('/sandbox-management/sandboxes/')) return Promise.reject(httpError(404, { message: 'The sandbox was not found. Refresh the page and try again.' }))
      if (!known && url.endsWith('/query/connection_parameters')) return Promise.reject(httpError(400, { message: `Sandbox with name = ${sandbox} not found` }))
      if (url.endsWith('/sandbox-management/sandboxes')) {
        return Promise.resolve({ data: { sandboxes: [{ name: 'prod', title: 'Production', type: 'production' }, { name: 'dev', title: 'Dev' }] } })
      }
      if (url.includes('/sandbox-management/sandboxes/')) return Promise.resolve({ data: { name: url.split('/').pop() } })
      if (url.endsWith('/query/connection_parameters')) {
        return Promise.resolve({ data: { host: '127.0.0.1', port: pg.port, dbName: 'dev:all', username: 'e2e@AdobeOrg', token: 'pg-token' } })
      }
      if (url.endsWith('/catalog/dataSets')) {
        // one page per sandbox (see the comment at the top)
        if (opts?.params?.start) return Promise.resolve({ data: {} })
        return Promise.resolve({ data: {
          [`${sandbox}-1`]: { name: `${sandbox}_orders`, classification: { managedBy: 'CUSTOMER' }, tags: { unifiedProfile: ['enabled:true'] }, extensions: { adobe_lakeHouse: { metrics: { rowCount: 1234567 } } }, schemaRef: { id: 'https://ns.adobe.com/e2e/schemas/orders' } },
          [`${sandbox}-2`]: { name: `${sandbox}_customers`, classification: { managedBy: 'CUSTOMER' }, schemaRef: { id: 'https://ns.adobe.com/e2e/schemas/customers' } },
          [`${sandbox}-3`]: { name: 'Profile-Snapshot-Export-e2e', classification: { managedBy: 'SYSTEM' }, tags: { unifiedProfile: ['mergePolicyId:mp-e2e'] } },
          [`${sandbox}-4`]: { name: 'Journeys', classification: { managedBy: 'SYSTEM' }, schemaRef: { id: 'https://ns.adobe.com/e2e/schemas/orders' } },
          [`${sandbox}-5`]: { name: 'Segmentdefinition-Snapshot-e2e', classification: { managedBy: 'SYSTEM' }, schemaRef: { id: 'https://ns.adobe.com/e2e/schemas/orders' } },
        } })
      }
      if (url.includes('/ups/config/mergePolicies/')) return Promise.resolve({ data: { name: 'E2E merge policy', default: true, isActiveOnEdge: true } })
      if (url.includes('/schemaregistry/tenant/schemas/')) {
        return Promise.resolve({ data: { title: 'E2E schema', properties: {
          order_id: { type: 'string' },
          amount: { type: 'number' },
          // arrays: the copied path addresses the first element at each level
          lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } } } },
          tags: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
        } } })
      }
      return Promise.reject(new Error(`unexpected GET ${url}`))
    },
    patch: (url) => Promise.reject(new Error(`unexpected PATCH ${url}`)),
  })

  const port = Number(process.env.PORT) || 4130
  await startBackend(port, {
    DIRECT_ALLOWED_HOSTS: '127.0.0.1',
    DIRECT_ALLOWED_PORTS: String(pg.port),
    DIRECT_ALLOW_PRIVATE: 'true',
    QUERY_USE_CURSOR: 'false', // the fake server speaks the simple protocol only
  })
  console.log(`ready ${pg.port}`)
}

main().catch(err => {
  console.error(err.message)
  process.exit(1)
})
