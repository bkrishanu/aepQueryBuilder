import { SquareTerminal, Plus, X } from 'lucide-react'
import { C } from './tokens.js'
import { MAX_PANES, MAX_TAB_NAME } from './useQueryTabs.js'

/** The tab strip: one tab per query pane, rename in place, close, and + to add. Takes useQueryTabs()' result. */
export default function QueryTabs({ tabs }) {
  const {
    panes, activePane, setActivePane, tabBarRef, renaming, renameCancelled,
    handleAddPane, handleClosePane, startRename, commitRename, onTabKeyDown,
  } = tabs
  return (

    <div ref={tabBarRef} role="tablist" aria-label="Query tabs" className="flex items-center gap-1 min-w-0 overflow-x-auto">
      {panes.map((pane, idx) => (
        <div
          key={pane.id}
          role="tab"
          aria-selected={activePane === idx}
          tabIndex={activePane === idx ? 0 : -1}
          onClick={() => setActivePane(idx)}
          onDoubleClick={() => startRename(pane.id)}
          onKeyDown={e => onTabKeyDown(e, idx)}
          title={renaming === pane.id ? undefined : `${pane.label} — double-click or F2 to rename`}
          className={`group flex items-center gap-2 pl-3 ${panes.length > 1 ? 'pr-2' : 'pr-3'} py-1.5 text-sm font-medium rounded-lg border cursor-pointer transition-all select-none whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
            activePane === idx
              ? `bg-surface border-slate-200 ${C.tabActiveText} shadow-sm`
              : `bg-transparent border-transparent ${C.tabInactiveText} hover:text-slate-900 hover:bg-surface/70`
          }`}
        >
          <SquareTerminal size={15} strokeWidth={2} className={`shrink-0 hidden sm:block ${activePane === idx ? 'text-blue-600' : 'text-slate-400'}`} />
          {renaming === pane.id ? (
            <input
              autoFocus
              defaultValue={pane.label}
              maxLength={MAX_TAB_NAME}
              aria-label="Tab name"
              onFocus={e => e.target.select()}
              onClick={e => e.stopPropagation()}
              onDoubleClick={e => e.stopPropagation()}
              onBlur={e => commitRename(pane.id, e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') e.currentTarget.blur()
                else if (e.key === 'Escape') { renameCancelled.current = true; e.currentTarget.blur() }
              }}
              className="w-32 rounded border border-blue-400 bg-surface px-1.5 py-0 text-sm font-medium text-slate-900 outline-none ring-2 ring-blue-500/20"
            />
          ) : (
            <span className="max-w-[12rem] truncate">{pane.label}</span>
          )}
          {/* close button — only show if more than 1 pane */}
          {panes.length > 1 && (
            <button
              onClick={e => { e.stopPropagation(); handleClosePane(idx) }}
              className={`w-5 h-5 flex items-center justify-center rounded text-slate-400 hover:text-slate-900 hover:bg-slate-200 transition-all ${
                activePane === idx ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
              title="Close tab"
            >
              <X size={13} strokeWidth={2.5} />
            </button>
          )}
        </div>
      ))}

      {/* + button (hidden when at max) */}
      {panes.length < MAX_PANES && (
        <button
          onClick={handleAddPane}
          className="flex items-center justify-center w-8 h-8 shrink-0 rounded-lg border border-dashed border-slate-300 text-slate-400 hover:text-blue-600 hover:border-blue-400 hover:bg-blue-50 transition-all"
          title="Add query tab"
        >
          <Plus size={16} strokeWidth={2.25} />
        </button>
      )}
    </div>

  )
}
