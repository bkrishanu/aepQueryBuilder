// ─── localStorage helpers ────────────────────────────────────────────────────
// Only non-sensitive preferences and editor state go here: theme, query tabs,
// query history (SQL text + stats, never results), Direct Connection
// profiles (never passwords) and sandbox names typed by hand. Every access is wrapped — storage can be full,
// disabled (private mode, blocked site data) or hold data from an older version.

export const STORAGE_KEYS = {
  theme:    'aepqe.theme',
  tabs:     'aepqe.tabs.v1',
  history:  'aepqe.history.v1',
  profiles: 'aepqe.profiles.v1',
  recentSandboxes: 'aepqe.recentSandboxes.v1', // { [IMS_ORG]: [sandbox name, …] } — names typed by hand
}

export function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}

/** Returns false when the value could not be stored (quota, storage disabled). */
export function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function loadString(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
}

export function saveString(key, value) {
  try { localStorage.setItem(key, value) } catch { /* storage unavailable */ }
}

// sessionStorage (this browser tab only): the same care — reading it at all
// throws when the browser blocks site data for this page.
export function loadSessionString(key) {
  try { return sessionStorage.getItem(key) } catch { return null }
}

export function saveSessionString(key, value) {
  try { sessionStorage.setItem(key, value) } catch { /* storage unavailable */ }
}

export function removeSessionItem(key) {
  try { sessionStorage.removeItem(key) } catch { /* storage unavailable */ }
}
