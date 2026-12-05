import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatSql, sameMeaning, splitVerbatim } from '../src/sqlFormat.js'

test('formats a query with upper-case keywords on separate lines', () => {
  const out = formatSql('select a, b from t where a = 1')
  assert.equal(out, 'SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  a = 1')
})

test('formatting is stable: formatting twice changes nothing', () => {
  const once = formatSql("select explode(x) as e, m['k'][0] from t join u on t.id = u.id")
  assert.equal(formatSql(once), once)
})

test('function calls and chained subscripts stay tight', () => {
  const out = formatSql("select explode(items), struct(a, b), m['k'][0] from t")
  assert.match(out, /explode\(items\)/)
  assert.match(out, /struct\(a, b\)/)
  assert.match(out, /m\['k'\]\[0\]/)
})

test('keywords keep their space before a parenthesis; table names too', () => {
  const out = formatSql('insert into t (a, b) values (1, 2)')
  assert.match(out, /INTO\s+t \(a, b\)/)
  assert.match(out, /VALUES\s*\(1, 2\)/)
  assert.match(formatSql('select * from t where a in (1, 2)'), /IN \(1, 2\)/)
})

test('string literals, quoted identifiers and comments come back byte for byte', () => {
  const sql = `select 'it''s  Mixed Case', "Weird  Col" -- keep  THIS\nfrom t /* and  THIS */`
  const out = formatSql(sql)
  for (const piece of ["'it''s  Mixed Case'", '"Weird  Col"', '-- keep  THIS', '/* and  THIS */']) {
    assert.ok(out.includes(piece), `missing ${piece} in:\n${out}`)
  }
})

test('dollar-quoted blocks are left alone', () => {
  const sql = 'select $$ keep   this ; as is $$ as body'
  assert.ok(formatSql(sql).includes('$$ keep   this ; as is $$'))
})

test('several statements are formatted with a blank line between them', () => {
  assert.equal(formatSql('select 1; select 2'), 'SELECT\n  1;\n\nSELECT\n  2')
})

test('unparseable SQL throws a readable error', () => {
  assert.throws(() => formatSql("select 'unterminated"), /could not be parsed/)
})

test('sameMeaning allows whitespace and case changes only', () => {
  assert.ok(sameMeaning('select a from t', 'SELECT\n  a\nFROM\n  t'))
  assert.ok(!sameMeaning('select a from t', 'select b from t'))
  assert.ok(!sameMeaning("select 'a  b'", "select 'a b'"), 'whitespace inside a string matters')
  assert.ok(!sameMeaning("select 'abc'", "select 'ABC'"), 'case inside a string matters')
  assert.ok(!sameMeaning('select 1 -- note', 'select 1 -- NOTE'), 'comment text matters')
})

test('splitVerbatim separates code from quotes and comments', () => {
  const parts = splitVerbatim(`a 'b''c' "d" -- e\n/* f */ $$g$$ h`)
  assert.deepEqual(parts.filter(p => p.verbatim).map(p => p.text), ["'b''c'", '"d"', '-- e', '/* f */', '$$g$$'])
  assert.equal(parts.filter(p => !p.verbatim).map(p => p.text).join(''), 'a   \n  h')
})

test('Query Service comments: a comment holding "/*" ends at the first */ and survives formatting', () => {
  assert.equal(formatSql('select 1 as a /* x /* y */; select 2 as b'), 'SELECT\n  1 AS a /* x /* y */;\n\nSELECT\n  2 AS b')
  // two of them, next to a string that looks like the placeholder
  const sql = "select '/*aepqb_comment_0*/' as s /* a /* b */, 2 /* c /* d */ from t"
  assert.equal(formatSql(sql), "SELECT\n  '/*aepqb_comment_0*/' AS s /* a /* b */,\n  2 /* c /* d */\nFROM\n  t")
})

test('plain PostgreSQL comments nest', () => {
  assert.equal(formatSql('select 1 /* a /* b */ c */; select 2', { nestedComments: true }), 'SELECT\n  1 /* a /* b */ c */;\n\nSELECT\n  2')
  // read the PostgreSQL way, this comment never closes: left alone rather than changed
  assert.throws(() => formatSql('select 1 as a /* x /* y */; select 2 as b', { nestedComments: true }), /left as it is/)
  assert.deepEqual(splitVerbatim('a /* b /* c */ d */ e', { nestedComments: true }).filter(p => p.verbatim).map(p => p.text), ['/* b /* c */ d */'])
  assert.deepEqual(splitVerbatim('a /* b /* c */ d */ e').filter(p => p.verbatim).map(p => p.text), ['/* b /* c */'])
})
