import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitStatements, resolveStatements, isQsCancellable, isQueryServiceTarget, isFormatShortcut } from '../src/sqlStatements.js'

const texts = (sql) => splitStatements(sql).map(s => s.text)

test('splits on semicolons; a final statement needs none', () => {
  assert.deepEqual(texts('select 1; select 2;\nselect 3'), ['select 1;', 'select 2;', 'select 3'])
})

test('semicolons in strings, identifiers, dollar blocks and comments do not split', () => {
  assert.deepEqual(texts("select 'a;b'; select \"c;d\""), ["select 'a;b';", 'select "c;d"'])
  assert.deepEqual(texts('select $$ a; b $$; select $tag$ ; $tag$'), ['select $$ a; b $$;', 'select $tag$ ; $tag$'])
  assert.deepEqual(texts('select 1 -- a; b\n; select 2 /* ; */'), ['select 1 -- a; b\n;', 'select 2 /* ; */'])
})

test("doubled quotes and E'' backslash escapes stay inside the literal", () => {
  assert.deepEqual(texts("select 'it''s;'; select 2"), ["select 'it''s;';", 'select 2'])
  assert.deepEqual(texts("select E'a\\';b'; select 2"), ["select E'a\\';b';", 'select 2'])
})

test('by default a block comment ends at the first */, as on Query Service', () => {
  // checked against the live service: "/* a /* b */" is a whole comment there
  assert.deepEqual(texts('select 1 /* a /* b */; select 2'), ['select 1 /* a /* b */;', 'select 2'])
  assert.deepEqual(texts('select /**/ 1; select 2'), ['select /**/ 1;', 'select 2'])
})

test('for plain PostgreSQL, block comments nest', () => {
  const pg = (sql) => splitStatements(sql, 0, { nestedComments: true }).map(s => s.text)
  assert.deepEqual(pg('select 1 /* a /* b; */ c; */; select 2'), ['select 1 /* a /* b; */ c; */;', 'select 2'])
  assert.deepEqual(pg('select /**/ 1; select 2'), ['select /**/ 1;', 'select 2'])
  // an unclosed comment runs to the end
  assert.deepEqual(pg('select 1; /* a /* b */ ; select 2'), ['select 1;'])
  // resolveStatements passes the option on
  assert.equal(resolveStatements('select 1 /* a /* b; */ c */', 0, 0, { nestedComments: true }).statements.length, 1)
})

test('segments holding only whitespace or comments are dropped', () => {
  assert.deepEqual(texts(' ; -- note\n; /* x */ ;select 1'), ['select 1'])
})

test('offsets point back into the document', () => {
  const doc = '  select 1;\n\n  select 2'
  for (const s of splitStatements(doc)) assert.equal(doc.slice(s.from, s.to), s.text)
})

test('a selection runs every statement in it', () => {
  const doc = 'select 1; select 2; select 3'
  const r = resolveStatements(doc, 0, doc.indexOf('select 3'))
  assert.equal(r.mode, 'selection')
  assert.deepEqual(r.statements.map(s => s.text), ['select 1;', 'select 2;'])
})

test('without a selection: the only statement, or the one under the cursor', () => {
  assert.equal(resolveStatements('select 1', 3, 3).mode, 'single')
  const doc = 'select 1;\nselect 2;\nselect 3'
  const at = (pos) => resolveStatements(doc, pos, pos).statements[0].text
  assert.equal(at(doc.indexOf('2')), 'select 2;')
  assert.equal(at(doc.indexOf('select 1;') + 'select 1;'.length), 'select 1;', 'right after the semicolon')
})

test('Query Service can cancel only INSERT INTO and CREATE TABLE AS', () => {
  assert.ok(isQsCancellable('insert into t select 1'))
  assert.ok(isQsCancellable('-- note\n/* x */ CREATE TABLE t AS select 1'))
  assert.ok(!isQsCancellable('select * from t'))
  assert.ok(!isQsCancellable('create table t (a int)'))
  // leading comments are read as Query Service reads them: the first */ ends one
  assert.ok(isQsCancellable('/* a /* b */ insert into t select 1'))
  assert.ok(!isQsCancellable('/* unclosed insert into t'))
})

test('Query Service targets: AEP mode, or a Direct host on adobe.io', () => {
  assert.ok(isQueryServiceTarget('/query', {}))
  assert.ok(isQueryServiceTarget('/query/direct', { host: 'acme.platform-query.adobe.io ' }))
  assert.ok(!isQueryServiceTarget('/query/direct', { host: 'db.example.com' }))
})

test('the Format shortcut: Ctrl+Shift+F (with Shift the key reads "F"), not Ctrl+F or with Alt', () => {
  assert.ok(isFormatShortcut({ key: 'F', ctrlKey: true, shiftKey: true }))
  assert.ok(isFormatShortcut({ key: 'f', ctrlKey: true, shiftKey: true }))
  assert.ok(!isFormatShortcut({ key: 'f', ctrlKey: true }))
  assert.ok(!isFormatShortcut({ key: 'F', ctrlKey: true, shiftKey: true, altKey: true }))
  assert.ok(!isFormatShortcut({ key: 'F', shiftKey: true }))
})
