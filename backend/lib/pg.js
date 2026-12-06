const net = require('net')
const tls = require('tls')
const { Client, Query, types: pgTypes } = require('pg')
const Cursor = require('pg-cursor')
const { envInt } = require('./env')

// ─── postgres execution ──────────────────────────────────────────────────────
// Every Postgres connection goes through withPgClient, which closes the client
// in a finally block — on success, SQL errors, timeouts, dropped sockets and
// client-side cancellation alike — so a failed query never strands a session
// in the Query Service connection pool.

const PG_CONNECT_TIMEOUT_MS = 15000
const MAX_STATEMENTS = 100

// Single source of truth for the port used when none is given. The UI reads it
// from GET /api/config, so a blank port field behaves the same everywhere.
// Query Service listens on 80; set PG_DEFAULT_PORT=5432 for plain Postgres.
const DEFAULT_PG_PORT = envInt('PG_DEFAULT_PORT', 80)
const resolvePort = (port) => parseInt(port, 10) || DEFAULT_PG_PORT

// Query Service presents a publicly trusted certificate, so its connections are
// verified; other hosts (only reachable when an admin allows them) often use a
// self-signed one, so they are verified only with PG_TLS_VERIFY=all.
const PG_TLS_VERIFY_ALL = /^all$/i.test(process.env.PG_TLS_VERIFY || '')
const verifyTls = (host) => PG_TLS_VERIFY_ALL || isQueryServiceHost(host)

// Result limits. Rows are read through a cursor CURSOR_BATCH_SIZE at a time and
// streamed straight to the browser, so the server never holds more than one
// batch; at most MAX_ROWS rows are returned per result set, and MAX_RUN_ROWS
// in all the result sets of one run (0 turns that cap off) — the browser keeps
// every row it is sent. PAGE_SIZE is how many rows the results grid shows per page.
const QUERY_LIMITS = {
  maxRows:   envInt('QUERY_MAX_ROWS', 10000),
  maxRunRows: runRowsSetting(),
  pageSize:  envInt('QUERY_PAGE_SIZE', 100),
  batchSize: envInt('QUERY_CURSOR_BATCH_SIZE', 500),
  statementTimeoutMs: secondsSetting('QUERY_STATEMENT_TIMEOUT', 240),
  runTimeoutMs: secondsSetting('QUERY_RUN_TIMEOUT', 280),
}

/**
 * QUERY_STATEMENT_TIMEOUT (seconds, default 240; 0 turns it off): a statement
 * still running after this long is cancelled and reported as timed out, and the
 * run continues with the next statement.
 * QUERY_RUN_TIMEOUT (seconds, default 280; 0 turns it off): the time a whole run
 * (every statement of one request) may take. The statement running when it is
 * reached is stopped the same way and the rest are skipped. Keep it below the
 * host's function time limit (300 s on Vercel by default), so a run of several
 * slow statements is stopped cleanly instead of cut off when the function is killed.
 */
function secondsSetting(name, fallback) {
  const raw = (process.env[name] || '').trim()
  if (raw === '0') return 0
  return envInt(name, fallback) * 1000
}

/** QUERY_MAX_RUN_ROWS (default 50,000; 0 turns it off). */
function runRowsSetting() {
  return (process.env.QUERY_MAX_RUN_ROWS || '').trim() === '0' ? 0 : envInt('QUERY_MAX_RUN_ROWS', 50000)
}
// After a timeout's CancelRequest, how long to wait before dropping the connection.
const TIMEOUT_GRACE_MS = 10000
// A statement that finished as its timeout fired: how long to let the server
// handle the CancelRequest (now aimed at an idle connection) before the next one.
const STRAY_CANCEL_WAIT_MS = 250
// QUERY_USE_CURSOR=false streams every statement over the simple query protocol
// instead (Query Service always is — see isQueryServiceHost).
const USE_CURSOR = !/^(0|false|no|off)$/i.test(process.env.QUERY_USE_CURSOR || '')

// Date and time values are passed on exactly as the database writes them.
// pg's default turns them into JavaScript Dates, which drops microseconds,
// prints them as UTC ISO strings ("…T10:00:00.123Z") and reads dates and
// timestamps without a time zone in the server's own zone — on a server outside
// UTC, date '2024-01-01' became 2023-12-31. Arrays of them become arrays of text.
const TEXT_TYPES = new Set([
  1082, // date
  1083, // time
  1114, // timestamp
  1184, // timestamptz
  1266, // timetz
  1186, // interval
])
const TEXT_ARRAY_TYPES = new Set([1182, 1183, 1115, 1185, 1270, 1187]) // arrays of the above
const RESULT_TYPES = pgTypes && {
  getTypeParser(oid, format = 'text') {
    if (format === 'text' && TEXT_TYPES.has(oid)) return String
    if (format === 'text' && TEXT_ARRAY_TYPES.has(oid)) return pgTypes.getTypeParser(1009, 'text') // text[]
    return pgTypes.getTypeParser(oid, format)
  },
}

class QueryCancelledError extends Error {
  constructor() {
    super('Query cancelled.')
    this.cancelled = true
  }
}

/**
 * Ask the server to cancel the statement running on backend `processID`
 * (protocol CancelRequest, sent on a separate connection — Postgres does not
 * notice a dropped socket while a query is busy). SSL is negotiated first, as
 * for the main connection, with a plaintext fallback. Resolves true once the
 * packet has been written (the protocol sends no reply), false on failure.
 */
function sendCancelRequest({ host, address, port }, processID, secretKey) {
  const packet = Buffer.alloc(16)
  packet.writeInt32BE(16, 0)
  packet.writeInt32BE(80877102, 4) // CancelRequest code
  packet.writeInt32BE(processID, 8)
  packet.writeInt32BE(secretKey, 12)
  const sslRequest = Buffer.alloc(8)
  sslRequest.writeInt32BE(8, 0)
  sslRequest.writeInt32BE(80877103, 4) // SSLRequest code

  return new Promise(resolve => {
    const sock = net.connect(resolvePort(port), address || host)
    let done = false
    let sent = false
    const finish = () => { if (!done) { done = true; sock.destroy(); resolve(sent) } }
    const timer = setTimeout(finish, 5000)
    sock.on('error', finish)
    sock.on('close', () => { clearTimeout(timer); finish() })
    sock.once('connect', () => sock.write(sslRequest))
    sock.once('data', (b) => {
      if (b[0] !== 0x53) { sent = true; return sock.end(packet) } // 'N' → no SSL, send in plaintext
      const tlsSock = tls.connect({ socket: sock, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: verifyTls(host) })
      tlsSock.on('error', finish)
      tlsSock.once('secureConnect', () => tlsSock.end(packet, () => { sent = true }))
    })
  })
}

/**
 * Open a Postgres client, run fn(client), and always close the client.
 * `address`, when given, is the IP to connect to (checked by the Direct
 * Connection policy); `host` is still the name the TLS certificate is checked
 * against.
 * When `signal` aborts (the browser cancelled the request) the running
 * statement is cancelled server-side and the client is closed.
 */
async function withPgClient({ host, address, port, database, user, password }, fn, signal, onConnected) {
  const client = new Client({
    host: address || host,
    port: resolvePort(port),
    database,
    user,
    password: password || '',
    ssl: { rejectUnauthorized: verifyTls(host), ...(address && !net.isIP(host) && { servername: host }) },
    connectionTimeoutMillis: PG_CONNECT_TIMEOUT_MS,
    ...(RESULT_TYPES && { types: RESULT_TYPES }),
  })
  // An idle socket error must not surface as an unhandled 'error' event and
  // crash the process; errors during a query reject that query instead.
  client.on('error', () => {})
  let closing = null
  const close = () => (closing ??= client.end().catch(() => {}))
  const onAbort = async () => {
    if (client.processID != null && client.secretKey != null) {
      await sendCancelRequest({ host, address, port }, client.processID, client.secretKey).catch(() => {})
    }
    await close()
  }
  let aborting = null
  const abortListener = () => { aborting = onAbort() }
  signal?.addEventListener('abort', abortListener, { once: true })
  try {
    if (signal?.aborted) throw new QueryCancelledError()
    await client.connect()
    onConnected?.(client)
    return await fn(client)
  } catch (err) {
    throw signal?.aborted ? new QueryCancelledError() : err
  } finally {
    signal?.removeEventListener('abort', abortListener)
    await aborting
    await close()
  }
}

// SQLSTATE classes caused by the query itself (syntax, unknown table/column,
// bad data, unsupported feature, …) → HTTP 400. Everything else — connection
// (08), resources (53), operator intervention (57), system (58), internal (XX),
// or a non-Postgres exception — is a server-side failure → HTTP 500.
const USER_ERROR_CLASSES = new Set(['0A', '21', '22', '23', '26', '2B', '2F', '34', '3D', '3F', '42', '44', 'P0'])

// Query Service often leaves the standard fields out and says it in the message:
// a generic code (58000, XX000, 08P01) with the real one written out
// ("SQLSTATE: 42703", or an error class such as [TABLE_OR_VIEW_NOT_FOUND]),
// and, for a syntax error, no position field but "line 2:3" (column from 1)
// within the statement as sent. Errors found after parsing (unknown table,
// column or function) say "line 3 pos 2" instead, but that counts within a
// query Query Service has reformatted, not the text sent (a missing table is
// at "line 3 pos 2" whatever the layout), so it is not used.
const GENERIC_CODES = new Set(['58000', 'XX000', '08P01'])
const ERROR_CLASS_CODES = {
  TABLE_OR_VIEW_NOT_FOUND: '42P01',
  UNRESOLVED_COLUMN: '42703',
  UNRESOLVED_ROUTINE: '42883',
  PARSE_SYNTAX_ERROR: '42601',
  SCHEMA_NOT_FOUND: '3F000',
}

/**
 * The SQLSTATE a Query Service message states, or undefined. The last
 * "SQLSTATE: …" is Query Service's own (it ends the message); an earlier one
 * can be the user's SQL echoed back. The error class opens the reason, before
 * any echoed SQL, so the first known one is used.
 */
function codeFromMessage(message) {
  const stated = [...message.matchAll(/\bSQLSTATE:\s*([0-9A-Z]{5})\b/g)].pop()
  if (stated) return stated[1]
  for (const m of message.matchAll(/\[([A-Z][A-Z_]+)(?:\.[A-Z_]+)?\]/g)) {
    if (ERROR_CLASS_CODES[m[1]]) return ERROR_CLASS_CODES[m[1]]
  }
  return undefined
}

/**
 * 1-based character position in `statement` that a Query Service syntax error
 * points at, or undefined. Only Query Service's own form counts — "Reason:
 * [line 2:3: …" — so text such as a user's RAISE EXCEPTION 'line 2:5' on
 * plain PostgreSQL is never taken for a place.
 */
function positionFromMessage(message, statement) {
  const at = /\[line (\d+):(\d+): /.exec(message)
  if (!at) return undefined
  const line = +at[1], col = +at[2] // col: 1-based
  const lines = statement.split('\n')
  if (line < 1 || line > lines.length || col < 1 || col > lines[line - 1].length + 1) return undefined
  let offset = 0
  for (let i = 0; i < line - 1; i++) offset += lines[i].length + 1
  return offset + col
}

/** { code, position } of a database error, from its fields or (Query Service) its message. */
function errorDetails(err, statement) {
  let code = typeof err?.code === 'string' ? err.code : ''
  const message = typeof err?.message === 'string' ? err.message : ''
  // only database errors (they carry a code) are read; other exceptions are left alone
  if (GENERIC_CODES.has(code)) code = codeFromMessage(message) || code
  let position = err?.position ? parseInt(err.position, 10) : undefined
  if (!position && code && typeof statement === 'string') position = positionFromMessage(message, statement)
  return { code, position }
}

/**
 * HTTP status that describes an error: 400 for a problem with the user's SQL, else 500.
 * `statement`: the SQL the error is about, when there is one.
 */
function errorHttpStatus(err, statement) {
  const { code, position } = errorDetails(err, statement)
  if (USER_ERROR_CLASSES.has(code.slice(0, 2))) return 400
  // an error that points into the SQL is about the SQL
  if (position) return 400
  return 500
}

/** Postgres error (from running `statement`) → { error, code?, position?, hint?, detail?, httpStatus } for the client. */
function pgErrorInfo(err, statement) {
  const info = { error: err.message || String(err) }
  const { code, position } = errorDetails(err, statement)
  if (code) info.code = code
  if (position) info.position = position
  if (err.hint) info.hint = err.hint
  if (err.detail) info.detail = err.detail
  info.httpStatus = errorHttpStatus(err, statement)
  return info
}

/**
 * pg field descriptions → [{ name, label, dataTypeID }]. Rows travel as arrays
 * (rowMode 'array'), so columns that share a name (`SELECT w._id, m._id …`)
 * keep their own values; `label` makes repeated names distinct for display:
 * _id, _id (2), _id (3) — skipping any label a real column already uses.
 */
function describeColumns(fields) {
  const taken = new Set(fields.map(f => f.name))
  const seen = new Map()
  return fields.map(f => {
    const n = (seen.get(f.name) || 0) + 1
    seen.set(f.name, n)
    let label = f.name
    if (n > 1) {
      let k = n
      while (taken.has(label = `${f.name} (${k})`)) k++
      taken.add(label)
    }
    return { name: f.name, label, dataTypeID: f.dataTypeID }
  })
}

/** JSON-safe cell value: bytea Buffers become Postgres hex text (\x…). */
const toJsonValue = (v) => (Buffer.isBuffer(v) ? `\\x${v.toString('hex')}` : v)
const toJsonRow = (row) => (row.some(Buffer.isBuffer) ? row.map(toJsonValue) : row)

/**
 * A pg-cursor whose buffer for one read() never exceeds `cap` rows. A server
 * that ignores the Execute row limit (and sends the whole result at once) then
 * still cannot push more than maxRows + 1 rows into memory; the extra rows are
 * dropped and the result is reported as truncated.
 */
class BoundedCursor extends Cursor {
  constructor(text, cap) {
    super(text, null, { rowMode: 'array' })
    this.cap = cap
    this.overflow = false
  }

  handleDataRow(msg) {
    if (this._rows.length >= this.cap) { this.overflow = true; return }
    super.handleDataRow(msg)
  }
}

// The extended protocol (which cursors use) accepts one statement per query string.
const isMultiCommandError = (err) => /cannot insert multiple commands into a prepared statement/i.test(err?.message || '')
// A server without cursor (portal) support rejects the protocol, not the SQL — nothing ran yet.
const isCursorUnsupported = (err) => err?.code === '0A000' || err?.code === '08P01' || isMultiCommandError(err)

/**
 * Run one statement through a cursor, streaming its rows in batches.
 * onColumns(columns) fires once the result shape is known; onRows(rows) gets
 * each batch (awaited, so a slow browser throttles the database read).
 * `budget` ({ left }) is the rows the run may still return; it is shared by
 * every result set of the run and takes what this one returned.
 * Resolves { command, rowCount, truncated, runLimit } or rejects with the pg
 * error; `opened` on the error tells whether its result set was already announced.
 */
async function runWithCursor(client, statement, { maxRows: setMax, batchSize }, budget, onColumns, onRows) {
  const maxRows = Math.min(setMax, budget.left)
  const cursor = client.query(new BoundedCursor(statement, maxRows + 1))
  let returned = 0
  let truncated = false
  let opened = false
  try {
    for (;;) {
      const want = Math.min(batchSize, maxRows + 1 - returned)
      let rows = await cursor.read(want)
      if (!opened && cursor._result.fields.length) {
        opened = true
        await onColumns(describeColumns(cursor._result.fields))
      }
      if (cursor.overflow || returned + rows.length > maxRows) {
        truncated = true
        rows = rows.slice(0, maxRows - returned)
      }
      if (rows.length) {
        returned += rows.length
        await onRows(rows.map(toJsonRow))
      }
      if (truncated || rows.length < want) break
    }
    if (truncated) await cursor.close() // stops the server producing more rows
  } catch (err) {
    err.opened = opened
    throw err
  } finally {
    budget.left -= returned
  }
  const r = cursor._result
  return {
    command: r.command || null,
    // CommandComplete after a batched read counts only the last batch, so a
    // result set's size is what was read; other commands report their own count
    rowCount: opened ? returned : typeof r.rowCount === 'number' ? r.rowCount : null,
    truncated,
    // cut short by the run's total, not by this result set's own limit
    runLimit: truncated && maxRows < setMax,
  }
}

/**
 * Simple-protocol query that announces each result set as it starts
 * ('resultSet' with the pg Result): at its RowDescription, or — for a command
 * without rows (INSERT, SET, …) — at its CommandComplete. With a 'row'
 * listener attached, pg hands rows over one by one and keeps none of them.
 */
class StreamingQuery extends Query {
  handleRowDescription(msg) {
    super.handleRowDescription(msg)
    this.emit('resultSet', this._result)
  }

  handleCommandComplete(msg, connection) {
    super.handleCommandComplete(msg, connection)
    if (!this._result.fields.length) this.emit('resultSet', this._result)
  }
}

/**
 * Run one statement over the simple query protocol, streaming its rows in
 * batches. Used for Query Service (which mishandles cursor fetches) and for
 * strings holding several statements. Only the current batch is held; rows
 * past maxRows are read and dropped (Query Service can't stop a SELECT), and
 * the socket is paused while the browser catches up.
 * `budget` ({ left }) is the rows the run may still return (see runWithCursor).
 * onSet(columns) → { seq, wait } announces a result set; onRows(seq, rows) → wait?
 * Resolves [{ seq, command, rowCount, truncated, runLimit }] or rejects with the pg
 * error (`opened` tells whether a result set was already announced).
 */
function runStreamed(client, statement, { maxRows, batchSize }, budget, onSet, onRows) {
  return new Promise((resolve, reject) => {
    const stream = client.connection.stream
    let paused = 0
    const gate = (wait) => {
      if (!wait) return
      if (paused++ === 0) stream.pause()
      wait.then(() => { if (--paused === 0) stream.resume() })
    }
    const sets = new Map() // pg Result → { seq, returned, truncated, batch }
    let current = null
    const flush = (s) => {
      if (!s?.batch.length) return
      const rows = s.batch
      s.batch = []
      gate(onRows(s.seq, rows))
    }

    const q = new StreamingQuery({ text: statement, rowMode: 'array' })
    q.on('resultSet', (result) => {
      flush(current)
      const { seq, wait } = onSet(describeColumns(result.fields))
      gate(wait)
      current = { result, seq, returned: 0, truncated: false, runLimit: false, batch: [] }
      sets.set(result, current)
    })
    q.on('row', (row, result) => {
      const s = sets.get(result)
      if (s.returned >= maxRows) { s.truncated = true; return }
      if (budget.left <= 0) { s.truncated = s.runLimit = true; return }
      s.returned++
      budget.left--
      s.batch.push(toJsonRow(row))
      if (s.batch.length >= batchSize) flush(s)
    })
    q.on('error', (err) => {
      err.opened = sets.size > 0
      reject(err)
    })
    q.on('end', () => {
      flush(current)
      resolve([...sets.values()].map(({ result, seq, returned, truncated, runLimit }) => ({
        seq,
        command: result.command || null,
        rowCount: result.fields.length ? returned : typeof result.rowCount === 'number' ? result.rowCount : null,
        truncated,
        runLimit,
      })))
    })
    client.query(q)
  })
}

// Query Service accepts the extended protocol but answers a cursor's partial
// fetch as if the query were complete, then keeps sending rows — pg drops the
// connection ("Received unexpected dataRow message from backend").
const isQueryServiceHost = (host) => /\.adobe\.io$/i.test(String(host || '').trim())

/**
 * Run statements one at a time on a single connection, streaming results
 * through `emit` (see executeQueryRequest for the messages). A failing
 * statement is reported and execution continues with the next one; if the
 * connection itself is lost, the remaining statements are reported as skipped.
 * A statement that yields several result sets produces one entry each.
 * A statement cancelled through /api/query/cancel ends the run: it is reported
 * as 'cancelled' and the remaining statements as skipped.
 * Rows are read through a cursor when `useCursor`, else streamed over the
 * simple protocol (runStreamed). Each result set returns at most limits.maxRows
 * rows, and the run at most limits.maxRunRows in all (0: no run total); a result
 * set cut short by the run total is marked truncated and runLimit.
 * A statement running longer than limits.statementTimeoutMs is reported as an
 * error with timedOut: true and the run continues. Once `deadline` (a time in ms,
 * from limits.runTimeoutMs) passes, the running statement is stopped the same
 * way and the rest are skipped. It is stopped through
 * `cancelRunning` (a CancelRequest), and the connection is closed if it is
 * still running TIMEOUT_GRACE_MS later — at once when there is no cancelRunning.
 * Returns the result summaries, without rows:
 *   [{ statement, index, status: 'success'|'error'|'cancelled'|'skipped', columns, rowCount,
 *      command, duration, truncated?, runLimit?, error?, code?, position?, httpStatus? }]
 * Entry `seq` of the array is the result set the 'columns' / 'rows' messages
 * with that seq belong to.
 */
async function runStatements(client, statements, signal, emit, limits, useCursor, cancelRunning, deadline = Infinity) {
  let lost = false
  client.on('end', () => { lost = true })
  const results = []
  const budget = { left: limits.maxRunRows > 0 ? limits.maxRunRows : Infinity }
  for (const [i, statement] of statements.entries()) {
    if (signal?.aborted) throw new QueryCancelledError()
    if (lost) {
      results.push({ statement, index: i, status: 'skipped', error: 'Skipped — the database connection was lost.' })
      continue
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      results.push({ statement, index: i, status: 'skipped', error: `Skipped — the run reached its ${formatSeconds(limits.runTimeoutMs)} time limit (QUERY_RUN_TIMEOUT).` })
      continue
    }
    const t0 = Date.now()
    await emit({ type: 'statement', index: i, startedAt: t0 })
    let entry = null // summary of the result set being streamed
    const open = (columns) => {
      entry = { statement, index: i, status: 'success', columns, rowCount: null, command: null }
      const seq = results.push(entry) - 1
      return { seq, wait: emit({ type: 'columns', seq, index: i, columns }) }
    }
    // statement timeout: cancel the statement, and drop the connection if the
    // server ignores the cancel (or, without cancelRunning, drop it at once)
    let timedOut = false
    let graceTimer = null
    let cancelSent = null // delivery of the timeout's CancelRequest
    const statementLimit = limits.statementTimeoutMs > 0 ? limits.statementTimeoutMs : Infinity
    const timeoutMs = Math.min(statementLimit, remaining)
    const byRunLimit = remaining < statementLimit
    const timer = Number.isFinite(timeoutMs) && setTimeout(() => {
      timedOut = true
      cancelSent = cancelRunning?.() ?? null
      graceTimer = setTimeout(() => client.end().catch(() => {}), cancelRunning ? TIMEOUT_GRACE_MS : 0)
    }, timeoutMs)
    try {
      let done = false
      if (useCursor) {
        try {
          let seq = -1
          const r = await runWithCursor(client, statement, limits, budget,
            async (columns) => { const o = open(columns); seq = o.seq; await o.wait },
            (rows) => emit({ type: 'rows', seq, rows }))
          if (!entry) await open([]).wait // no result set (INSERT, SET, …)
          Object.assign(entry, {
            command: r.command,
            rowCount: r.rowCount,
            truncated: r.truncated || undefined,
            runLimit: r.runLimit || undefined,
            duration: Date.now() - t0,
          })
          done = true
        } catch (err) {
          if (err.opened || signal?.aborted || !isCursorUnsupported(err)) throw err
          // nothing ran: retry without a cursor — and, when the server rejected
          // the protocol itself, skip cursors for the rest of the run
          if (!isMultiCommandError(err)) useCursor = false
        }
      }
      if (!done) {
        const sets = await runStreamed(client, statement, limits, budget, open, (seq, rows) => emit({ type: 'rows', seq, rows }))
        const duration = Date.now() - t0
        if (!sets.length) await open([]).wait // e.g. a statement that is only a comment
        for (const s of sets) {
          Object.assign(results[s.seq], { command: s.command, rowCount: s.rowCount, truncated: s.truncated || undefined, runLimit: s.runLimit || undefined, duration })
        }
        if (!sets.length) entry.duration = duration
      }
      // The timeout fired just as the statement finished: its CancelRequest is
      // still on its way and would stop the next statement instead. Once it has
      // been delivered (and briefly handled), the idle connection ignores it.
      if (timedOut && cancelSent) {
        clearTimeout(graceTimer)
        await cancelSent
        await new Promise(r => setTimeout(r, STRAY_CANCEL_WAIT_MS))
      }
    } catch (err) {
      if (signal?.aborted) throw new QueryCancelledError()
      // a result set that fails part-way through keeps its slot, now as the failure
      const failed = (status) => {
        const info = { statement, index: i, status, duration: Date.now() - t0, columns: [], rowCount: null, command: null, ...pgErrorInfo(err, statement) }
        if (entry && err.opened) Object.assign(entry, info)
        else results.push(info)
        return info
      }
      if (timedOut) {
        Object.assign(failed('error'), {
          error: byRunLimit
            ? `Statement stopped after ${formatSeconds(timeoutMs)} — the run reached its ${formatSeconds(limits.runTimeoutMs)} time limit (QUERY_RUN_TIMEOUT).`
            : `Statement timed out after ${formatSeconds(timeoutMs)} and was stopped (QUERY_STATEMENT_TIMEOUT).`,
          code: '57014',
          httpStatus: 504,
          timedOut: true,
        })
        continue
      }
      if (isUserCancel(err)) {
        // cancelled via /api/query/cancel: report it and run nothing further
        failed('cancelled')
        const rest = statements.slice(i + 1)
        rest.forEach((s, k) => results.push({ statement: s, index: i + 1 + k, status: 'skipped', error: 'Skipped — the run was cancelled.' }))
        break
      }
      failed('error')
    } finally {
      clearTimeout(timer)
      clearTimeout(graceTimer)
    }
  }
  return results
}

const formatSeconds = (ms) => {
  const s = Math.round(ms / 1000)
  return s % 60 === 0 && s >= 60 ? `${s / 60} min` : `${s} s`
}

/** SQLSTATE 57014 (query_canceled) that isn't a statement_timeout. */
const isUserCancel = (err) => err?.code === '57014' && !/timeout/i.test(err.message || '')

module.exports = {
  MAX_STATEMENTS, DEFAULT_PG_PORT, resolvePort, verifyTls, QUERY_LIMITS, USE_CURSOR,
  QueryCancelledError, sendCancelRequest, withPgClient, errorHttpStatus, pgErrorInfo,
  describeColumns, runStatements, isQueryServiceHost, isUserCancel,
}
