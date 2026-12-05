// Starts backend/server.js in this test process and talks to it over HTTP.
// node --test runs every test file in its own process, so each file gets a
// fresh server with its own environment; give each file its own port.
const path = require('path')

const BACKEND_DIR = path.resolve(__dirname, '..', '..')

/**
 * Replace a dependency of server.js with `exports` before it is loaded
 * (e.g. axios, so no request ever reaches Adobe).
 */
function mockModule(name, exports) {
  const resolved = require.resolve(name, { paths: [BACKEND_DIR] })
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports }
}

/** Load server.js with `env` and wait until it answers. Returns an HTTP client. */
async function startBackend(port, env = {}) {
  // request logs are off unless a test file turns them on
  Object.assign(process.env, { SESSION_SECRET: 'test-secret-'.repeat(4), LOG_REQUESTS: 'false', ...env, PORT: String(port) })
  const log = console.log
  console.log = () => {} // the "listening" line
  require(path.join(BACKEND_DIR, 'server.js'))
  const base = `http://127.0.0.1:${port}/api`
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${base}/config`); break } catch { await new Promise(r => setTimeout(r, 50)) }
  }
  console.log = log
  return new Client(base)
}

/** An HTTP client with a cookie jar, like a browser tab. */
class Client {
  constructor(base) {
    this.base = base
    this.cookies = {}
  }

  cookieHeader() {
    return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ')
  }

  async request(method, route, body, headers = {}) {
    const res = await fetch(this.base + route, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: this.cookieHeader(), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const setCookies = res.headers.getSetCookie()
    for (const c of setCookies) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      const name = pair.slice(0, i)
      const value = pair.slice(i + 1)
      if (value) this.cookies[name] = value
      else delete this.cookies[name]
    }
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data, text, setCookies }
  }

  /** POST a query route and collect its NDJSON stream. */
  async query(route, body) {
    const t0 = Date.now()
    const res = await this.request('POST', route, body)
    const ms = Date.now() - t0
    if (res.status !== 200) return { status: res.status, data: res.data, ms }
    const messages = res.text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
    const of = (type) => messages.filter(m => m.type === type)
    return {
      status: res.status,
      ms,
      messages,
      started: of('started')[0],
      error: of('error')[0],
      done: of('done')[0],
      results: of('done')[0]?.results || [],
      columns: of('columns'),
      rows: (seq) => of('rows').filter(m => m.seq === seq).flatMap(m => m.rows),
    }
  }
}

module.exports = { startBackend, mockModule, BACKEND_DIR }
