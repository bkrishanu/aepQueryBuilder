const express = require('express')
const { credentialCheckLimit } = require('../lib/middleware')
const { SESSION_KEY, seal, unseal, readCookie, cookieOptions, sessionMisconfigured } = require('../lib/session')
const { adobeErrorMessage } = require('../lib/aep')
const { assertDirectTarget } = require('../lib/directPolicy')
const { MAX_STATEMENTS, withPgClient } = require('../lib/pg')
const { clientAbortSignal, statementsFromBody, executeQueryRequest } = require('../lib/queryRun')

const router = express.Router()

// ─── Direct Connection session ───────────────────────────────────────────────
// Like the AEP session: the Postgres credentials are posted once, to
// /api/connect/direct, and come back sealed in an HttpOnly cookie. Queries read
// them from that cookie, so the password isn't sent with every request and the
// direct query route can't be used without first connecting through the policy.
const DIRECT_COOKIE = 'aep_direct'
const DIRECT_AAD    = Buffer.from('aep_direct_v1')
const DIRECT_TTL_MS = 8 * 60 * 60 * 1000 // expiring Query Service passwords last about a day
const DIRECT_FIELDS = { host: 255, port: 5, dbName: 255, user: 255, password: 2500 } // max lengths
const MAX_COOKIE_VALUE = 3800 // browsers drop cookies over ~4 KB without a word

function requireDirectSession(req, res, next) {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const token = readCookie(req, DIRECT_COOKIE)
  const session = token ? unseal(token, DIRECT_AAD) : null
  if (!session) {
    return res.status(401).json({ error: 'Direct connection expired or missing — click Connect again.', code: 'DIRECT_SESSION_REQUIRED' })
  }
  req.direct = session.c
  next()
}

/**
 * POST /api/connect/direct
 * Body: { host, port, dbName, user, password }
 * Checks the target against the Direct Connection policy, verifies the Postgres
 * connection (no AEP API calls) and seals the credentials into the direct cookie.
 * Returns: { host, port, dbName, user, expiresAt }
 */
router.post('/api/connect/direct', credentialCheckLimit(), async (req, res) => {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const body = req.body || {}
  const c = {}
  for (const [field, max] of Object.entries(DIRECT_FIELDS)) {
    const v = body[field] == null ? '' : body[field]
    if (typeof v !== 'string' || v.length > max) return res.status(400).json({ error: `Invalid ${field}.` })
    c[field] = field === 'password' ? v : v.trim()
  }
  if (!c.host || !c.dbName || !c.user) {
    return res.status(400).json({ error: 'host, dbName and user are required.' })
  }
  try {
    await assertDirectTarget(c.host, c.port)
    await withPgClient({ host: c.host, port: c.port, database: c.dbName, user: c.user, password: c.password }, () => {})
  } catch (err) {
    return res.status(err.status || 500).json({ error: adobeErrorMessage(err) })
  }
  const exp = Date.now() + DIRECT_TTL_MS
  const token = seal({ c, exp }, DIRECT_AAD)
  if (token.length > MAX_COOKIE_VALUE) {
    return res.status(400).json({ error: 'These credentials are too long to keep in a browser cookie.' })
  }
  res.cookie(DIRECT_COOKIE, token, { ...cookieOptions(req), maxAge: DIRECT_TTL_MS })
  res.json({ host: c.host, port: c.port, dbName: c.dbName, user: c.user, expiresAt: exp })
})

/** DELETE /api/connect/direct → forgets the Direct Connection credentials. */
router.delete('/api/connect/direct', (req, res) => {
  res.clearCookie(DIRECT_COOKIE, cookieOptions(req))
  res.status(204).end()
})

/**
 * POST /api/query/direct
 * Body: { queries: [sql, …] } (or a single `query` string) — the Postgres
 * credentials come from the direct cookie; any sent in the body are ignored.
 * Streams the same NDJSON messages as /api/query.
 */
router.post('/api/query/direct', requireDirectSession, async (req, res) => {
  const { host, port, dbName, user, password } = req.direct
  const statements = statementsFromBody(req.body)
  if (!statements) return res.status(400).json({ error: 'Query cannot be empty.' })
  if (statements.length > MAX_STATEMENTS) return res.status(400).json({ error: `At most ${MAX_STATEMENTS} statements can run at once.` })

  const signal = clientAbortSignal(res)
  await executeQueryRequest(res, statements, signal, async () => {
    await assertDirectTarget(host, port) // the policy may have tightened since Connect
    return { host, port, database: dbName, user, password }
  })
})

module.exports = router
