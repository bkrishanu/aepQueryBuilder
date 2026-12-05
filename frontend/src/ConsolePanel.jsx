import { useRef, useEffect } from 'react'
import { Eraser } from 'lucide-react'
import { C } from './tokens.js'

/** The console log at the bottom of the page: timestamped entries and a Clear button. */
export default function ConsolePanel({ logs, onClear }) {
  const consoleRef = useRef(null)

  // Auto-scroll the console box to its newest entry. Scrolls only the console's
  // own container — scrollIntoView() would also scroll the page to the console.
  useEffect(() => {
    const el = consoleRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [logs])

  return (

    <section className={`theme-fixed ${C.consoleBg} rounded-2xl border ${C.consoleBorder} shadow-sm flex flex-col overflow-hidden`} style={{ height: '200px' }}>
      <div className={`flex items-center justify-between px-4 py-2.5 border-b ${C.consoleBorder} bg-[#0f172a] shrink-0`}>
        <div className="flex items-center gap-2">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#ef4444]/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#10b981]/70" />
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 ml-1.5">Console</span>
          {logs.length > 0 && (
            <span className="text-[10px] font-medium text-slate-400 bg-white/5 border border-white/10 rounded-full px-1.5 py-px tabular-nums">{logs.length}</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 hover:text-white px-2.5 h-7 rounded-md border border-white/10 hover:bg-white/10 hover:border-white/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40"
        >
          <Eraser size={13} strokeWidth={2.25} />
          Clear
        </button>
      </div>
      <div ref={consoleRef} className="console-scroll flex-1 overflow-y-auto px-4 py-2 font-mono text-[12px] space-y-0.5">
        {logs.length === 0 && (
          <span className="text-slate-600">No entries yet.</span>
        )}
        {logs.map((entry, i) => (
          <div key={entry.id ?? i} className="flex gap-3 leading-5">
            <span className="text-slate-500 shrink-0 tabular-nums">{entry.ts}</span>
            <span className={
              entry.level === 'error' ? 'text-red-400 shrink-0' :
              entry.level === 'warn'  ? 'text-amber-400 shrink-0' :
              'text-sky-400 shrink-0'
            }>
              {entry.level === 'error' ? '✖' : entry.level === 'warn' ? '⚠' : '›'}
            </span>
            <span className={`break-all ${entry.level === 'error' ? 'text-red-300' : 'text-slate-300'}`}>{entry.message}</span>
          </div>
        ))}
      </div>
    </section>

  )
}
