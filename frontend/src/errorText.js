// ─── long error messages ──────────────────────────────────────────────────────
// Query Service can echo a whole statement back in an error message, which
// would fill the result panel or the editor; such messages are cut short.
export const MESSAGE_CHARS = 600
export const MESSAGE_LINES = 10

/** `text` cut to MESSAGE_LINES lines and MESSAGE_CHARS characters, ending in "…"; null when it fits. */
export function clipMessage(text) {
  if (typeof text !== 'string') return null
  const lines = text.split('\n')
  if (text.length <= MESSAGE_CHARS && lines.length <= MESSAGE_LINES) return null
  return `${lines.slice(0, MESSAGE_LINES).join('\n').slice(0, MESSAGE_CHARS).trimEnd()}…`
}
