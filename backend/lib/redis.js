// ─── Redis over the Upstash REST API (optional) ──────────────────────────────
// One database shared by every server instance (every warm Vercel function),
// for the rate-limit counters (rateLimitStore.js) and the list of ended
// sessions (revocation.js). Configured by
//   RATE_LIMIT_REDIS_URL / RATE_LIMIT_REDIS_TOKEN, or the variables Upstash and
//   Vercel's Redis integration set: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN,
//   KV_REST_API_URL / KV_REST_API_TOKEN.
// Without one, both features fall back to memory in each process.

const REDIS_URL = process.env.RATE_LIMIT_REDIS_URL || process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ''
const REDIS_TOKEN = process.env.RATE_LIMIT_REDIS_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ''
const REQUEST_TIMEOUT_MS = 2000

/**
 * A function that sends commands ([['INCR', key], …]) in one pipeline request
 * and resolves their results in order; it rejects when the database can't be
 * reached or any command fails.
 */
function redisPipeline({ url = REDIS_URL, token = REDIS_TOKEN } = {}) {
  const base = url.replace(/\/+$/, '')
  return async (commands) => {
    const res = await fetch(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`Redis answered ${res.status}`)
    const out = await res.json()
    const failed = out.find(r => r?.error)
    if (failed) throw new Error(`Redis: ${failed.error}`)
    return out.map(r => r.result)
  }
}

const REDIS_CONFIGURED = !!(REDIS_URL && REDIS_TOKEN)

module.exports = { REDIS_CONFIGURED, redisPipeline }
