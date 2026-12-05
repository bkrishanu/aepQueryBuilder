const crypto = require('crypto')
const { REDIS_CONFIGURED, redisPipeline } = require('./redis')

// ─── ended sessions ──────────────────────────────────────────────────────────
// Session cookies are stateless (see session.js), so clearing one in the
// browser doesn't stop a copy of it from working. Each sealed session therefore
// carries a random id (`sid`). Forget, Disconnect, and signing in again add the
// old id to this list until the cookie would have expired, and a listed id is
// refused like an expired cookie.
// With the Redis database configured (redis.js) the list is shared by every
// server instance; without it each process keeps its own, which only covers
// requests that reach the same process (one local server, one warm function).

const KEY_PREFIX = 'aepqb:ended:'
const pipeline = REDIS_CONFIGURED ? redisPipeline() : null
const local = new Map() // sid → expiry (ms)

const newSessionId = () => crypto.randomBytes(16).toString('base64url')

function pruneLocal() {
  const now = Date.now()
  for (const [sid, exp] of local) if (exp <= now) local.delete(sid)
}

/** Refuse session `sid` from now until `exp`, when its cookie would expire anyway. */
async function endSession(sid, exp) {
  const ttl = Math.ceil(exp - Date.now())
  if (typeof sid !== 'string' || !(ttl > 0)) return
  pruneLocal()
  local.set(sid, exp)
  if (pipeline) await pipeline([['SET', KEY_PREFIX + sid, '1', 'PX', ttl]])
}

// While Redis is unreachable every request fails the check: report it once a
// minute, with a count of the failures in between, not once per request.
const FAILURE_LOG_INTERVAL_MS = 60 * 1000
let lastFailureLog = 0
let unreported = 0
function logCheckFailure(err) {
  const now = Date.now()
  if (now - lastFailureLog < FAILURE_LOG_INTERVAL_MS) { unreported++; return }
  const more = unreported ? ` (and ${unreported} more since the last report)` : ''
  console.error(`Ended-session check failed, sessions allowed: ${err.message}${more}`)
  lastFailureLog = now
  unreported = 0
}

/**
 * Whether session `sid` was ended. If the shared list can't be reached the
 * session is let through (and the error logged) rather than signing everyone
 * out, as the rate limits do.
 */
async function isSessionEnded(sid) {
  const exp = local.get(sid)
  if (exp !== undefined) {
    if (exp > Date.now()) return true
    local.delete(sid)
  }
  if (!pipeline) return false
  try {
    const [found] = await pipeline([['EXISTS', KEY_PREFIX + sid]])
    return Number(found) === 1
  } catch (err) {
    logCheckFailure(err)
    return false
  }
}

module.exports = { newSessionId, endSession, isSessionEnded, SHARED: REDIS_CONFIGURED }
