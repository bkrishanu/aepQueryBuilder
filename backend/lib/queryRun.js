// Streaming a query run to the browser (shared by AEP and Direct mode).
const { SESSION_KEY, seal } = require('./session')
const { adobeErrorMessage } = require('./aep')
const { QUERY_LIMITS, USE_CURSOR, withPgClient, runStatements, isQueryServiceHost, sendCancelRequest, errorHttpStatus } = require('./pg')

/** Aborts when the client disconnects before the response has been sent. */
function clientAbortSignal(res) {
  const ac = new AbortController()
  res.on('close', () => { if (!res.writableEnded) ac.abort() })
  return ac.signal
}

/**
 * Statements to execute from a request body: `queries` (array, as the editor
 * sends) or a single `query` string. Returns null when there is nothing to run.
 */
function statementsFromBody({ queries, query } = {}) {
  const list = Array.isArray(queries) ? queries : [query]
  const stmts = list.filter(q => typeof q === 'string').map(q => q.trim()).filter(Boolean)
  return stmts.length ? stmts : null
}

const CANCEL_AAD = Buffer.from('aep_query_cancel_v1')
const CANCEL_TOKEN_TTL_MS = 6 * 60 * 60 * 1000

/**
 * Shared body of /api/query and /api/query/direct. Streams newline-delimited JSON:
 *   { type: 'started', cancelToken, limits }  — once connected; cancelToken is null
 *                                        when no SESSION_SECRET is configured;
 *                                        limits = QUERY_LIMITS (maxRows, maxRunRows, …)
 *   { type: 'statement', index, startedAt }   — before each statement runs
 *   { type: 'columns', seq, index, columns }  — result set `seq` of statement `index`
 *                                        opens; columns = [{ name, label, dataTypeID }]
 *   { type: 'rows', seq, rows }               — a batch of rows (arrays, in column order)
 *   { type: 'done', results, duration }       — results = summaries without rows
 *                                        (see runStatements); results[seq] ↔ seq
 *   { type: 'error', error, httpStatus }      — the run could not start (auth, connection, …)
 * The HTTP status is committed (200) before any SQL runs, so a statement's
 * failure is reported in its result: status 'error' with the Postgres code,
 * position and httpStatus (400 for errors in the SQL, 500 for server-side ones).
 * Rows are read in batches (a cursor on Postgres, a streamed simple query on
 * Query Service) and written as they arrive, waiting for the socket to drain —
 * the server holds one batch at a time, never the result.
 * The cancel token lets any server instance cancel this run through
 * /api/query/cancel — on serverless hosts the browser dropping the request is
 * not reliably reported to the function that is running the query.
 */
async function executeQueryRequest(res, statements, signal, getPgConfig, cancelContext = {}) {
  const t0 = Date.now()
  res.status(200)
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Accel-Buffering', 'no')
  // resolves once the line is flushed (or the browser has gone), so a large
  // result is never buffered in memory faster than the client reads it
  const send = (obj) => {
    if (res.writableEnded || res.destroyed) return
    if (res.write(JSON.stringify(obj) + '\n')) return
    return new Promise(resolve => {
      const done = () => { res.off('drain', done); res.off('close', done); resolve() }
      res.once('drain', done)
      res.once('close', done)
    })
  }
  try {
    const pgConfig = await getPgConfig()
    const onConnected = (client) => {
      const canCancel = SESSION_KEY && client.processID != null && client.secretKey != null
      send({
        type: 'started',
        cancelToken: canCancel
          ? seal({ ...cancelContext, host: pgConfig.host, address: pgConfig.address, port: pgConfig.port, pid: client.processID, key: client.secretKey, exp: Date.now() + CANCEL_TOKEN_TTL_MS }, CANCEL_AAD)
          : null,
        limits: QUERY_LIMITS,
      })
    }
    const queryService = isQueryServiceHost(pgConfig.host)
    const results = await withPgClient(pgConfig, client => {
      // Query Service ignores CancelRequest, so a timeout there just closes the connection
      const cancelRunning = !queryService && client.processID != null && client.secretKey != null
        ? () => sendCancelRequest(pgConfig, client.processID, client.secretKey).catch(() => false)
        : null
      const deadline = QUERY_LIMITS.runTimeoutMs > 0 ? t0 + QUERY_LIMITS.runTimeoutMs : Infinity
      return runStatements(client, statements, signal, send, QUERY_LIMITS, USE_CURSOR && !queryService, cancelRunning, deadline)
    }, signal, onConnected)
    await send({ type: 'done', results, duration: Date.now() - t0 })
    if (res.locals.log) {
      const count = (status) => results.filter(r => r.status === status).length
      Object.assign(res.locals.log, {
        host: pgConfig.host,
        statements: statements.length,
        resultSets: results.length,
        rows: results.reduce((n, r) => n + (typeof r.rowCount === 'number' ? r.rowCount : 0), 0),
        ...(count('error') && { errors: count('error'), errorCodes: [...new Set(results.map(r => r.code).filter(Boolean))] }),
        ...(count('cancelled') && { cancelled: count('cancelled') }),
        ...(results.some(r => r.timedOut) && { timedOut: results.filter(r => r.timedOut).length }),
        ...(results.some(r => r.truncated) && { truncated: true }),
      })
    }
  } catch (err) {
    if (res.locals.log) res.locals.log.runError = err.cancelled ? 'cancelled' : err.code || err.response?.status || 'failed'
    if (!(signal.aborted || err.cancelled)) {
      send({
        type: 'error',
        // a refused connection is an AggregateError (one per address tried) with an empty message
        error: adobeErrorMessage(err),
        httpStatus: err.response?.status || err.status || errorHttpStatus(err),
      })
    }
  }
  res.end()
}

module.exports = { clientAbortSignal, statementsFromBody, CANCEL_AAD, executeQueryRequest }
