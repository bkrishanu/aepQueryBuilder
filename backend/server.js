require('dotenv').config({ quiet: true })
const express = require('express')
const { requestLog, apiHeaders } = require('./lib/middleware')
const { DEFAULT_PG_PORT, QUERY_LIMITS } = require('./lib/pg')
const { SHARED: SHARED_RATE_LIMITS } = require('./lib/rateLimitStore')

// Layout:
//   lib/env.js           settings from environment variables
//   lib/middleware.js    request log, response headers, rate limits
//   lib/session.js       encrypted cookies, the AEP credential session
//   lib/aep.js           Adobe IMS token, API headers, error messages
//   lib/pg.js            Postgres connections, cancel, statement execution
//   lib/directPolicy.js  which hosts Direct Connection may reach
//   lib/queryRun.js      streaming a query run to the browser (NDJSON)
//   routes/session.js    /api/session
//   routes/aep.js        /api/sandboxes, /api/connect, /api/query
//   routes/cancel.js     /api/query/cancel
//   routes/direct.js     /api/connect/direct, /api/query/direct
//   routes/explorer.js   /api/datasets, /api/schema

const app = express()
// The UI and the API share one origin (Vite proxy locally, Vercel rewrites in
// production), so no CORS headers are sent: browsers won't let scripts on other
// sites read API responses, or send the JSON requests the API expects.
// One proxy hop (Vercel's edge, or the Vite dev proxy) sits in front, so
// req.ip is the browser's address, which the rate limits key on.
app.set('trust proxy', 1)
app.disable('x-powered-by') // don't advertise the framework
// logged and given the API headers before the body is read, so a request
// refused for its body is too
app.use(requestLog)
app.use(apiHeaders)
// Long SQL (large IN lists, many statements) needs more than Express's 100 KB.
const BODY_LIMIT = '1mb'
app.use(express.json({ limit: BODY_LIMIT }))

/**
 * GET /api/config → { defaultPort, limits: { maxRows, maxRunRows, pageSize, batchSize, statementTimeoutMs, runTimeoutMs },
 *                     rateLimitStore: 'shared' | 'memory' }
 * Non-secret settings the UI needs so it never hard-codes its own copies.
 */
app.get('/api/config', (req, res) => {
  res.json({ defaultPort: DEFAULT_PG_PORT, limits: QUERY_LIMITS, rateLimitStore: SHARED_RATE_LIMITS ? 'shared' : 'memory' })
})

app.use(require('./routes/session'))
app.use(require('./routes/aep'))
app.use(require('./routes/cancel'))
app.use(require('./routes/direct'))
app.use(require('./routes/explorer'))

// ─── errors ──────────────────────────────────────────────────────────────────
// The API always answers in JSON ({ error, code }), never with Express's HTML
// error pages.
app.use('/api', (req, res) => res.status(404).json({ error: 'No such API endpoint.', code: 'NOT_FOUND' }))

// eslint-disable-next-line no-unused-vars -- Express spots an error handler by its four parameters
app.use((err, req, res, next) => {
  if (res.headersSent) return res.end() // a stream already under way: just close it
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: `The request is too large (over ${BODY_LIMIT}) — run the SQL in smaller parts.`, code: 'TOO_LARGE' })
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON.', code: 'BAD_JSON' })
  }
  const status = Number(err.status || err.statusCode)
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'Bad request.', code: 'BAD_REQUEST' })
  // the error's name and code only: its message could quote request data
  console.error(`Unhandled error in ${req.method} ${req.path}: ${err.name || 'Error'}${err.code ? ` (${err.code})` : ''}`)
  res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL' })
})

// ─── start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`[${new Date().toISOString()}] AEP Query Connector backend listening on port ${PORT}`)
})