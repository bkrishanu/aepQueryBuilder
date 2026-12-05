// AEP credential session: upload config, check it, sign out.
const express = require('express')
const { credentialCheckLimit } = require('../lib/middleware')
const { SESSION_COOKIE, SESSION_TTL_MS, CRED_FIELDS, SESSION_KEY, MAX_COOKIE_VALUE, seal, newSession, readSession, endSessionCookie, cookieOptions, sessionMisconfigured } = require('../lib/session')
const { getAccessToken, adobeErrorMessage } = require('../lib/aep')

const router = express.Router()

/**
 * POST /api/session
 * Body: the uploaded config JSON ({ API_KEY, CLIENT_SECRET, SCOPES, IMS_ORG, … })
 * Verifies the credentials against Adobe IMS, then sets the encrypted session
 * cookie. Only non-secret details are returned: { IMS_ORG, expiresAt }.
 */
router.post('/api/session', credentialCheckLimit('session'), async (req, res) => {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const cfg = req.body || {}
  const missing = CRED_FIELDS.filter(f => typeof cfg[f] !== 'string' || !cfg[f].trim() || cfg[f].length > 4096)
  if (missing.length) return res.status(400).json({ error: `Config is missing or has invalid: ${missing.join(', ')}` })

  const creds = Object.fromEntries(CRED_FIELDS.map(f => [f, cfg[f].trim()]))
  try {
    await getAccessToken(creds)
  } catch (err) {
    const msg = adobeErrorMessage(err)
    return res.status(401).json({ error: `Adobe IMS rejected the credentials: ${msg}` })
  }

  const session = newSession(creds, SESSION_TTL_MS)
  const token = seal(session)
  if (token.length > MAX_COOKIE_VALUE) {
    // the browser would drop the cookie without a word, and every later call would report an expired session
    return res.status(400).json({ error: 'This config is too long to keep in a browser cookie — shorten SCOPES to the scopes Query Service needs.' })
  }
  await endSessionCookie(req, SESSION_COOKIE) // the session this one replaces
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_TTL_MS })
  res.json({ IMS_ORG: creds.IMS_ORG, expiresAt: session.exp })
})

/** GET /api/session → { IMS_ORG, expiresAt } for an active session, else 401. */
router.get('/api/session', async (req, res) => {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const session = await readSession(req)
  if (!session) return res.status(401).json({ error: 'No active session.', code: 'SESSION_REQUIRED' })
  res.json({ IMS_ORG: session.c.IMS_ORG, expiresAt: session.exp })
})

/**
 * DELETE /api/session → ends the credential session: the cookie is cleared, and
 * its id is listed as ended so a copy of it stops working too.
 */
router.delete('/api/session', async (req, res) => {
  await endSessionCookie(req, SESSION_COOKIE)
  res.clearCookie(SESSION_COOKIE, cookieOptions(req))
  res.status(204).end()
})

module.exports = router
