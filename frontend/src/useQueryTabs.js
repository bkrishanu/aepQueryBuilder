import { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react'
import { STORAGE_KEYS, loadJSON, saveJSON } from './storage.js'

// ─── query tabs ──────────────────────────────────────────────────────────────
// Tabs (name, SQL, order) and the active tab are saved to localStorage and
// restored on reload. Only editor state comes back — nothing is re-run.
export const MAX_PANES = 10
export const MAX_TAB_NAME = 40

/** Saved tabs → { panes: [{ id, label, custom }], sql: { [id]: text }, active }, or null. */
function loadSavedTabs() {
  const saved = loadJSON(STORAGE_KEYS.tabs, null)
  if (!saved || !Array.isArray(saved.tabs)) return null
  const seen = new Set()
  const tabs = saved.tabs
    .filter(t => t && Number.isFinite(t.id) && typeof t.name === 'string' && !seen.has(t.id) && seen.add(t.id))
    .slice(0, MAX_PANES)
  if (!tabs.length) return null
  return {
    panes: tabs.map((t, i) => {
      const name = t.name.trim().slice(0, MAX_TAB_NAME)
      return { id: t.id, label: name || `Query ${i + 1}`, custom: !!t.custom && !!name }
    }),
    sql: Object.fromEntries(tabs.map(t => [t.id, typeof t.sql === 'string' ? t.sql : ''])),
    active: Math.min(Math.max(0, Number(saved.active) || 0), tabs.length - 1),
  }
}

/**
 * Query tabs: the list and the active tab (restored from localStorage and saved
 * back), per-tab editor handles, SQL and running state, add / close / rename,
 * keyboard navigation, and keeping the active tab scrolled into view.
 * `onWarn(message)`: told when the saved copy can't hold every tab (see persistTabs).
 */
export function useQueryTabs({ onWarn } = {}) {

  // ── multi-pane state (restored from localStorage) ────────────────────────
  const [savedTabs]                       = useState(loadSavedTabs)
  const [panes, setPanes]                 = useState(() => savedTabs?.panes ?? [{ id: Date.now() + 1, label: 'Query 1', custom: false }])
  const [activePane, setActivePane]       = useState(savedTabs?.active ?? 0) // index into panes[]
  const paneRefs                          = useRef({})  // keyed by pane.id
  const paneSql                           = useRef(savedTabs?.sql ?? {}) // pane.id → editor text, for persistence
  const [runningPanes, setRunningPanes]   = useState({}) // pane.id → 'running' | 'cancelling' while its query runs
  const tabBarRef                         = useRef(null)
  const [renaming, setRenaming]           = useState(null) // id of the tab whose name is being edited
  const renameCancelled                   = useRef(false)

  // Keep the active tab visible when the strip scrolls (narrow screens, many tabs).
  // Adjusts only the strip's scrollLeft, never the page scroll.
  useEffect(() => {
    const bar = tabBarRef.current
    const tab = bar?.querySelector('[aria-selected="true"]')
    if (!tab) return
    const left = tab.offsetLeft - bar.offsetLeft
    if (left < bar.scrollLeft) bar.scrollLeft = left - 4
    else if (left + tab.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = left + tab.offsetWidth - bar.clientWidth + 4
  }, [activePane, panes.length])

  const activePaneId  = panes[activePane]?.id
  const activeRunning    = !!runningPanes[activePaneId]
  const activeCancelling = runningPanes[activePaneId] === 'cancelling'

  // ── tab persistence ──────────────────────────────────────────────────────
  // Saved on every tab change, shortly after typing stops, and when the page
  // is hidden or closed. Only names, SQL, order and the active tab are kept.
  // Several browser tabs of the app share one saved copy, so each one saves
  // only what changed in it, applied to the copy as it is now:
  //   - a browser tab writes only when something changed in it since it last
  //     saved — an idle one (closed last, say) never overwrites the others' work;
  //   - query tabs added in another browser tab are kept, and ones closed there
  //     stay closed; tabs added here are appended, tabs closed here removed;
  //   - SQL and names come from the saved copy unless edited or renamed here.
  //   - at most MAX_PANES are saved: past that, tabs only another browser tab
  //     shows are left out first, never the ones open here (onWarn says so).
  const tabsRef = useRef({ panes, activePane })
  useLayoutEffect(() => { tabsRef.current = { panes, activePane } })
  const persistTimer = useRef(0)
  const dirty = useRef(false)          // changes not saved yet
  // pane ids this browser tab changed: SQL edited, renamed, added, closed
  const edited = useRef(new Set())
  const renamed = useRef(new Set())
  const created = useRef(new Set(savedTabs ? [] : panes.map(p => p.id)))
  const closed = useRef(new Set())
  // tabs of another browser tab last left out of the saved copy (warned once per change)
  const droppedNote = useRef('')
  const onWarnRef = useRef(onWarn)
  useLayoutEffect(() => { onWarnRef.current = onWarn })
  const persistTabs = useCallback(() => {
    clearTimeout(persistTimer.current)
    if (!dirty.current) return
    dirty.current = false
    const { panes: ps, activePane: active } = tabsRef.current
    const stored = loadSavedTabs()
    const mine = new Map(ps.map(p => [p.id, p]))
    const changedHere = (id) => created.current.has(id) || edited.current.has(id) || renamed.current.has(id)
    let list = ps
    if (stored) {
      list = stored.panes
        .filter(p => !closed.current.has(p.id))
        .map(p => (renamed.current.has(p.id) && mine.has(p.id) ? mine.get(p.id) : p))
      // tabs added here, or changed here after another browser tab closed them
      for (const p of ps) if (changedHere(p.id) && !list.some(q => q.id === p.id)) list.push(p)
      // Over the limit: the tabs this page shows are kept (they are what you see
      // here); tabs saved only by another browser tab give way, newest first.
      // That tab still shows them and saves them again when it next changes.
      if (list.length > MAX_PANES) {
        const room = MAX_PANES - list.filter(p => mine.has(p.id)).length
        const others = list.filter(p => !mine.has(p.id))
        const dropped = new Set(others.slice(Math.max(0, room)).map(p => p.id))
        list = list.filter(p => !dropped.has(p.id))
        const note = [...dropped].sort().join(',')
        if (note !== droppedNote.current) {
          droppedNote.current = note
          onWarnRef.current?.(`Only ${MAX_PANES} query tabs are saved: ${dropped.size === 1 ? '1 tab open in another browser tab was' : `${dropped.size} tabs open in another browser tab were`} left out of the saved copy, so a reload won't bring ${dropped.size === 1 ? 'it' : 'them'} back. Close tabs you no longer need to keep the rest.`)
        }
      } else {
        droppedNote.current = ''
      }
      list = list.map((p, i) => (p.custom ? p : { ...p, label: `Query ${i + 1}` }))
    }
    const storedSql = stored?.sql ?? {}
    const sqlOf = (id) => (edited.current.has(id) || !(id in storedSql) ? paneSql.current[id] ?? '' : storedSql[id])
    const activeId = ps[active]?.id
    saveJSON(STORAGE_KEYS.tabs, {
      tabs: list.map(p => ({ id: p.id, name: p.label, custom: !!p.custom, sql: sqlOf(p.id) })),
      active: Math.max(0, list.findIndex(p => p.id === activeId)),
    })
  }, [])
  // the tab list or active tab changed here (not just loaded)
  const lastTabs = useRef({ panes, activePane })
  useEffect(() => {
    if (lastTabs.current.panes === panes && lastTabs.current.activePane === activePane) return
    lastTabs.current = { panes, activePane }
    dirty.current = true
    persistTabs()
  }, [panes, activePane, persistTabs])
  useEffect(() => {
    window.addEventListener('pagehide', persistTabs)
    return () => window.removeEventListener('pagehide', persistTabs)
  }, [persistTabs])

  const handlePaneQueryChange = (id, text) => {
    paneSql.current[id] = text
    edited.current.add(id)
    dirty.current = true
    clearTimeout(persistTimer.current)
    persistTimer.current = setTimeout(persistTabs, 400)
  }

  // ── pane management ──────────────────────────────────────────────────────
  const handleAddPane = () => {
    if (panes.length >= MAX_PANES) return
    const newPane = { id: Date.now(), label: `Query ${panes.length + 1}`, custom: false }
    created.current.add(newPane.id)
    const newPanes = [...panes, newPane]
    setPanes(newPanes)
    setActivePane(newPanes.length - 1)
  }

  const handleClosePane = (idx) => {
    if (panes.length === 1) return // always keep at least one
    const pane = panes[idx]
    closed.current.add(pane.id)
    delete paneRefs.current[pane.id]
    delete paneSql.current[pane.id]
    setRunningPanes(prev => { const next = { ...prev }; delete next[pane.id]; return next })
    const newPanes = panes.filter((_, i) => i !== idx)
    // relabel default names to keep them tidy; renamed tabs keep their names
    const relabeled = newPanes.map((p, i) => (p.custom ? p : { ...p, label: `Query ${i + 1}` }))
    setPanes(relabeled)
    // the tab you are in stays selected; closing it selects its neighbour
    setActivePane(idx < activePane ? activePane - 1 : idx === activePane ? Math.min(idx, relabeled.length - 1) : activePane)
  }

  // Rename: double-click a tab (or F2). An empty name restores the default.
  const startRename = (id) => {
    renameCancelled.current = false
    setRenaming(id)
  }

  const commitRename = (id, value) => {
    setRenaming(null)
    if (renameCancelled.current) return
    const name = value.trim().slice(0, MAX_TAB_NAME)
    renamed.current.add(id)
    setPanes(ps => ps.map((p, i) => {
      if (p.id !== id) return p
      return name ? { ...p, label: name, custom: true } : { ...p, label: `Query ${i + 1}`, custom: false }
    }))
  }

  const onTabKeyDown = (e, idx) => {
    if (e.target !== e.currentTarget) return // keys typed in the rename field
    if (e.key === 'F2') { e.preventDefault(); startRename(panes[idx].id) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActivePane(idx) }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + panes.length) % panes.length
      setActivePane(next)
      e.currentTarget.parentElement?.querySelectorAll('[role="tab"]')[next]?.focus()
    }
  }

  return {
    panes, activePane, setActivePane, paneRefs, savedTabs, runningPanes, setRunningPanes,
    tabBarRef, renaming, renameCancelled, activePaneId, activeRunning, activeCancelling,
    handlePaneQueryChange, handleAddPane, handleClosePane, startRename, commitRename, onTabKeyDown,
  }
}
