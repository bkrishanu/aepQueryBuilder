// Sandbox names typed by hand — used when the credential may not list the
// org's sandboxes (Load Sandboxes refused with SANDBOX_PERMISSION) but can use
// Query Service in a sandbox whose name the user knows.
import { loadJSON, saveJSON, STORAGE_KEYS } from './storage.js'

/** Adobe's sandbox names: lowercase letters, digits and hyphens (the backend checks the same). */
export const SANDBOX_NAME_RE = /^[a-z0-9][a-z0-9-]{0,254}$/
export const isSandboxName = (v) => typeof v === 'string' && SANDBOX_NAME_RE.test(v)

/** What the field keeps of a keystroke: upper case becomes lower case, surrounding spaces go. */
export const normalizeSandboxInput = (v) => String(v ?? '').trim().toLowerCase()

const MAX_NAMES = 5   // per organization
const MAX_ORGS  = 20  // the least recently used organization is dropped past this

/** Recently connected typed sandbox names for `org`, most recent first. */
export function loadRecentSandboxes(org) {
  const all = loadJSON(STORAGE_KEYS.recentSandboxes, {})
  const list = all && typeof all === 'object' && !Array.isArray(all) ? all[org] : null
  return Array.isArray(list) ? list.filter(isSandboxName).slice(0, MAX_NAMES) : []
}

/** Puts `name` first in `org`'s list (names only — nothing secret is stored). */
export function rememberSandbox(org, name) {
  if (!org || !isSandboxName(name)) return
  let all = loadJSON(STORAGE_KEYS.recentSandboxes, {})
  if (!all || typeof all !== 'object' || Array.isArray(all)) all = {}
  const list = [name, ...loadRecentSandboxes(org).filter(n => n !== name)].slice(0, MAX_NAMES)
  // re-inserting the org makes it the most recent key; drop the oldest past MAX_ORGS
  const rest = Object.entries(all).filter(([o]) => o !== org)
  saveJSON(STORAGE_KEYS.recentSandboxes, Object.fromEntries([...rest.slice(Math.max(0, rest.length - MAX_ORGS + 1)), [org, list]]))
}
