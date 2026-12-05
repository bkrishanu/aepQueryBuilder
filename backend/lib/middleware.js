const { rateLimit } = require('express-rate-limit')

// ─── request log ─────────────────────────────────────────────────────────────
// One JSON line per API request on stdout (Vercel keeps it in the function's
// logs): method, path, status, duration, the error `code` the route answered
// with, the sandbox, and whatever the route adds to res.locals.log (query runs
// add the host, statement count, rows and statuses). Never SQL text, error
// messages (they can quote data), request bodies or credentials.
// LOG_REQUESTS=false turns it off.
const LOG_REQUESTS = !/^(0|false|no|off)$/i.test(process.env.LOG_REQUESTS || '')
function requestLog(req, res, next) {
  if (!LOG_REQUESTS) return next()
  const t0 = Date.now()
  const log = (res.locals.log = {})
  const json = res.json.bind(res)
  res.json = (body) => {
    if (typeof body?.code === 'string') log.code = body.code
    return json(body)
  }
  res.on('close', () => {
    const sandbox = typeof req.body?.SANDBOX_NAME === 'string' ? req.body.SANDBOX_NAME.slice(0, 100) : undefined
    console.log(JSON.stringify({
      t: new Date(t0).toISOString(),
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Date.now() - t0,
      ...(sandbox && { sandbox }),
      ...log,
      ...(!res.writableFinished && { aborted: true }),
    }))
  })
  next()
}

// ─── rate limits ─────────────────────────────────────────────────────────────
// Routes that check credentials are limited per IP, so they can't be used to
// try stolen API keys or guess database passwords at speed. Counters live in
// memory: per process locally, per warm function instance on Vercel. Each route
// gets its own counter (20 attempts per 15 minutes per IP).
const credentialCheckLimit = () => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next, options) => res.status(options.statusCode).json({
    error: 'Too many attempts from this address — wait a few minutes and try again.',
    code: 'RATE_LIMITED',
  }),
})

module.exports = { requestLog, credentialCheckLimit }
