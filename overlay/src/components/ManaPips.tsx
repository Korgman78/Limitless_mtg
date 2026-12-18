import React from 'react'

const PIP_STYLE: Record<string, { bg: string; text: string; border: string }> = {
  W: { bg: 'bg-amber-100', text: 'text-amber-950', border: 'border-amber-300' },
  U: { bg: 'bg-sky-500', text: 'text-white', border: 'border-sky-300' },
  B: { bg: 'bg-slate-800', text: 'text-purple-200', border: 'border-purple-400/70' },
  R: { bg: 'bg-rose-500', text: 'text-white', border: 'border-rose-300' },
  G: { bg: 'bg-emerald-500', text: 'text-emerald-950', border: 'border-emerald-300' },
  C: { bg: 'bg-slate-500', text: 'text-slate-100', border: 'border-slate-300' },
}

export const ManaPips: React.FC<{ colors: readonly string[]; size?: 'xs' | 'sm' }> = ({
  colors,
  size = 'xs',
}) => {
  const list = colors.length > 0 ? colors : ['C']
  const dim = size === 'xs' ? 'w-3.5 h-3.5 text-[9px]' : 'w-4 h-4 text-[10px]'
  return (
    <span className="inline-flex items-center gap-0.5 shrink-0">
      {list.map((c, idx) => {
        const st = PIP_STYLE[c] ?? PIP_STYLE.C
        return (
          <span
            key={`${c}-${idx}`}
            className={`${dim} ${st.bg} ${st.text} border ${st.border} rounded-full inline-flex items-center justify-center font-black leading-none`}
          >
            {c}
          </span>
        )
      })}
    </span>
  )
}

export const PairBadge: React.FC<{ pair: string; weightPct?: number; primary?: boolean }> = ({
  pair,
  weightPct,
  primary = false,
}) => (
  <span
    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${
      primary
        ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
        : 'bg-slate-900/80 border-slate-700/70 text-slate-300'
    }`}
  >
    <ManaPips colors={pair.split('')} size="xs" />
    <span>{pair}</span>
    {weightPct !== undefined && (
      <span className="font-mono text-[9px] text-slate-400">{Math.round(weightPct)}%</span>
    )}
  </span>
)
