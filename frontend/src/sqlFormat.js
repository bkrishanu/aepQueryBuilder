import { formatDialect, postgresql } from 'sql-formatter'

// ─── SQL formatting ───────────────────────────────────────────────────────────
// Query Service speaks PostgreSQL on the wire but parses Spark-flavoured SQL
// (explode, struct, transform, map['key'][0], $$ … $$ blocks). sql-formatter's
// PostgreSQL dialect tokenizes all of that correctly; its Spark dialect does not
// (it splits 'it''s' and rejects $$ blocks), so PostgreSQL is used and two
// cosmetic habits of it are undone afterwards: a space before the "(" of a
// function it doesn't know (explode (x)) and between chained subscripts
// (map['k'] [0]).
//
// Formatting must never change what a query does. formatSql() therefore checks
// its own output: every string literal, quoted identifier, dollar-quoted block
// and comment must come back byte-for-byte, and everything else may differ only
// in whitespace and letter case. If not, it throws and the editor is left alone.

const OPTIONS = {
  dialect: postgresql,
  tabWidth: 2,
  keywordCase: 'upper',
  linesBetweenQueries: 1,
}

// Words that, followed by "(", open a clause or list rather than call a function,
// so the space before the "(" is kept: IN (…), AS (…), OVER (…), VALUES (…), …
const KEEP_SPACE_BEFORE_PAREN = new Set([
  'all', 'and', 'any', 'as', 'between', 'by', 'case', 'else', 'exists', 'filter', 'from',
  'in', 'into', 'is', 'join', 'lateral', 'like', 'not', 'on', 'or', 'over', 'partition',
  'returning', 'select', 'set', 'some', 'table', 'then', 'union', 'using', 'values',
  'view', 'when', 'where', 'with', 'within', 'except', 'intersect', 'distinct', 'ilike',
  'rlike', 'having', 'limit', 'offset', 'order', 'group', 'cube', 'rollup', 'sets',
])

/**
 * Splits SQL into code and "verbatim" pieces: string literals ('…' with '' or
 * backslash escapes, as Query Service reads them), quoted identifiers ("…", `…`),
 * dollar-quoted blocks ($$…$$, $tag$…$tag$), -- line comments and /* *\/ comments.
 */
export function splitVerbatim(sql) {
  const parts = []
  let code = ''
  let i = 0
  const push = (text) => {
    if (code) { parts.push({ verbatim: false, text: code }); code = '' }
    parts.push({ verbatim: true, text })
  }
  while (i < sql.length) {
    const c = sql[i]
    const next = sql[i + 1]
    let end = -1
    if (c === "'" || c === '"' || c === '`') {
      end = i + 1
      while (end < sql.length) {
        if (c === "'" && sql[end] === '\\') { end += 2; continue }
        if (sql[end] === c) {
          if (sql[end + 1] === c) { end += 2; continue } // doubled quote
          break
        }
        end++
      }
      end = Math.min(end + 1, sql.length)
    } else if (c === '-' && next === '-') {
      end = sql.indexOf('\n', i)
      if (end === -1) end = sql.length
    } else if (c === '/' && next === '*') {
      end = sql.indexOf('*/', i + 2)
      end = end === -1 ? sql.length : end + 2
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))
      if (tag) {
        end = sql.indexOf(tag[0], i + tag[0].length)
        end = end === -1 ? sql.length : end + tag[0].length
      }
    }
    if (end === -1) { code += c; i++; continue }
    push(sql.slice(i, end))
    i = end
  }
  if (code) parts.push({ verbatim: false, text: code })
  return parts
}

// A name right after one of these is a table or view, not a function: "INTO t (a, b)".
const AFTER_TABLE_KEYWORD = /\b(?:table|into|view|exists|update)\s+(?:[\w$]+\.)*$/i

/** Undo sql-formatter's "fn (x)" and "a['k'] [0]" spacing in code (never inside quotes). */
function tidy(sql) {
  return splitVerbatim(sql).map(p => p.verbatim ? p.text : p.text
    .replace(/\]\s+\[/g, '][')
    .replace(/([A-Za-z_][\w$]*)[ \t]+\(/g, (m, word, offset, text) =>
      KEEP_SPACE_BEFORE_PAREN.has(word.toLowerCase()) || AFTER_TABLE_KEYWORD.test(text.slice(0, offset)) ? m : `${word}(`),
  ).join('')
}

/** Code with its verbatim pieces as separate tokens, whitespace dropped and case folded elsewhere. */
function fingerprint(sql) {
  const out = []
  for (const p of splitVerbatim(sql)) {
    if (p.verbatim) {
      // a line comment's trailing spaces don't matter; its content does
      out.push(p.text.startsWith('--') ? p.text.trimEnd() : p.text)
    } else {
      const code = p.text.replace(/\s+/g, '').toLowerCase()
      if (code) out.push(code)
    }
  }
  return out
}

/** True when `after` differs from `before` only in whitespace and case outside quotes and comments. */
export function sameMeaning(before, after) {
  const a = fingerprint(before)
  const b = fingerprint(after)
  return a.length === b.length && a.every((t, i) => t === b[i])
}

/**
 * Formats SQL (one or many statements). Throws with a user-facing message when
 * the SQL can't be parsed or formatting would change more than layout and case.
 */
export function formatSql(sql) {
  let out
  try {
    out = tidy(formatDialect(sql, OPTIONS))
  } catch (err) {
    // sql-formatter's parse errors carry a long hint after the first line
    throw new Error(`the SQL could not be parsed (${String(err.message || err).split('\n')[0]})`)
  }
  if (!sameMeaning(sql, out)) {
    throw new Error('the formatter would have changed more than spacing and keyword case, so the query was left as it is')
  }
  return out
}
