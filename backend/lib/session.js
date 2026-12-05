const crypto = require('crypto')

// ─── credential session ──────────────────────────────────────────────────────
// The uploaded config (API_KEY, CLIENT_SECRET, …) is never stored in the browser.
// It is posted once to /api/session, encrypted here with AES-256-GCM, and handed
// back as an HttpOnly + SameSite=Strict cookie that page scripts cannot read.
// Every AEP route decrypts its credentials from that cookie (requireSession), so
// secrets never travel in request bodies or sit in browser storage. Stateless by
// design: nothing is kept server-side, which also works on serverless hosts.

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
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

function readSession(req) {
  if (!SESSION_KEY) return null
  const token = readCookie(req, SESSION_COOKIE)
  return token ? unseal(token) : null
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

/** Route guard: replaces any client-sent credential fields with the session's. */
function requireSession(req, res, next) {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const session = readSession(req)
  if (!session) {
    return res.status(401).json({ error: 'Session expired or missing — please re-upload your config file.', code: 'SESSION_REQUIRED' })
  }
  const body = req.body && typeof req.body === 'object' ? { ...req.body } : {}
  for (const f of CRED_FIELDS) delete body[f]
  req.body = { ...body, ...session.c }
  next()
}

module.exports = {
  SESSION_COOKIE, SESSION_TTL_MS, CRED_FIELDS, SESSION_KEY, MAX_COOKIE_VALUE,
  seal, unseal, readCookie, readSession, cookieOptions, sessionMisconfigured, requireSession,
}
