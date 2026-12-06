const crypto = require('crypto')
const { REDIS_CONFIGURED, redisPipeline } = require('./redis')

// ─── shared rate-limit counters (optional) ───────────────────────────────────
// By default each server process (each warm Vercel function instance) counts
// attempts on its own, so the limit is per instance, not global. With a Redis
// database reachable over the Upstash REST API (see redis.js) the counters are
// shared by every instance.
// Keys hold a SHA-256 of the client address, never the address itself, and
// expire with the window.

const TAKE_BACK_SCRIPT = "local n = redis.call('DECR', KEYS[1]) if n <= 0 then redis.call('DEL', KEYS[1]) end return n"

/** express-rate-limit store backed by the Upstash REST API. */
class RedisRestStore {
  /** `connection` ({ url, token }) defaults to the configured database. */
  constructor(name, connection) {
    this.pipeline = redisPipeline(connection)
    this.prefix = `aepqb:rl:${name}:`
    this.localKeys = false
  }

  init(options) { this.windowMs = options.windowMs }

  key(key) { return this.prefix + crypto.createHash('sha256').update(String(key)).digest('base64url') }

  async increment(key) {
    const k = this.key(key)
    // the window starts with the first attempt: the expiry is set only once (NX)
    const [hits, , ttl] = await this.pipeline([['INCR', k], ['PEXPIRE', k, this.windowMs, 'NX'], ['PTTL', k]])
    return { totalHits: Number(hits), resetTime: new Date(Date.now() + (ttl > 0 ? ttl : this.windowMs)) }
  }

  // A success is taken back off (skipSuccessfulRequests). If the window ended
  // meanwhile, a plain DECR would create the counter again at -1 with no expiry
  // — an extra attempt, and a key kept forever — so a counter that reaches 0 or
  // below is deleted, in one atomic step on the server.
  async decrement(key) { await this.pipeline([['EVAL', TAKE_BACK_SCRIPT, '1', this.key(key)]]) }

  async resetKey(key) { await this.pipeline([['DEL', this.key(key)]]) }
}

/** A shared store for the limiter `name` when one is configured, else undefined (in-memory). */
const sharedStore = (name) => (REDIS_CONFIGURED ? new RedisRestStore(name) : undefined)

module.exports = { RedisRestStore, sharedStore, SHARED: REDIS_CONFIGURED, TAKE_BACK_SCRIPT }
