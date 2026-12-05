// Cancel a running statement: Postgres CancelRequest, plus the Query Service API in AEP mode.
const express = require('express')
const axios = require('axios')
const { SESSION_KEY, unseal, readSession, sessionMisconfigured } = require('../lib/session')
const { getAccessToken, aepHeaders, adobeErrorMessage } = require('../lib/aep')
const { sendCancelRequest } = require('../lib/pg')
const { CANCEL_AAD } = require('../lib/queryRun')

const router = express.Router()

const QS_TERMINAL_STATES = new Set(['SUCCESS', 'FAILED', 'KILLED', 'CANCELLED', 'CANCELED', 'DELETED'])
const QS_CLOCK_SKEW_MS = 60 * 1000
// Query Service's API cancels only CTAS and INSERT INTO statements from SQL clients
// (the same check as the editor's isQsCancellable, frontend/src/sqlStatements.js)
function stripLeadingNoise(sql) {
  let i = 0
  for (;;) {
    while (i < sql.length && /\s/.test(sql[i])) i++
    if (sql.startsWith('--', i)) {
      const nl = sql.indexOf('\n', i)
      i = nl === -1 ? sql.length : nl + 1
    } else if (sql.startsWith('/*', i)) {
      // block comments nest, as in PostgreSQL
      let depth = 0
      let j = i
      for (; j < sql.length - 1; j++) {
        if (sql[j] === '/' && sql[j + 1] === '*') { depth++; j++ }
        else if (sql[j] === '*' && sql[j + 1] === '/') { j++; if (--depth === 0) break }
      }
      i = j + 1
    } else {
      return sql.slice(i)
    }
  }
}
const isQsCancellable = (sql) => {
  const s = stripLeadingNoise(String(sql || '')).toLowerCase()
  return /^insert\s+into\b/.test(s) || (/^create\s+table\b/.test(s) && /\bas\b/.test(s))
}
const normalizeSql = (sql) => String(sql || '').replace(/\s+/g, ' ').replace(/[\s;]+$/, '').trim()

// A query from a Postgres client shows up in GET /queries a few seconds after
// it starts (or only once it ends), so the lookup is retried.
const QS_LOOKUP_ATTEMPTS = 7
const QS_LOOKUP_INTERVAL_MS = 1500
// A finished entry counts as "this run" only if created this close to its start.
const QS_SAME_RUN_MS = 10 * 1000

/** The query whose `created` time is nearest `start` (entries without a valid time last). */
function closestToStart(queries, start) {
  const gap = (q) => { const t = Date.parse(q.created); return Number.isNaN(t) ? Infinity : Math.abs(t - start) }
  return queries.reduce((best, q) => (best === null || gap(q) < gap(best) ? q : best), null)
}

/**
 * Cancel a statement through the Query Service API (PATCH /queries/{id}
 * { op: 'cancel' }). Query Service does not act on the Postgres CancelRequest,
 * and the API has no SQL filter, so recent queries (including hidden ones) are
 * listed and the newest one whose SQL matches the running statement is used:
 *   unfinished → cancelled; finished → nothing to cancel; absent → retry.
 * Returns diagnostics: { cancelled, queryId?, state?, finished?, attempts, scanned, recent? }.
 */
async function cancelViaQueryApi(creds, sandbox, statement, startedAt, isAborted) {
  const token = await getAccessToken(creds)
  const headers = { Accept: 'application/json', ...aepHeaders({ token, API_KEY: creds.API_KEY, IMS_ORG: creds.IMS_ORG, SANDBOX_NAME: sandbox }) }
  const start = Number(startedAt) || Date.now()
  const since = new Date(start - QS_CLOCK_SKEW_MS).toISOString()
  const target = normalizeSql(statement).toLowerCase()
  let queries = []
  for (let attempt = 1; attempt <= QS_LOOKUP_ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise(r => setTimeout(r, QS_LOOKUP_INTERVAL_MS))
    if (isAborted()) break
    const list = await axios.get('https://platform.adobe.io/data/foundation/query/queries', {
      headers,
      // excludeHidden=false: queries from Postgres clients count as "non-user
      // driven" and are hidden from the default listing
      params: { orderby: '-created', limit: 50, property: `created>=${since}`, excludeHidden: false },
    })
    queries = Array.isArray(list.data?.queries) ? list.data.queries : []
    const sameSql = queries.filter(q => normalizeSql(q.request?.sql).toLowerCase() === target)
    // Someone else in the sandbox may be running the same SQL: take the
    // unfinished match created closest to when this run's statement started,
    // never simply the newest.
    const running = closestToStart(sameSql.filter(q => !QS_TERMINAL_STATES.has(String(q.state).toUpperCase())), start)
    if (running) {
      await axios.patch(
        `https://platform.adobe.io/data/foundation/query/queries/${encodeURIComponent(running.id)}`,
        { op: 'cancel' },
        { headers: { ...headers, 'Content-Type': 'application/json' } }
      )
      return { cancelled: true, queryId: running.id, state: running.state, attempts: attempt, scanned: queries.length }
    }
    const finished = closestToStart(sameSql.filter(q => Math.abs(Date.parse(q.created) - start) <= QS_SAME_RUN_MS), start)
    if (finished) {
      return { cancelled: false, finished: true, queryId: finished.id, state: finished.state, attempts: attempt, scanned: queries.length }
    }
  }
  return {
    cancelled: false,
    attempts: QS_LOOKUP_ATTEMPTS,
    scanned: queries.length,
    // what the API did return, to show why nothing matched: state and client
    // only, since these can be other people's queries — never their SQL
    recent: queries.slice(0, 5).map(q => ({ state: q.state, client: q.client })),
  }
}

/**
 * POST /api/query/cancel
 * Body: { token, statement?, startedAt? } — token is the cancelToken streamed by
 * /api/query or /api/query/direct; statement / startedAt identify the running
 * statement (from the stream's 'statement' messages).
 * 1. Sends a PostgreSQL CancelRequest (works on plain Postgres).
 * 2. AEP runs only: also cancels the matching query through the Query Service
 *    API, using the session cookie's credentials.
 * The token is sealed by this server, so it cannot be forged to target another host.
 * Returns { sent, api } — whether each path was delivered; whether the database
 * honoured it shows up in the original run's results.
 */
router.post('/api/query/cancel', async (req, res) => {
  if (!SESSION_KEY) return sessionMisconfigured(res)
  const t = typeof req.body?.token === 'string' ? unseal(req.body.token, CANCEL_AAD) : null
  if (!t) return res.status(400).json({ error: 'Invalid or expired cancel token.' })
  const { statement, startedAt } = req.body

  const viaApi = async () => {
    if (t.mode !== 'aep') return null
    if (typeof statement !== 'string' || !statement.trim()) return { cancelled: false, error: 'No statement given.' }
    if (!isQsCancellable(statement)) return { cancelled: false, unsupported: true }
    const session = await readSession(req)
    if (!session || session.c.IMS_ORG !== t.org) return { cancelled: false, error: 'No matching credential session.' }
    try {
      let gone = false
      res.on('close', () => { gone = true })
      return await cancelViaQueryApi(session.c, t.sandbox, statement, startedAt, () => gone)
    } catch (err) {
      return { cancelled: false, error: adobeErrorMessage(err), status: err.response?.status }
    }
  }
  const [sent, api] = await Promise.all([
    sendCancelRequest({ host: t.host, address: t.address, port: t.port }, t.pid, t.key),
    viaApi(),
  ])
  res.json({ sent, api })
})

module.exports = router
module.exports.closestToStart = closestToStart
module.exports.isQsCancellable = isQsCancellable
