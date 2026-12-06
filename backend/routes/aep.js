// AEP API mode: Load Sandboxes, Connect, run queries.
const express = require('express')
const axios = require('axios')
const { requireSession } = require('../lib/session')
const { ADOBE_TIMEOUT_MS, isSandboxName, getAccessToken, tenantFromHost, aepHeaders, adobeErrorMessage, firstSentence } = require('../lib/aep')
const { MAX_STATEMENTS, withPgClient } = require('../lib/pg')
const { clientAbortSignal, statementsFromBody, executeQueryRequest } = require('../lib/queryRun')

const router = express.Router()

// Adobe's sandbox list comes in pages of at most 200.
const SANDBOX_PAGE_SIZE = 200
const SANDBOX_MAX_PAGES = 50 // hard stop against runaway paging

/**
 * POST /api/sandboxes
 * Body: {} — credentials come from the session cookie
 * Returns: { sandboxes: [{name, title}], tenant, tenantError? }
 * A credential Adobe won't let list sandboxes gets 403 { code: SANDBOX_PERMISSION, error, hint };
 * tenantError says why the tenant (best-effort) could not be read.
 */
router.post('/api/sandboxes', requireSession, async (req, res) => {
  const { API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG } = req.body
  try {
    const token = await getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES })

    // List all sandboxes (x-sandbox-name header uses prod as default). Adobe
    // returns them a page at a time (SANDBOX_PAGE_SIZE at most), so pages are
    // read until one comes back short.
    const sandboxes = []
    try {
      for (let page = 0; page < SANDBOX_MAX_PAGES; page++) {
        const sbRes = await axios.get(
          'https://platform.adobe.io/data/foundation/sandbox-management/sandboxes',
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
              'x-api-key': API_KEY,
              'x-gw-ims-org-id': IMS_ORG,
              'x-sandbox-name': 'prod',
            },
            params: { limit: SANDBOX_PAGE_SIZE, offset: page * SANDBOX_PAGE_SIZE },
            timeout: ADOBE_TIMEOUT_MS,
          }
        )
        const list = Array.isArray(sbRes.data?.sandboxes) ? sbRes.data.sandboxes : []
        for (const s of list) {
          if (!sandboxes.some(x => x.name === s.name)) sandboxes.push({ name: s.name, title: s.title })
        }
        if (list.length < SANDBOX_PAGE_SIZE || !sbRes.data?._links?.next) break
      }
    } catch (err) {
      const status = err.response?.status
      if (status === 401 || status === 403) {
        // Never pass Adobe's 401 through: the client reads a 401 as an expired session.
        return res.status(403).json({
          code: 'SANDBOX_PERMISSION',
          // Adobe's own follow-up ("Contact your administrator…") is dropped in favour of the hint
          error: `This API credential is not allowed to list sandboxes\n[Adobe returned ${status}: ${firstSentence(adobeErrorMessage(err))}]`,
          hint: 'In Adobe Admin Console, add the Sandbox Administration › View Sandboxes permission to the product profile assigned to this credential, then load again.',
        })
      }
      throw err
    }

    // Get tenant from connection params (using prod sandbox)
    let tenant = ''
    let tenantError
    try {
      const cpRes = await axios.get(
        'https://platform.adobe.io/data/foundation/query/connection_parameters',
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'x-api-key': API_KEY,
            'x-gw-ims-org-id': IMS_ORG,
            'x-sandbox-name': 'prod',
          },
          timeout: ADOBE_TIMEOUT_MS,
        }
      )
      tenant = tenantFromHost(cpRes.data.host)
      if (!tenant) tenantError = 'Query Service returned no recognisable host.'
    } catch (err) {
      // tenant derivation is best-effort: report why, but still return the sandboxes
      const status = err.response?.status
      tenantError = status === 401 || status === 403
        ? `no Query Service access in the prod sandbox (Adobe returned ${status}: ${adobeErrorMessage(err)})`
        : adobeErrorMessage(err)
    }

    res.json({ sandboxes, tenant, ...(tenantError && { tenantError }) })
  } catch (err) {
    res.status(err.response ? 502 : 500).json({ error: adobeErrorMessage(err) })
  }
})

/**
 * POST /api/connect
 * Body: { SANDBOX_NAME } — credentials come from the session cookie
 * Returns: { host, port, dbName, username, tenant }
 * Tests the Postgres connection and returns connection metadata; tenant is
 * read from the Query Service host ('' when it isn't recognisable).
 * A sandbox that doesn't exist gets 404 { code: SANDBOX_NOT_FOUND, error }.
 */
router.post('/api/connect', requireSession, async (req, res) => {
  const { API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG, SANDBOX_NAME } = req.body
  if (SANDBOX_NAME === undefined || SANDBOX_NAME === '') return res.status(400).json({ error: 'SANDBOX_NAME is required.' })
  if (!isSandboxName(SANDBOX_NAME)) return res.status(400).json({ error: 'A sandbox name has only lowercase letters, digits and hyphens.' })
  const notFound = () => res.status(404).json({
    code: 'SANDBOX_NOT_FOUND',
    error: `Sandbox "${SANDBOX_NAME}" was not found in this organization. Check the name: it is the sandbox's technical name (for example prod or dev-2), not its title.`,
  })
  try {
    const token = await getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES })

    // 1. Sandbox details: confirms the sandbox exists. A credential without the
    //    Sandbox Administration › View Sandboxes permission is refused here
    //    (401 / 403) although it may use Query Service in the sandbox, so that
    //    refusal doesn't stop Connect: step 2 checks the sandbox too.
    try {
      await axios.get(
        `https://platform.adobe.io/data/foundation/sandbox-management/sandboxes/${encodeURIComponent(SANDBOX_NAME)}`,
        {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            'x-api-key': API_KEY,
            'x-gw-ims-org-id': IMS_ORG,
            'x-sandbox-name': SANDBOX_NAME,
          },
          timeout: ADOBE_TIMEOUT_MS,
        }
      )
    } catch (err) {
      const status = err.response?.status
      if (status === 404) return notFound()
      if (status !== 401 && status !== 403) throw err
    }

    // 2. Get connection parameters
    let cpRes
    try {
      cpRes = await axios.get(
        'https://platform.adobe.io/data/foundation/query/connection_parameters',
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'x-api-key': API_KEY,
            'x-gw-ims-org-id': IMS_ORG,
            'x-sandbox-name': SANDBOX_NAME,
          },
          timeout: ADOBE_TIMEOUT_MS,
        }
      )
    } catch (err) {
      // Query Service answers 400 "Sandbox with name = … not found"
      if (err.response?.status === 400 && /not found/i.test(adobeErrorMessage(err))) return notFound()
      throw err
    }

    const { host, port, dbName, username, token: pgToken } = cpRes.data

    // 3. Verify Postgres connectivity
    await withPgClient({ host, port, database: dbName, user: username, password: pgToken }, () => {})

    res.json({ host, port, dbName, username, tenant: tenantFromHost(host) })
  } catch (err) {
    const msg = adobeErrorMessage(err)
    res.status(500).json({ error: msg })
  }
})

/**
 * POST /api/query
 * Body: { SANDBOX_NAME, queries: [sql, …] } (or a single `query` string) —
 * credentials come from the session cookie.
 * Streams NDJSON (see executeQueryRequest): rows arrive in 'rows' batches and
 * the final 'done' message carries the per-result-set summaries
 *   { results: [{ statement, status, columns, rowCount, command, duration, truncated?, error? }], duration }
 * Statements run sequentially on one connection; cancel through /api/query/cancel.
 */
router.post('/api/query', requireSession, async (req, res) => {
  const { API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG, SANDBOX_NAME } = req.body
  if (!isSandboxName(SANDBOX_NAME)) return res.status(400).json({ error: 'SANDBOX_NAME is required.' })
  const statements = statementsFromBody(req.body)
  if (!statements) return res.status(400).json({ error: 'Query cannot be empty.' })
  if (statements.length > MAX_STATEMENTS) return res.status(400).json({ error: `At most ${MAX_STATEMENTS} statements can run at once.` })

  const signal = clientAbortSignal(res)
  await executeQueryRequest(res, statements, signal, async () => {
    const token = await getAccessToken({ API_KEY, CLIENT_SECRET, SCOPES })
    const cpRes = await axios.get(
      'https://platform.adobe.io/data/foundation/query/connection_parameters',
      { headers: aepHeaders({ token, API_KEY, IMS_ORG, SANDBOX_NAME }), signal, timeout: ADOBE_TIMEOUT_MS }
    )
    const { host, port, dbName, username, token: pgToken } = cpRes.data
    return { host, port, database: dbName, user: username, password: pgToken }
  }, { mode: 'aep', org: IMS_ORG, sandbox: SANDBOX_NAME })
})

module.exports = router
