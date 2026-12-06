import { C, labelCls } from './tokens.js'

// ─── small primitives ─────────────────────────────────────────────────────────
export function Logo({ className = 'w-9 h-9' }) {
  return <img src="/favicon.svg" alt="AEP Query Editor logo" className={`${className} shrink-0`} />
}

export function Label({ children, htmlFor }) {
  return <label htmlFor={htmlFor} className={labelCls}>{children}</label>
}

export function ReadonlyField({ value, placeholder }) {
  return (
    <input
      readOnly
      value={value}
      placeholder={placeholder}
      className={`w-full rounded-lg border ${C.cardBorder} bg-slate-50 px-3 py-2 text-sm ${C.bodyText} placeholder-slate-400 focus:outline-none font-mono truncate`}
    />
  )
}

// Rendered on the dark brand header
export function StatusPill({ status }) {
  const cfg = {
    idle:       { dot: 'bg-slate-400',                            label: 'Not connected' },
    connecting: { dot: 'bg-amber-400 animate-pulse',              label: 'Connecting…'   },
    connected:  { dot: 'bg-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.25)]', label: 'Connected' },
    error:      { dot: 'bg-red-500 shadow-[0_0_0_3px_rgba(239,68,68,0.25)]',      label: 'Failed'    },
  }
  const { dot, label } = cfg[status] || cfg.idle
  return (
    <span title={label} className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-2.5 sm:px-3 py-1 text-xs font-medium text-white backdrop-blur-sm whitespace-nowrap">
      <span className={`w-2 h-2 rounded-full ${dot}`} />
      {/* dot only on phones, where the header also holds the theme switch and session timer */}
      <span className="sr-only sm:not-sr-only">{label}</span>
    </span>
  )
}

export function CardTitle({ icon, title, subtitle, children, className = 'mb-5' }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 transition-[margin] duration-300 ${className}`}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className={`text-sm font-semibold ${C.headingText} leading-tight`}>{title}</h2>
          {subtitle && <p className={`text-xs ${C.mutedText} mt-0.5 truncate`}>{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}
