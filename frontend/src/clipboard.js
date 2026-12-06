// ─── clipboard ────────────────────────────────────────────────────────────────
// navigator.clipboard exists only on secure pages (https, localhost) and can be
// refused by permissions; then the text is copied through a hidden textarea.
/** Copies `text`; resolves true when it reached the clipboard. */
export async function copyText(text) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no async clipboard')
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const focused = document.activeElement
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch { /* not supported */ }
    ta.remove()
    focused?.focus?.() // e.g. back into the value viewer
    return ok
  }
}
