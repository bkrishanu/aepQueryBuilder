import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// a minimal localStorage for node
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)) },
  removeItem: (k) => { store.delete(k) },
}
const { addHistory, loadHistory, removeHistory, clearHistory, HISTORY_LIMIT } = await import('../src/queryHistory.js')
const { STORAGE_KEYS } = await import('../src/storage.js')

beforeEach(() => store.clear())

const run = (query) => ({ query, duration: 5, rowCount: 1, status: 'success' })

test('history: newest first, a re-run moves to the top, the oldest fall off', () => {
  addHistory('t', run('select 1'))
  addHistory('t', run('select 2'))
  addHistory('t', run('select 1'))
  assert.deepEqual(loadHistory('t').map(e => e.query), ['select 1', 'select 2'])
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) addHistory('t', run(`select ${i + 10}`))
  assert.equal(loadHistory('t').length, HISTORY_LIMIT)
})

test('history: remove and clear', () => {
  const [a] = addHistory('t', run('select 1'))
  addHistory('t', run('select 2'))
  assert.deepEqual(removeHistory('t', a.id).map(e => e.query), ['select 2'])
  assert.deepEqual(clearHistory('t'), [])
  assert.equal(JSON.parse(store.get(STORAGE_KEYS.history)).t, undefined)
})

test('history: past 20 targets the least recently used goes; damaged entries do not stop saving', () => {
  const damaged = { broken: null, alsoBroken: 'text' }
  for (let i = 0; i < 19; i++) damaged[`t${i}`] = [{ id: `${i}`, query: 'select 1', executedAt: 1000 + i }]
  store.set(STORAGE_KEYS.history, JSON.stringify(damaged))
  addHistory('new', run('select 9'))
  const saved = JSON.parse(store.get(STORAGE_KEYS.history))
  assert.equal(Object.keys(saved).length, 20)
  assert.equal(saved.broken, undefined)
  assert.equal(saved.alsoBroken, undefined)
  assert.equal(saved.new[0].query, 'select 9')
})
