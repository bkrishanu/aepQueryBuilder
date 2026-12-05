// ─── design tokens (single source of truth) ──────────────────────────────────
// Palette: derived from the project logo (public/favicon.svg) —
// deep navy brand (#0F172A → #1E3A8A), sky accent (#0EA5E9), slate neutrals.
export const C = {
  pageBg:       'bg-[var(--page-bg)]',
  cardBg:       'bg-surface',
  cardBorder:   'border-slate-200',
  inputBg:      'bg-surface',
  inputBorder:  'border-slate-300',
  labelText:    'text-slate-500',
  bodyText:     'text-slate-700',
  headingText:  'text-slate-900',
  mutedText:    'text-slate-400',
  accentBg:     'bg-blue-600',
  accentHover:  'hover:bg-blue-700',
  accentText:   'text-blue-600',
  successBg:    'bg-emerald-600',
  successHover: 'hover:bg-emerald-700',
  dangerBg:     'bg-rose-600',
  dangerHover:  'hover:bg-rose-700',
  divider:      'border-slate-200',
  tabActiveBg:  'bg-surface',
  tabActiveText:'text-slate-900',
  tabInactiveText: 'text-slate-500',
  consoleBg:    'bg-[#0b1220]',
  consoleBorder:'border-[#1e293b]',
  brandGradient:'bg-gradient-to-r from-[#0F172A] via-[#132257] to-[#1E3A8A]',
}

// shared text-input styling
export const inputCls = `w-full rounded-lg border ${C.inputBorder} ${C.inputBg} px-3 py-2 text-sm ${C.bodyText} placeholder-slate-400 shadow-sm transition-colors focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed`

// shared label styling
export const labelCls = `block text-[11px] font-semibold uppercase tracking-wider mb-1.5 ${C.labelText}`
