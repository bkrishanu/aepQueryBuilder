// A tiny PostgreSQL server for tests: speaks the wire protocol over TLS (the
// backend always asks for SSL), simple query protocol only — run the backend
// with QUERY_USE_CURSOR=false, as Query Service is.
//
// The query text picks the behaviour (case-insensitive "contains"):
//   two sets → two result sets in one statement
//   dup      → two columns both named _id
//   many     → 5 rows
//   grid     → 250 rows: id, grp (a / b / c), note (every 5th NULL), long_text (60+ characters), doc (JSON text)
//   dates    → date / time / timestamp / timestamptz / interval columns (+ arrays)
//   error    → syntax error (42601) at position 1
//   qs_syntax → Query Service syntax error: no position field, "line 1:8" in the message
//   no_such_table → Query Service unknown table: code 58000, the class in the message and "line 3 pos 2", which (as on the live service) is not a place in the statement sent
//   huge_failure → a 58000 error whose message is 3,000 characters long
//   stubborn → ignores CancelRequest and never finishes
//   slow     → runs until a CancelRequest arrives, then 57014
//   anything else → one row, column x = 1
// Logging in as user "reject" fails with 28P01.
//
// The TLS certificate is generated with openssl at start-up, so no key is
// committed; startFakePostgres() returns null when openssl isn't available.
const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const tls = require('tls')
const { spawnSync } = require('child_process')

const SSL_REQUEST = 80877103
const CANCEL_REQUEST = 80877102

function makeCertificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-pg-'))
  const key = path.join(dir, 'key.pem')
  const cert = path.join(dir, 'cert.pem')
  // on Windows, openssl usually comes with Git for Windows rather than on PATH
  const gitOpenssl = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin', 'openssl.exe')
  const exe = process.platform === 'win32' && spawnSync('openssl', ['version']).error && fs.existsSync(gitOpenssl) ? gitOpenssl : 'openssl'
  const r = spawnSync(exe, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' })
  if (r.error || r.status !== 0) return null
  const pair = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }
  fs.rmSync(dir, { recursive: true, force: true })
  return pair
}

// ── message encoding ──
const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b }
const i16 = (n) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b }
const cstr = (s) => Buffer.from(s + '\0')
const msg = (type, body) => Buffer.concat([Buffer.from(type), i32(4 + body.length), body])
const ready = () => msg('Z', Buffer.from('I'))
const INT4 = 23
const TEXT = 25
// date and time types, and their array types
const DATE_TYPES = { date: 1082, time: 1083, ts: 1114, tstz: 1184, timetz: 1266, iv: 1186, dates: 1182, tss: 1115 }
const rowDescription = (cols) => msg('T', Buffer.concat([i16(cols.length), ...cols.map(([name, type]) =>
  Buffer.concat([cstr(name), i32(0), i16(0), i32(type), i16(type === INT4 ? 4 : -1), i32(-1), i16(0)]))]))
const dataRow = (values) => msg('D', Buffer.concat([i16(values.length), ...values.map(v => {
  if (v === null) return i32(-1)
  const b = Buffer.from(String(v))
  return Buffer.concat([i32(b.length), b])
})]))
const complete = (tag) => msg('C', cstr(tag))
const errorResponse = (code, message, position) => msg('E', Buffer.concat([
  Buffer.from('S'), cstr('ERROR'), Buffer.from('V'), cstr('ERROR'), Buffer.from('C'), cstr(code), Buffer.from('M'), cstr(message),
  ...(position ? [Buffer.from('P'), cstr(String(position))] : []), Buffer.from([0]),
]))
const resultSet = (cols, rows) => Buffer.concat([rowDescription(cols), ...rows.map(dataRow), complete(`SELECT ${rows.length}`)])

function answer(sql) {
  const q = sql.toLowerCase()
  if (q.includes('wide')) return resultSet(Array.from({ length: 12 }, (_, i) => [`c${i + 1}`, INT4]), [Array.from({ length: 12 }, (_, i) => i + 1)])
  if (q.includes('insert into')) return complete('INSERT 0 3') // a command: no columns, rows affected
  if (q.includes('two sets')) return Buffer.concat([resultSet([['a', INT4]], [[1]]), resultSet([['b', TEXT]], [['x'], ['y']])])
  if (q.includes('dup')) return resultSet([['_id', TEXT], ['_id', TEXT]], [['left', 'right']])
  if (q.includes('dates')) return resultSet(Object.entries(DATE_TYPES), [[
    '2024-01-01', '10:00:00.123456', '2024-01-01 10:00:00.123456', '2024-01-01 10:00:00.123456+05:30',
    '10:00:00+05:30', '1 day 02:03:04', '{2024-01-01,2024-12-31}', '{"2024-01-01 10:00:00.5",NULL}',
  ]])
  if (q.includes('many')) return resultSet([['n', INT4]], [[1], [2], [3], [4], [5]])
  if (q.includes('grid')) return resultSet([['id', INT4], ['grp', TEXT], ['note', TEXT], ['long_text', TEXT], ['doc', TEXT]],
    Array.from({ length: 250 }, (_, i) => [i + 1, 'abc'[i % 3], i % 5 === 4 ? null : `note ${i + 1}`, `${'long value '.repeat(5)}${i + 1}`, `{"k":${i + 1},"nested":{"v":"x"}}`]))
  if (q.includes('qs_syntax')) return errorResponse('42601', "ErrorCode: 42601 queryId: e2e Syntax error encountered. Reason: [line 1:8: mismatched input 'qs_syntax' expecting {<EOF>, ';'}]")
  if (q.includes('no_such_table')) return errorResponse('58000', 'ErrorCode: 08P01 queryId: e2e Unknown error encountered. Reason: [[TABLE_OR_VIEW_NOT_FOUND] The table or view `no_such_table` cannot be found. SQLSTATE: 42P01; line 3 pos 2]')
  if (q.includes('huge_failure')) return errorResponse('58000', `ErrorCode: 08P01 queryId: e2e Unknown error encountered. Reason: [${'ROW (1, 2), '.repeat(250)}END_OF_MESSAGE]`)
  if (q.includes('error')) return errorResponse('42601', 'syntax error at or near "selec"', 1)
  return resultSet([['x', INT4]], [[1]])
}

async function startFakePostgres() {
  const pair = makeCertificate()
  if (!pair) return null
  const sessions = new Map() // pid → { socket, running }
  const cancels = []
  let nextPid = 1000
  let refuseNext = false // set by a statement containing refuse_next: the next connection is refused

  function serve(sock) {
    let buf = Buffer.alloc(0)
    let started = false
    const pid = nextPid++
    const session = { socket: sock, running: null }
    sock.on('error', () => {})
    sock.on('close', () => sessions.delete(pid))
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      for (;;) {
        if (!started) {
          if (buf.length < 8) return
          const len = buf.readInt32BE(0)
          if (buf.length < len) return
          const code = buf.readInt32BE(4)
          if (code === CANCEL_REQUEST) {
            const target = sessions.get(buf.readInt32BE(8))
            cancels.push({ pid: buf.readInt32BE(8), running: target?.running ?? null })
            if (target?.running === 'slow') {
              target.running = null
              target.socket.write(Buffer.concat([errorResponse('57014', 'canceling statement due to user request'), ready()]))
            }
            return sock.end()
          }
          const params = buf.subarray(8, len).toString().split('\0')
          const user = params[params.indexOf('user') + 1]
          buf = buf.subarray(len)
          started = true
          if (refuseNext) {
            refuseNext = false
            sock.end(errorResponse('53300', 'sorry, too many clients already'))
            return
          }
          if (user === 'reject') {
            sock.end(errorResponse('28P01', `password authentication failed for user "${user}"`))
            return
          }
          sessions.set(pid, session)
          sock.write(Buffer.concat([msg('R', i32(0)), msg('K', Buffer.concat([i32(pid), i32(4242)])), ready()]))
          continue
        }
        if (buf.length < 5) return
        const type = String.fromCharCode(buf[0])
        const len = buf.readInt32BE(1)
        if (buf.length < 1 + len) return
        const body = buf.subarray(5, 1 + len)
        buf = buf.subarray(1 + len)
        if (type === 'X') return sock.end()
        if (type !== 'Q') continue
        const sql = body.toString().replace(/\0$/, '')
        if (/drop_connection/i.test(sql)) return sock.destroy() // the connection drops mid-run
        if (/refuse_next/i.test(sql)) refuseNext = true
        if (/stubborn/i.test(sql)) session.running = 'stubborn'
        else if (/slow/i.test(sql)) session.running = 'slow'
        else sock.write(Buffer.concat([answer(sql), ready()]))
      }
    })
  }

  const server = net.createServer((raw) => {
    raw.on('error', () => {})
    raw.once('data', (first) => {
      if (first.length < 8 || first.readInt32BE(4) !== SSL_REQUEST) return raw.destroy()
      raw.write('S')
      const secure = new tls.TLSSocket(raw, { isServer: true, ...pair })
      serve(secure)
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    cancels,
    close: () => server.close(),
  }
}

module.exports = { startFakePostgres }
