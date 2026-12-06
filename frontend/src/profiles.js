import { STORAGE_KEYS, loadJSON, saveJSON } from './storage.js'

// ─── saved Direct Connection profiles ─────────────────────────────────────────
// { id, name, host, port, dbName, user } kept in localStorage. Passwords,
// session tokens and other secrets are never part of a profile.
export const PROFILE_FIELDS = ['host', 'port', 'dbName', 'user']

export function loadProfiles() {
  const list = loadJSON(STORAGE_KEYS.profiles, [])
  if (!Array.isArray(list)) return []
  // keep only the known, non-secret fields — whatever an older version stored
  return list
    .filter(p => p && typeof p.id === 'string' && typeof p.name === 'string')
    .map(p => ({ id: p.id, name: p.name, ...Object.fromEntries(PROFILE_FIELDS.map(f => [f, typeof p[f] === 'string' ? p[f] : ''])) }))
}

export const saveProfiles = (list) => saveJSON(STORAGE_KEYS.profiles, list)

const sameProfile = (a, b) => a.name === b.name && PROFILE_FIELDS.every(f => a[f] === b[f])

/**
 * Applies the change between `before` and `after` (one page's list, before and
 * after an edit) to `saved` (the list in storage now, which another browser tab
 * may have changed): profiles added, edited or deleted on this page are added,
 * replaced or removed; everything else in `saved` stays. Sorted by name.
 */
export function mergeProfileChanges(saved, before, after) {
  const was = new Map(before.map(p => [p.id, p]))
  const now = new Map(after.map(p => [p.id, p]))
  const out = saved.filter(p => !(was.has(p.id) && !now.has(p.id))) // deleted here
    .map(p => (now.has(p.id) && was.has(p.id) && !sameProfile(was.get(p.id), now.get(p.id)) ? now.get(p.id) : p)) // edited here
  for (const p of after) if (!out.some(q => q.id === p.id) && (!was.has(p.id) || !sameProfile(was.get(p.id), p))) out.push(p) // added here
  return out.sort((a, b) => a.name.localeCompare(b.name))
}
