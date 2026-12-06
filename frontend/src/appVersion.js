// ─── a newer build was deployed while this page was open ─────────────────────
// Parts of the app (the Dataset Explorer, the SQL formatter) load their code on
// first use. Each deploy replaces those files, so a page opened before a deploy
// can no longer fetch them. These helpers tell that apart from a network error.

/** The entry script this page was loaded with (e.g. /assets/index-AbC123.js), or null. */
const ownEntry = () => document.querySelector('script[type="module"][src]')?.getAttribute('src') || null

/**
 * Resolves true when the site now serves a different build from the one this
 * page runs; false when it is the same, or when that can't be told (offline).
 */
export async function newerVersionDeployed() {
  const entry = ownEntry()
  if (!entry) return false
  try {
    const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return false
    return !(await res.text()).includes(entry)
  } catch {
    return false
  }
}

export const NEW_VERSION_MESSAGE = 'A newer version of the app was deployed while this page was open. Reload the page to use it — your query tabs are saved in this browser.'
