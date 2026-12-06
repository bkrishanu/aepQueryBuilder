// Parses a Postgres connect string into { host, port, dbName, user, password, sslmode }.
// Accepts the libpq key=value form — optionally wrapped as `psql "…"`, as AEP's
// "Credentials" panel copies it — or a postgres:// / postgresql:// URI.
// Only keys present in the string are returned. Throws on unparseable input.
export function parseConnectString(raw) {
  let s = raw.trim().replace(/^psql\s+/i, '').trim()
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s.at(-1) === s[0]) s = s.slice(1, -1).trim()
  if (!s) throw new Error('Connect string is empty.')

  if (/^postgres(ql)?:\/\//i.test(s)) {
    let u
    try { u = new URL(s) } catch { throw new Error('Invalid postgres:// URI.') }
    const out = {}
    // an IPv6 address comes as [::1]; the host field takes it without brackets
    if (u.hostname) out.host = decodeURIComponent(u.hostname).replace(/^\[(.*)\]$/, '$1')
    if (u.port) out.port = u.port
    const db = decodeURIComponent(u.pathname.replace(/^\//, ''))
    if (db) out.dbName = db
    if (u.username) out.user = decodeURIComponent(u.username)
    if (u.password) out.password = decodeURIComponent(u.password)
    for (const [k, v] of u.searchParams) {
      if (k === 'host') out.host = v
      else if (k === 'port') out.port = v
      else if (k === 'dbname') out.dbName = v
      else if (k === 'user') out.user = v
      else if (k === 'password') out.password = v
      else if (k === 'sslmode') out.sslmode = v
    }
    return out
  }

  // libpq key=value pairs; values may be single-quoted with \' and \\ escapes.
  const kv = {}
  let i = 0
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++
    if (i >= s.length) break
    const keyStart = i
    while (i < s.length && s[i] !== '=' && !/\s/.test(s[i])) i++
    const key = s.slice(keyStart, i).toLowerCase()
    while (i < s.length && /\s/.test(s[i])) i++
    if (!key || s[i] !== '=') throw new Error(`Expected "=" after "${key || s.slice(keyStart, keyStart + 10)}".`)
    i++
    while (i < s.length && /\s/.test(s[i])) i++
    let val = ''
    if (s[i] === "'") {
      i++
      while (i < s.length && s[i] !== "'") {
        if (s[i] === '\\' && i + 1 < s.length) i++
        val += s[i++]
      }
      if (s[i] !== "'") throw new Error(`Unterminated quoted value for "${key}".`)
      i++
    } else {
      while (i < s.length && !/\s/.test(s[i])) {
        if (s[i] === '\\' && i + 1 < s.length) i++
        val += s[i++]
      }
    }
    kv[key] = val
  }
  const out = {}
  if (kv.host ?? kv.hostaddr) out.host = kv.host ?? kv.hostaddr
  if (kv.port) out.port = kv.port
  if (kv.dbname) out.dbName = kv.dbname
  if (kv.user) out.user = kv.user
  if (kv.password) out.password = kv.password
  if (kv.sslmode) out.sslmode = kv.sslmode
  if (!Object.keys(out).length) throw new Error('No host, port, dbname, user or password found.')
  return out
}
