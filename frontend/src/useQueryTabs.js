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
 */
export function useQueryTabs() {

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
  const tabsRef = useRef({ panes, activePane })
  useLayoutEffect(() => { tabsRef.current = { panes, activePane } })
  const persistTimer = useRef(0)
  const persistTabs = useCallback(() => {
    clearTimeout(persistTimer.current)
    const { panes: ps, activePane: active } = tabsRef.current
    saveJSON(STORAGE_KEYS.tabs, {
      tabs: ps.map(p => ({ id: p.id, name: p.label, custom: !!p.custom, sql: paneSql.current[p.id] ?? '' })),
      active,
    })
  }, [])
  useEffect(() => { persistTabs() }, [panes, activePane, persistTabs])
  useEffect(() => {
    window.addEventListener('pagehide', persistTabs)
    return () => window.removeEventListener('pagehide', persistTabs)
  }, [persistTabs])

  const handlePaneQueryChange = (id, text) => {
    paneSql.current[id] = text
    clearTimeout(persistTimer.current)
    persistTimer.current = setTimeout(persistTabs, 400)
  }

  // ── pane management ──────────────────────────────────────────────────────
  const handleAddPane = () => {
    if (panes.length >= MAX_PANES) return
    const newPane = { id: Date.now(), label: `Query ${panes.length + 1}`, custom: false }
    const newPanes = [...panes, newPane]
    setPanes(newPanes)
    setActivePane(newPanes.length - 1)
  }

  const handleClosePane = (idx) => {
    if (panes.length === 1) return // always keep at least one
    const pane = panes[idx]
    delete paneRefs.current[pane.id]
    delete paneSql.current[pane.id]
    setRunningPanes(prev => { const next = { ...prev }; delete next[pane.id]; return next })
    const newPanes = panes.filter((_, i) => i !== idx)
    // relabel default names to keep them tidy; renamed tabs keep their names
    const relabeled = newPanes.map((p, i) => (p.custom ? p : { ...p, label: `Query ${i + 1}` }))
    setPanes(relabeled)
    setActivePane(Math.min(idx, relabeled.length - 1))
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
