const crypto = require('crypto')
const { newSessionId, endSession, isSessionEnded } = require('./revocation')

// ─── credential session ──────────────────────────────────────────────────────
// The uploaded config (API_KEY, CLIENT_SECRET, …) is never stored in the browser.
// It is posted once to /api/session, encrypted here with AES-256-GCM, and handed
// back as an HttpOnly + SameSite=Strict cookie that page scripts cannot read.
// Every AEP route decrypts its credentials from that cookie (requireSession), so
// secrets never travel in request bodies or sit in browser storage. Stateless by
// design: no credentials are kept server-side, which also works on serverless
// hosts. Only the random ids of sessions that were ended early are listed
// (revocation.js), so a copied cookie stops working after Forget / Disconnect.

const SESSION_COOKIE = 'aep_session'
const SESSION_TTL_MS = 60 * 60 * 1000 // 1 hour — the UI counts down to it and warns 10 minutes before
const SESSION_AAD    = Buffer.from('aep_session_v1')
const CRED_FIELDS    = ['API_KEY', 'CLIENT_SECRET', 'SCOPES', 'IMS_ORG']
// Browsers silently drop a cookie over ~4 KB (name, value and attributes), so a
// sealed value longer than this is refused instead of set.
const MAX_COOKIE_VALUE = 3800

/**
 * 32-byte key from SESSION_SECRET. Without one, local dev falls back to a random
 * per-process key (sessions reset on restart); production refuses to issue
 * sessions, since a random key would differ between serverless instances.
 */
const SESSION_KEY = (() => {
  const secret = process.env.SESSION_SECRET
  if (secret && secret.length >= 32) return crypto.createHash('sha256').update(secret).digest()
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    console.error('SESSION_SECRET is missing or shorter than 32 characters — credential sessions are disabled.')
    return null
  }
  console.warn('SESSION_SECRET not set — using a random key; sessions will reset when the server restarts.')
  return crypto.randomBytes(32)
})()

function seal(payload, aad = SESSION_AAD) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', SESSION_KEY, iv)
  cipher.setAAD(aad)
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url')
}

function unseal(token, aad = SESSION_AAD) {
  try {
    const buf = Buffer.from(token, 'base64url')
    if (buf.length < 29) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', SESSION_KEY, buf.subarray(0, 12))
    decipher.setAAD(aad)
    decipher.setAuthTag(buf.subarray(12, 28))
    const payload = JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'))
    return payload.exp > Date.now() ? payload : null
  } catch {
    return null // tampered, truncated, or sealed with another key
  }
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) {
      // a value that isn't valid URL-encoding (tampered, or set by something
      // else) counts as no cookie, so Forget and signing in can still replace it
      try { return decodeURIComponent(part.slice(i + 1).trim()) } catch { return null }
    }
  }
  return null
}

/** Sealed session payload for a new cookie: { c: credentials, exp, sid }. */
const newSession = (c, ttlMs) => ({ c, exp: Date.now() + ttlMs, sid: newSessionId() })

/** The session in cookie `name`, unless it is missing, invalid, expired or ended. */
async function readSessionCookie(req, name, aad = SESSION_AAD) {
  if (!SESSION_KEY) return null
  const token = readCookie(req, name)
  const session = token ? unseal(token, aad) : null
  if (typeof session?.sid !== 'string') return null // also cookies sealed before sessions had ids
  return (await isSessionEnded(session.sid)) ? null : session
}

const readSession = (req) => readSessionCookie(req, SESSION_COOKIE)

/**
 * End the session in cookie `name`, if there is one: its id is listed as ended,
 * so a copy of the cookie stops working too. The caller clears or replaces the
 * cookie itself. A failure to reach the shared list is logged, not raised.
 */
async function endSessionCookie(req, name, aad = SESSION_AAD) {
  if (!SESSION_KEY) return
  const token = readCookie(req, name)
  const session = token ? unseal(token, aad) : null
  if (!session) return
  await endSession(session.sid, session.exp).catch(err => console.error(`Could not record the ended session: ${err.message}`))
}

function cookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    path: '/api',
  }
}

const sessionMisconfigured = (res) =>
  res.status(500).json({ error: 'Server misconfigured: SESSION_SECRET (32+ characters) must be set.' })

/**
 * The cookies are shared by every tab of the browser, so connecting in one tab
 * replaces the connection another tab still shows. Requests therefore say which
 * connection they expect (expectOrg, or expect for Direct); when the cookie now
 * holds a different one they get 409 CONNECTION_CHANGED instead of running.
 */
const connectionChanged = (res) => res.status(409).json({
  error: 'The connection was changed in another browser tab — connect again in this tab.',
  code: 'CONNECTION_CHANGED',
})

/**
 * Route guard: replaces any client-sent credential fields with the session's.
 * `expectOrg` (optional): the org this page shows — a different one gets 409.
 */
async function requireSession(req, res, next) {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const session = await readSession(req)
  if (!session) {
    return res.status(401).json({ error: 'Session expired or missing — please re-upload your config file.', code: 'SESSION_REQUIRED' })
  }
  const body = req.body && typeof req.body === 'object' ? { ...req.body } : {}
  if (body.expectOrg !== undefined && body.expectOrg !== session.c.IMS_ORG) return connectionChanged(res)
  delete body.expectOrg
  for (const f of CRED_FIELDS) delete body[f]
  req.body = { ...body, ...session.c }
  next()
}

module.exports = {
  SESSION_COOKIE, SESSION_TTL_MS, CRED_FIELDS, SESSION_KEY, MAX_COOKIE_VALUE,
  seal, unseal, readCookie, newSession, readSessionCookie, readSession, endSessionCookie,
  cookieOptions, sessionMisconfigured, connectionChanged, requireSession,
}
