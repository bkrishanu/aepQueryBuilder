const crypto = require('crypto')

// ─── shared rate-limit counters (optional) ───────────────────────────────────
// By default each server process (each warm Vercel function instance) counts
// attempts on its own, so the limit is per instance, not global. With a Redis
// database reachable over the Upstash REST API (Upstash, or Vercel's Redis
// integration) the counters are shared by every instance:
//   RATE_LIMIT_REDIS_URL / RATE_LIMIT_REDIS_TOKEN, or the variables those
//   integrations set: UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN,
//   KV_REST_API_URL / KV_REST_API_TOKEN.
// Keys hold a SHA-256 of the client address, never the address itself, and
// expire with the window.

const REDIS_URL = process.env.RATE_LIMIT_REDIS_URL || process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ''
const REDIS_TOKEN = process.env.RATE_LIMIT_REDIS_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ''
const REQUEST_TIMEOUT_MS = 2000

/** express-rate-limit store backed by the Upstash REST API. */
class RedisRestStore {
  constructor(name, { url = REDIS_URL, token = REDIS_TOKEN } = {}) {
    this.url = url.replace(/\/+$/, '')
    this.token = token
    this.prefix = `aepqb:rl:${name}:`
    this.localKeys = false
  }

  init(options) { this.windowMs = options.windowMs }

  key(key) { return this.prefix + crypto.createHash('sha256').update(String(key)).digest('base64url') }

  async pipeline(commands) {
    const res = await fetch(`${this.url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`rate-limit store answered ${res.status}`)
    const out = await res.json()
    const failed = out.find(r => r?.error)
    if (failed) throw new Error(`rate-limit store: ${failed.error}`)
    return out.map(r => r.result)
  }

  async increment(key) {
    const k = this.key(key)
    // the window starts with the first attempt: the expiry is set only once (NX)
    const [hits, , ttl] = await this.pipeline([['INCR', k], ['PEXPIRE', k, this.windowMs, 'NX'], ['PTTL', k]])
    return { totalHits: Number(hits), resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)) }
  }

  async decrement(key) { await this.pipeline([['DECR', this.key(key)]]) }

  async resetKey(key) { await this.pipeline([['DEL', this.key(key)]]) }
}

/** A shared store for the limiter `name` when one is configured, else undefined (in-memory). */
const sharedStore = (name) => (REDIS_URL && REDIS_TOKEN ? new RedisRestStore(name) : undefined)

module.exports = { RedisRestStore, sharedStore, SHARED: !!(REDIS_URL && REDIS_TOKEN) }
