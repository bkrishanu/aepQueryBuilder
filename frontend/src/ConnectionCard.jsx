import { SlidersHorizontal, Unplug, ChevronDown } from 'lucide-react'
import Btn from './Button.jsx'
import { C } from './tokens.js'
import { CardTitle } from './ui.jsx'

/**
 * The Configuration card: title with the connection summary, the AEP API /
 * Direct Connection switch, and a body (the mode's form, as children) that
 * collapses while connected.
 */
export default function ConnectionCard({ connMode, onModeChange, connStatus, connecting = false, configOpen, onToggleOpen, subtitle, handleDisconnect, children }) {
  return (

    <section className={`${C.cardBg} rounded-2xl border ${C.cardBorder} shadow-sm p-4 sm:p-6`}>

      {/* Card header + mode toggle / collapsed summary */}
      <CardTitle
        title="Configuration"
        className={configOpen ? 'mb-5' : 'mb-0'}
        subtitle={subtitle}
        icon={<SlidersHorizontal size={16} strokeWidth={2.25} />}
      >
        <div className="flex items-center gap-2 ml-auto">
          {/* Mode toggle (segmented control) — hidden while collapsed; fixed while
              connected or connecting (a Connect finishing would land in the other mode) */}
          {configOpen && (
            <div className="flex rounded-lg bg-slate-100 p-1 gap-1 border border-slate-200">
              {[
                { id: 'aep',    label: 'AEP API' },
                { id: 'direct', label: 'Direct Connection' },
              ].map(({ id, label }) => (
                <button
                  key={id}
                  onClick={() => { if (connStatus !== 'connected' && !connecting) onModeChange(id) }}
                  disabled={connStatus === 'connected' || connecting}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all disabled:cursor-not-allowed ${
                    connMode === id
                      ? 'bg-surface text-blue-700 shadow-sm ring-1 ring-slate-200'
                      : 'text-slate-500 hover:text-slate-800 disabled:hover:text-slate-500'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Disconnect stays reachable while the card is collapsed */}
          {!configOpen && (
            <Btn variant="danger" size="sm" icon={Unplug} onClick={handleDisconnect}>
              Disconnect
            </Btn>
          )}

          {connStatus === 'connected' && (
            <Btn
              variant="secondary"
              size="sm"
              onClick={onToggleOpen}
              title={configOpen ? 'Collapse configuration' : 'Expand configuration'}
              className="!px-2"
            >
              <ChevronDown
                size={16}
                strokeWidth={2.25}
                className={`transition-transform duration-300 ${configOpen ? 'rotate-180' : ''}`}
              />
              <span className="sr-only">{configOpen ? 'Collapse configuration' : 'Expand configuration'}</span>
            </Btn>
          )}
        </div>
      </CardTitle>

      {/* Collapsible body (animated via grid-template-rows 1fr ↔ 0fr) */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${configOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
        inert={!configOpen}
      >
      <div className="min-h-0 overflow-hidden -m-1 p-1">

          {children}

      </div>
      </div>
    </section>

  )
}
