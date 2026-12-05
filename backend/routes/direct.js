const express = require('express')
const { credentialCheckLimit } = require('../lib/middleware')
const { SESSION_KEY, MAX_COOKIE_VALUE, seal, newSession, readSessionCookie, endSessionCookie, cookieOptions, sessionMisconfigured, connectionChanged } = require('../lib/session')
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

// The connection a page shows ({ host, port, dbName, user }, as Connect returned
// them) against the one in the cookie — see connectionChanged in session.js.
const IDENTITY_FIELDS = ['host', 'port', 'dbName', 'user']
const sameConnection = (expect, c) => !!expect && typeof expect === 'object' && IDENTITY_FIELDS.every(f => expect[f] === c[f])

/** Route guard. `expect` (optional) in the body: the connection the page shows — a different one gets 409. */
async function requireDirectSession(req, res, next) {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const session = await readSessionCookie(req, DIRECT_COOKIE, DIRECT_AAD)
  if (!session) {
    return res.status(401).json({ error: 'Direct connection expired or missing — click Connect again.', code: 'DIRECT_SESSION_REQUIRED' })
  }
  const expect = req.body?.expect
  if (expect !== undefined && !sameConnection(expect, session.c)) return connectionChanged(res)
  req.direct = session.c
  req.directExpiresAt = session.exp
  next()
}

/**
 * POST /api/connect/direct
 * Body: { host, port, dbName, user, password }
 * Checks the target against the Direct Connection policy, verifies the Postgres
 * connection (no AEP API calls) and seals the credentials into the direct cookie.
 * Returns: { host, port, dbName, user, expiresAt }
 */
router.post('/api/connect/direct', credentialCheckLimit('direct'), async (req, res) => {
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
    const address = await assertDirectTarget(c.host, c.port)
    await withPgClient({ host: c.host, address, port: c.port, database: c.dbName, user: c.user, password: c.password }, () => {})
  } catch (err) {
    return res.status(err.status || 500).json({ error: adobeErrorMessage(err) })
  }
  const session = newSession(c, DIRECT_TTL_MS)
  const token = seal(session, DIRECT_AAD)
  if (token.length > MAX_COOKIE_VALUE) {
    return res.status(400).json({ error: 'These credentials are too long to keep in a browser cookie.' })
  }
  await endSessionCookie(req, DIRECT_COOKIE, DIRECT_AAD) // the connection this one replaces
  res.cookie(DIRECT_COOKIE, token, { ...cookieOptions(req), maxAge: DIRECT_TTL_MS })
  res.json({ host: c.host, port: c.port, dbName: c.dbName, user: c.user, expiresAt: session.exp })
})

/**
 * GET /api/connect/direct → { host, port, dbName, user, expiresAt } of the
 * Direct Connection in the cookie (never the password), else 401
 * DIRECT_SESSION_REQUIRED. Lets a reloaded page show it is still connected.
 */
router.get('/api/connect/direct', requireDirectSession, (req, res) => {
  const { host, port, dbName, user } = req.direct
  res.json({ host, port, dbName, user, expiresAt: req.directExpiresAt })
})

/**
 * DELETE /api/connect/direct → forgets the Direct Connection credentials: the
 * cookie is cleared and its id listed as ended, so a copy stops working too.
 */
router.delete('/api/connect/direct', async (req, res) => {
  await endSessionCookie(req, DIRECT_COOKIE, DIRECT_AAD)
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
    // checked again on every run: the policy may have tightened, or DNS changed, since Connect
    const address = await assertDirectTarget(host, port)
    return { host, address, port, database: dbName, user, password }
  })
})

module.exports = router
