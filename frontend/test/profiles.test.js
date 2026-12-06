import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeProfileChanges } from '../src/profiles.js'

const p = (id, name, host = `${id}.example`) => ({ id, name, host, port: '', dbName: 'db', user: 'u' })
const names = (list) => list.map(x => x.name)

test('a profile added here keeps one another browser tab saved meanwhile', () => {
  const before = [p('1', 'one')]
  const after = [...before, p('2', 'two')]
  const saved = [p('1', 'one'), p('3', 'three from other tab')]
  assert.deepEqual(names(mergeProfileChanges(saved, before, after)), ['one', 'three from other tab', 'two'])
})

test('deleting here removes only that profile', () => {
  const before = [p('1', 'one'), p('2', 'two')]
  const after = [p('1', 'one')]
  const saved = [p('1', 'one'), p('2', 'two'), p('3', 'three')]
  assert.deepEqual(names(mergeProfileChanges(saved, before, after)), ['one', 'three'])
})

test('an edit or rename here replaces the saved profile; untouched ones keep the saved version', () => {
  const before = [p('1', 'one'), p('2', 'two')]
  const after = [{ ...p('1', 'renamed'), host: 'new.example' }, p('2', 'two')]
  const saved = [p('1', 'one'), { ...p('2', 'two'), host: 'edited-elsewhere.example' }]
  const out = mergeProfileChanges(saved, before, after)
  assert.equal(out.find(x => x.id === '1').name, 'renamed')
  assert.equal(out.find(x => x.id === '1').host, 'new.example')
  assert.equal(out.find(x => x.id === '2').host, 'edited-elsewhere.example')
})

test('a profile deleted in another browser tab stays deleted unless edited here', () => {
  const before = [p('1', 'one'), p('2', 'two')]
  const saved = [p('1', 'one')] // "two" deleted elsewhere
  assert.deepEqual(names(mergeProfileChanges(saved, before, [...before, p('4', 'four')])), ['four', 'one'])
  const edited = [p('1', 'one'), { ...p('2', 'two'), user: 'other' }]
  assert.deepEqual(names(mergeProfileChanges(saved, before, edited)), ['one', 'two'])
})

test('a name another browser tab took meanwhile gets a number added', () => {
  const before = [p('1', 'one')]
  const saved = [p('1', 'one'), p('3', 'Shared')] // "Shared" saved in another tab
  const out = mergeProfileChanges(saved, before, [...before, p('2', 'shared')])
  assert.deepEqual(names(out), ['one', 'Shared', 'shared (2)'])
  // renaming here to a name taken elsewhere, with (2) taken too
  const saved2 = [p('1', 'one'), p('3', 'x'), p('4', 'x (2)')]
  const renamed = mergeProfileChanges(saved2, before, [p('1', 'x')])
  assert.equal(renamed.find(q => q.id === '1').name, 'x (3)')
})

test('profiles not added or renamed here keep their names', () => {
  const before = [p('1', 'one'), p('2', 'two')]
  const saved = [p('1', 'one'), p('2', 'two')]
  const out = mergeProfileChanges(saved, before, [p('1', 'one'), { ...p('2', 'two'), host: 'new.example' }])
  assert.deepEqual(names(out), ['one', 'two'])
})
