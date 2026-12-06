// Error details from Query Service, which often leaves out the standard
// position and SQLSTATE fields and writes them in the message instead.
// The messages below are the shapes Query Service returned on the live site.
const test = require('node:test')
const assert = require('node:assert')
const { pgErrorInfo, errorHttpStatus } = require('../lib/pg')

const dbError = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra })

test('a syntax error "line L:C" (column from 1) becomes a position in the statement', () => {
  const stmt = 'selec 1'
  const info = pgErrorInfo(dbError('42601', "ErrorCode: 42601 queryId: q1 Syntax error encountered. Reason: [line 1:1: mismatched input 'selec' expecting {<EOF>, '(', 'ABORT'}"), stmt)
  assert.strictEqual(info.position, 1)
  assert.strictEqual(info.code, '42601')
  assert.strictEqual(info.httpStatus, 400)
})

test('"line L:C" on a later line counts the lines before it', () => {
  const stmt = 'select 1 as a,\n  from'
  const info = pgErrorInfo(dbError('42601', "ErrorCode: 42601 queryId: q2 Syntax error encountered. Reason: [line 2:3: no viable alternative at input 'select 1 as a,\\n  from']"), stmt)
  assert.strictEqual(info.position, 15 + 3) // "select 1 as a,\n" is 15 characters
  assert.strictEqual(stmt.slice(info.position - 1, info.position + 3), 'from')
})

test('an unknown column: the real SQLSTATE is read from the message, a problem with the SQL (400)', () => {
  const stmt = 'select nosuchcol from (select 1 as a) t'
  const err = dbError('58000', "ErrorCode: 08P01 queryId: q3 Unknown error encountered. Reason: [[UNRESOLVED_COLUMN.WITH_SUGGESTION] A column, variable, or function parameter with name `nosuchcol` cannot be resolved. Did you mean one of the following? [`a`]. SQLSTATE: 42703; line 1 pos 7]")
  const info = pgErrorInfo(err, stmt)
  assert.strictEqual(info.code, '42703')
  assert.strictEqual(info.httpStatus, 400)
})

test('an unknown table: the error class gives 42P01, a problem with the SQL (400)', () => {
  const stmt = 'select * from no_such_table'
  const err = dbError('58000', 'ErrorCode: 08P01 queryId: q4 Unknown error encountered. Reason: [[TABLE_OR_VIEW_NOT_FOUND] The table or view `no_such_table` cannot be found. Verify the spelling and correctness of the schema and catalog.\nIf you did not qualify the name with a schema, verify the current_schema() output, or qualify the name with the correct schema and catalog.\nTo tolerate the error on drop use DROP VIEW IF EXISTS or DROP TABLE IF EXISTS. SQLSTATE: 42P01; line 3 pos 2]')
  const info = pgErrorInfo(err, stmt)
  assert.strictEqual(info.code, '42P01')
  assert.strictEqual(info.httpStatus, 400)
})

test('"line L pos P" is not used: it counts within a query Query Service reformatted', () => {
  // live: a missing table is at "line 3 pos 2" whatever the layout, and an
  // unknown column in a 3-line statement at "line 7 pos 7"
  const stmt = 'select a,\n  b,\n  nope\nfrom t'
  const err = dbError('58000', 'ErrorCode: 08P01 Reason: [[UNRESOLVED_COLUMN.WITHOUT_SUGGESTION] `nope` cannot be resolved. SQLSTATE: 42703; line 3 pos 2]')
  const info = pgErrorInfo(err, stmt)
  assert.strictEqual(info.position, undefined)
  assert.strictEqual(info.code, '42703')
})

test('a location outside the statement is ignored', () => {
  const info = pgErrorInfo(dbError('42601', 'Reason: [line 3:1: mismatched input]'), 'select 1')
  assert.strictEqual(info.position, undefined)
  assert.strictEqual(pgErrorInfo(dbError('42601', 'Reason: [line 1:40: x]'), 'select 1').position, undefined)
})

test('a server-side failure without a stated code or location stays a 500', () => {
  const info = pgErrorInfo(dbError('58000', 'ErrorCode: 08P01 queryId: q5 Unknown error encountered. Reason: [internal failure]'), 'select 1')
  assert.strictEqual(info.code, '58000')
  assert.strictEqual(info.position, undefined)
  assert.strictEqual(info.httpStatus, 500)
})

test('the standard Postgres fields win over the message', () => {
  const info = pgErrorInfo(dbError('42601', 'syntax error at or near "selec" (line 1:5)', { position: '1' }), 'selec 1')
  assert.strictEqual(info.position, 1)
  assert.strictEqual(info.code, '42601')
})

test('a stated code is only read when the code field is a generic one', () => {
  assert.strictEqual(pgErrorInfo(dbError('57014', 'canceling statement; SQLSTATE: 42703'), 'select 1').code, '57014')
})

test('errors that are not from the database are left alone', () => {
  const err = new Error('connect ECONNREFUSED; SQLSTATE: 42703 line 1:1')
  assert.strictEqual(errorHttpStatus(err), 500)
  assert.strictEqual(pgErrorInfo(err, 'select 1').position, undefined)
  assert.strictEqual(pgErrorInfo(err, 'select 1').code, undefined)
})

test('the last "SQLSTATE: …" is the one used: an earlier one can be the user\'s SQL echoed back', () => {
  const stmt = "select 'SQLSTATE: 42000' as x from t"
  const err = dbError('58000', "ErrorCode: 08P01 Reason: [internal failure while running select 'SQLSTATE: 42000' as x from t. SQLSTATE: XX000]")
  const info = pgErrorInfo(err, stmt)
  assert.strictEqual(info.code, 'XX000')
  assert.strictEqual(info.httpStatus, 500)
})

test('only Query Service\'s "[line L:C: " form is read: a user\'s own text is not taken for a place', () => {
  const raised = dbError('P0001', 'check failed at line 2:5 of the input')
  assert.strictEqual(pgErrorInfo(raised, 'select 1;\nselect 2 as abcdef').position, undefined)
  const qs = dbError('42601', "ErrorCode: 42601 Reason: [line 2:1: mismatched input 'from']")
  assert.strictEqual(pgErrorInfo(qs, 'select 1 as a,\nfrom').position, 16)
})
