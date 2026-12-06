import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)) },
  removeItem: (k) => { store.delete(k) },
}
const { isSandboxName, normalizeSandboxInput, loadRecentSandboxes, rememberSandbox } = await import('../src/sandboxNames.js')
const { STORAGE_KEYS } = await import('../src/storage.js')

beforeEach(() => store.clear())

test('sandbox names: lowercase letters, digits and hyphens, starting with a letter or digit', () => {
  for (const ok of ['prod', 'dev', 'dev-2', '2024-test', 'a', 'a'.repeat(255)]) assert.ok(isSandboxName(ok), ok)
  for (const bad of ['', 'Dev', 'dev_1', '-dev', 'dev 1', 'dev/x', 'dév', 'a'.repeat(256), null, ['dev']]) assert.ok(!isSandboxName(bad), String(bad))
})

test('what is typed is lower-cased and trimmed', () => {
  assert.equal(normalizeSandboxInput('  Dev-2 '), 'dev-2')
  assert.equal(normalizeSandboxInput(undefined), '')
})

test('recent names: per organization, most recent first, at most 5, no duplicates', () => {
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) rememberSandbox('ORG1', n)
  rememberSandbox('ORG1', 'c')
  assert.deepEqual(loadRecentSandboxes('ORG1'), ['c', 'f', 'e', 'd', 'b'])
  rememberSandbox('ORG2', 'dev')
  assert.deepEqual(loadRecentSandboxes('ORG2'), ['dev'])
  assert.deepEqual(loadRecentSandboxes('ORG3'), [])
})

test('only valid names are stored; damaged storage reads as empty', () => {
  rememberSandbox('ORG1', 'Not Valid')
  rememberSandbox('', 'dev')
  assert.equal(store.size, 0)
  store.set(STORAGE_KEYS.recentSandboxes, '{broken')
  assert.deepEqual(loadRecentSandboxes('ORG1'), [])
  store.set(STORAGE_KEYS.recentSandboxes, JSON.stringify({ ORG1: ['dev', 'Bad Name', 42] }))
  assert.deepEqual(loadRecentSandboxes('ORG1'), ['dev'])
  rememberSandbox('ORG1', 'prod')
  assert.deepEqual(loadRecentSandboxes('ORG1'), ['prod', 'dev'])
})

test('at most 20 organizations are kept: the least recently used goes', () => {
  for (let i = 1; i <= 21; i++) rememberSandbox(`ORG${i}`, 'dev')
  assert.deepEqual(loadRecentSandboxes('ORG1'), [])
  assert.deepEqual(loadRecentSandboxes('ORG2'), ['dev'])
  assert.deepEqual(loadRecentSandboxes('ORG21'), ['dev'])
  assert.equal(Object.keys(JSON.parse(store.get(STORAGE_KEYS.recentSandboxes))).length, 20)
})
