import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clipMessage, MESSAGE_CHARS, MESSAGE_LINES } from '../src/errorText.js'

test('clipMessage: a message that fits is left as it is (null)', () => {
  assert.equal(clipMessage('syntax error at or near "selec"'), null)
  assert.equal(clipMessage('x'.repeat(MESSAGE_CHARS)), null)
  assert.equal(clipMessage(Array(MESSAGE_LINES).fill('line').join('\n')), null)
  assert.equal(clipMessage(undefined), null)
})

test('clipMessage: a long message is cut to MESSAGE_CHARS and ends in …', () => {
  const echoed = `Reason: [${'ROW (1, 2), '.repeat(300)}]`
  const clipped = clipMessage(echoed)
  assert.ok(clipped.length <= MESSAGE_CHARS + 1)
  assert.ok(clipped.endsWith('…'))
  assert.ok(echoed.startsWith(clipped.slice(0, -1)))
})

test('clipMessage: a message with many lines keeps the first MESSAGE_LINES', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
  const clipped = clipMessage(lines.join('\n'))
  assert.equal(clipped, `${lines.slice(0, MESSAGE_LINES).join('\n')}…`)
})
