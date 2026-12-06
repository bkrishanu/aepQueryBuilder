import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cellText, jsonValue, prettyValue, sortRows, filterRows, distinctValues,
  NULL_KEY, tsvField, toCSV, toJSON, formulaSafe,
} from '../src/cellValues.js'

test('cellText: nulls are empty, objects are compact JSON', () => {
  assert.equal(cellText(null), '')
  assert.equal(cellText(undefined), '')
  assert.equal(cellText(0), '0')
  assert.equal(cellText(false), 'false')
  assert.equal(cellText({ a: [1, 2] }), '{"a":[1,2]}')
})

test('jsonValue recognises JSON objects held in text columns', () => {
  assert.deepEqual(jsonValue('{"a":1}'), { a: 1 })
  assert.deepEqual(jsonValue('  [1]'), [1])
  assert.equal(jsonValue('{not json'), undefined)
  assert.equal(jsonValue('42'), undefined)
  assert.equal(prettyValue('{"a":1}'), '{\n  "a": 1\n}')
})

test('sortRows: numeric strings by value, nulls last both ways, stable', () => {
  const rows = [['10'], [null], ['9'], ['-1'], ['9']]
  assert.deepEqual(sortRows(rows, 0, 'asc').map(r => r[0]), ['-1', '9', '9', '10', null])
  assert.deepEqual(sortRows(rows, 0, 'desc').map(r => r[0]), ['10', '9', '9', '-1', null])
  const tie = [['a', 1], ['a', 2], ['a', 3]]
  assert.deepEqual(sortRows(tie, 0, 'desc').map(r => r[1]), [1, 2, 3])
})

test('sortRows: text sorts naturally and case-insensitively', () => {
  assert.deepEqual(sortRows([['b'], ['item10'], ['A'], ['item2']], 0, 'asc').map(r => r[0]), ['A', 'b', 'item2', 'item10'])
})

test('filterRows: text contains (case-insensitive) and value checklists combine', () => {
  const rows = [['Alpha', 1], ['beta', 2], [null, 3], ['alphabet', 4]]
  assert.deepEqual(filterRows(rows, { 0: { text: 'ALPHA' } }).map(r => r[1]), [1, 4])
  assert.deepEqual(filterRows(rows, { 0: { values: new Set([NULL_KEY, 'beta']) } }).map(r => r[1]), [2, 3])
  assert.deepEqual(filterRows(rows, { 0: { text: 'alpha', values: new Set(['alphabet']) } }).map(r => r[1]), [4])
  assert.equal(filterRows(rows, { 0: { text: '  ' } }), rows, 'blank filters are ignored')
})

test('distinctValues: counts, most frequent first, null when over the limit', () => {
  const rows = [['a'], ['b'], ['a'], [null]]
  const d = distinctValues(rows, 0, 10)
  assert.deepEqual(d[0], { key: 'a', count: 2 })
  assert.deepEqual(Object.fromEntries(d.map(x => [x.key, x.count])), { a: 2, b: 1, [NULL_KEY]: 1 })
  assert.equal(distinctValues(rows, 0, 2), null)
})

test('tsvField quotes values that would break a spreadsheet paste', () => {
  assert.equal(tsvField('plain'), 'plain')
  assert.equal(tsvField('a\tb'), '"a\tb"')
  assert.equal(tsvField('say "hi"'), '"say ""hi"""')
  assert.equal(tsvField(null), '')
})

test('tsvField: copied text that a spreadsheet would run as a formula is neutralized', () => {
  assert.equal(tsvField('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`)
  assert.equal(tsvField('@SUM(A1)'), "'@SUM(A1)")
  assert.equal(tsvField('+1 day'), "'+1 day")
  assert.equal(tsvField('\t=1+1'), `"'\t=1+1"`)
  // numbers stay numbers, whether sent as numbers or as text (bigint, numeric)
  assert.equal(tsvField(-5), '-5')
  assert.equal(tsvField('-12.5'), '-12.5')
  assert.equal(tsvField('a=b'), 'a=b')
})

test('toCSV: BOM, header row, RFC 4180 quoting, CRLF', () => {
  const csv = toCSV(['id', 'note'], [[1, 'a,b'], [2, ' lead'], [3, null], [4, { k: 'v' }]])
  assert.equal(csv, '﻿id,note\r\n1,"a,b"\r\n2," lead"\r\n3,\r\n4,"{""k"":""v""}"\r\n')
})

test('toJSON keys rows by label and keeps nested values structured', () => {
  assert.deepEqual(JSON.parse(toJSON(['a', 'b'], [[1, { x: [1] }], [null, undefined]])), [{ a: 1, b: { x: [1] } }, { a: null, b: null }])
})

test('CSV export neutralizes text a spreadsheet would run as a formula', () => {
  for (const f of ['=1+1', '=HYPERLINK("http://x","y")', '+cmd', '-2+3', '@SUM(A1)', '\t=1', '\r=1', '-', '+']) {
    assert.equal(formulaSafe(f), `'${f}`, JSON.stringify(f))
  }
  for (const n of ['-5', '+1.5', '-0.25e3', '12', '-.5', 'plain', '', 'a=b']) {
    assert.equal(formulaSafe(n), n, n)
  }
  // header labels too (an alias can start with =); numbers stay numbers
  const csv = toCSV(['=label', 'n'], [['=1+1', -5], ['@x,y', '-12.5'], [null, '-1 day']])
  assert.equal(csv, "﻿'=label,n\r\n'=1+1,-5\r\n\"'@x,y\",-12.5\r\n,'-1 day\r\n")
})

test('sortRows: bigints past 2^53 and long decimals sort by their exact digits', () => {
  // these pairs are the same double in JavaScript
  const big = [['9007199254740993'], ['9007199254740992'], ['-9007199254740993'], ['-9007199254740992'], ['9223372036854775807'], ['9223372036854775806']]
  assert.deepEqual(sortRows(big, 0, 'asc').map(r => r[0]),
    ['-9007199254740993', '-9007199254740992', '9007199254740992', '9007199254740993', '9223372036854775806', '9223372036854775807'])
  assert.deepEqual(sortRows(big, 0, 'desc').map(r => r[0]).slice(0, 2), ['9223372036854775807', '9223372036854775806'])
  const dec = [['0.12345678901234567891'], ['0.12345678901234567890'], ['0.123456789012345678905'], ['00.1234567890123456789']]
  assert.deepEqual(sortRows(dec, 0, 'asc').map(r => r[0]),
    ['0.12345678901234567890', '00.1234567890123456789', '0.123456789012345678905', '0.12345678901234567891'])
})
