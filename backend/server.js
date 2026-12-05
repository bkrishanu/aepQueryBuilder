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
app.use(express.json())
app.use(requestLog)
app.use(apiHeaders)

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

// ─── start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`[${new Date().toISOString()}] AEP Query Connector backend listening on port ${PORT}`)
})