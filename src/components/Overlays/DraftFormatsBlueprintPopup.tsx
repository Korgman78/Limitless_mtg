import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Compass,
  HelpCircle, Layers, Loader2, Sparkles, Target, X,
} from 'lucide-react'
import {
  useDraftFormatBlueprints,
  type CohortMode,
  type CohortV4,
  type DraftFormatBlueprintRow,
  type ThreeFamilySplit,
} from '../../queries/useDraftFormatBlueprints'
import { Tooltip } from '../Common'

interface DraftFormatsBlueprintPopupProps {
  activeSet: string
  onClose: () => void
}

type ViewTab = 'all' | 'focus'
type TableSortKey =
  | 'release'
  | 'top2PackRate'
  | 'passWeakRareRate'
  | 'offColorSignalTake'
  | 'goodWheelShare'
  | 'p23PickWr'
  | 'trapCardsMd'
  | 'trueSplashRate'

const fmtSigned = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`

const COHORT_LABELS: Record<
  CohortMode,
  {
    top: string
    mid: string
    bot: string
    topShort: string
    midShort: string
    botShort: string
  }
> = {
  bySkill: {
    top: 'Top (≥60% WR)',
    mid: 'Middle (55–59%)',
    bot: 'Bottom (<55%)',
    topShort: 'Top',
    midShort: 'Mid',
    botShort: 'Bot',
  },
  byOutcome: {
    top: 'Top (6–7 Wins)',
    mid: 'Middle (4–5W)',
    bot: 'Bottom (0–3W)',
    topShort: '6–7W',
    midShort: '4–5W',
    botShort: '0–3W',
  },
}

const HelpTip: React.FC<{ label: string; text: React.ReactNode; size?: number }> = ({
  label,
  text,
  size = 12,
}) => (
  <Tooltip
    tapToOpen
    content={
      <div className="max-w-[260px] text-[11px] font-normal normal-case tracking-normal leading-relaxed text-left">
        {text}
      </div>
    }
  >
    <button
      type="button"
      aria-label={`About ${label}`}
      className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help shrink-0"
    >
      <HelpCircle size={size} />
    </button>
  </Tooltip>
)

// ---------------------------------------------------------------------------
// 1. Full-Width Hero Chart: Pack 1 Pick Quality vs Pack Mean (P1 -> P10)
// ---------------------------------------------------------------------------
const Pack1PickQualityChart: React.FC<{
  split: ThreeFamilySplit
  mode: CohortMode
  scopeLabel: string
  refTopCurve?: Array<number | null> | null
  refLabel?: string
}> = ({ split, mode, scopeLabel, refTopCurve = null, refLabel }) => {
  const labels = COHORT_LABELS[mode]
  const topC = split.top.pickEdgeCurveP1P10
  const midC = split.mid.pickEdgeCurveP1P10
  const botC = split.bot.pickEdgeCurveP1P10

  // First non-null pick index (0 for normal sets, 1 for sets whose 17Lands export omits P1P1)
  const firstValid = useMemo(() => {
    const idx = topC.findIndex((v) => v != null)
    return idx >= 0 ? idx : 0
  }, [topC])

  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const activeIdx = hoverIdx != null && topC[hoverIdx] != null ? hoverIdx : Math.max(firstValid, 3)

  const W = 760
  const H = 225
  const padL = 44
  const padR = 54
  const padT = 26
  const padB = 30
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const allVals = [
    ...topC,
    ...midC,
    ...botC,
    ...(refTopCurve || []),
  ].filter((v): v is number => v != null && Number.isFinite(v))

  const rawMin = allVals.length ? Math.min(...allVals) : 0.5
  const rawMax = allVals.length ? Math.max(...allVals) : 3.5
  const yMin = Math.max(0, Math.floor((rawMin - 0.25) * 2) / 2)
  const yMax = Math.ceil((rawMax + 0.3) * 2) / 2

  const xOf = (i: number) => padL + (i / 9) * plotW
  const yOf = (v: number) => padT + plotH - ((v - yMin) / Math.max(0.5, yMax - yMin)) * plotH

  const buildPolyline = (arr: Array<number | null>) =>
    arr
      .map((v, i) => (v != null ? `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}` : null))
      .filter((s): s is string => s !== null)
      .join(' ')

  const buildArea = (arr: Array<number | null>) => {
    const pts = arr
      .map((v, i) => (v != null ? { x: xOf(i), y: yOf(v) } : null))
      .filter((p): p is { x: number; y: number } => p !== null)
    if (pts.length < 2) return ''
    const baseY = padT + plotH
    return (
      `M ${pts[0].x.toFixed(1)},${baseY.toFixed(1)} ` +
      pts.map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') +
      ` L ${pts[pts.length - 1].x.toFixed(1)},${baseY.toFixed(1)} Z`
    )
  }

  const yTicks = [yMin, Math.round(((yMin + yMax) / 2) * 10) / 10, yMax]
  const topVal = topC[activeIdx]
  const midVal = midC[activeIdx]
  const botVal = botC[activeIdx]
  const gapVal = topVal != null && botVal != null ? topVal - botVal : null

  const p10Labels = useMemo(() => {
    const raw: Array<{ key: string; text: string; color: string; bold: boolean; rawY: number; y: number }> = []
    if (topC[9] != null) raw.push({ key: 'top', text: labels.topShort, color: '#6ee7b7', bold: true, rawY: yOf(topC[9]), y: yOf(topC[9]) })
    if (midC[9] != null) raw.push({ key: 'mid', text: labels.midShort, color: '#67e8f9', bold: false, rawY: yOf(midC[9]), y: yOf(midC[9]) })
    if (botC[9] != null) raw.push({ key: 'bot', text: labels.botShort, color: '#94a3b8', bold: false, rawY: yOf(botC[9]), y: yOf(botC[9]) })
    raw.sort((a, b) => a.rawY - b.rawY)
    const minGap = 15
    const minY = padT + 9
    const maxY = padT + plotH - 3
    for (let i = 1; i < raw.length; i++) {
      if (raw[i].y - raw[i - 1].y < minGap) raw[i].y = raw[i - 1].y + minGap
    }
    if (raw.length > 0 && raw[raw.length - 1].y > maxY) {
      raw[raw.length - 1].y = maxY
      for (let i = raw.length - 2; i >= 0; i--) {
        if (raw[i + 1].y - raw[i].y < minGap) raw[i].y = Math.max(minY, raw[i + 1].y - minGap)
      }
    }
    for (let i = 0; i < raw.length; i++) {
      if (raw[i].y < minY) raw[i].y = minY
    }
    return raw
  }, [topC, midC, botC, labels.topShort, labels.midShort, labels.botShort, padT, plotH, yMax, yMin])

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">
              Pack 1 Pick Quality vs Pack Mean (P1 → P10)
            </h4>
            <HelpTip
              label="Pack 1 Pick Quality"
              size={13}
              text="Mean (drafted card global GIH WR − mean global GIH WR of all cards remaining in that booster) for Pack 1 Picks 1 through 10 (packs with ≥5 cards remaining). P1 is omitted on sets whose 17Lands export starts at P2."
            />
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {topVal != null && midVal != null && botVal != null ? (
              <>
                <strong className="text-white">P1P{activeIdx + 1} ({scopeLabel}):</strong>{' '}
                <strong className="text-emerald-300 font-mono">{fmtSigned(topVal, 2)}</strong> ·{' '}
                <span className="text-cyan-300 font-mono">{fmtSigned(midVal, 2)}</span> ·{' '}
                <span className="text-slate-400 font-mono">{fmtSigned(botVal, 2)} pts</span>
                {gapVal != null && (
                  <span className="inline-block whitespace-nowrap ml-2 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono font-bold text-emerald-300">
                    Top−Bot {fmtSigned(gapVal, 2)}
                  </span>
                )}
              </>
            ) : (
              `WR above pack average across P1–P10 (${scopeLabel})`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold shrink-0">
          <span className="inline-flex items-center gap-1.5 text-emerald-300">
            <span className="w-2.5 h-0.5 bg-emerald-400 rounded-full" /> {labels.topShort}
          </span>
          <span className="inline-flex items-center gap-1.5 text-cyan-300">
            <span className="w-2.5 h-0.5 bg-cyan-400 rounded-full" /> {labels.midShort}
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <span className="w-2.5 border-t-2 border-dashed border-slate-400" /> {labels.botShort}
          </span>
          {refLabel && (
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <span className="w-2.5 border-t border-dotted border-slate-500" /> {refLabel}
            </span>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/65 border border-slate-800/80 p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[480px] sm:min-w-0 h-auto select-none">
          <defs>
            <linearGradient id="p1EdgeGradV4" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Subtle phase background bands */}
          <rect x={xOf(0)} y={padT} width={xOf(3.5) - xOf(0)} height={plotH} fill="rgba(16,185,129,0.03)" />
          <rect x={xOf(3.5)} y={padT} width={xOf(7.5) - xOf(3.5)} height={plotH} fill="rgba(6,182,212,0.03)" />
          <rect x={xOf(7.5)} y={padT} width={xOf(9) - xOf(7.5)} height={plotH} fill="rgba(99,102,241,0.04)" />

          <text x={(xOf(0) + xOf(3.5)) / 2} y={padT - 8} textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">
            OPEN · P1–P4
          </text>
          <text x={(xOf(3.5) + xOf(7.5)) / 2} y={padT - 8} textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">
            SIGNALS · P5–P8
          </text>
          <text x={(xOf(7.5) + xOf(9)) / 2} y={padT - 8} textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="700">
            WHEELS · P9–P10
          </text>

          {/* Horizontal grid ticks */}
          {yTicks.map((yt) => (
            <g key={yt}>
              <line x1={padL} x2={W - padR} y1={yOf(yt)} y2={yOf(yt)} stroke="#1e293b" strokeWidth="1" />
              <text
                x={padL - 7}
                y={yOf(yt) + 3.5}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                +{yt.toFixed(1)}
              </text>
            </g>
          ))}

          {/* Active vertical guide */}
          <line
            x1={xOf(activeIdx)}
            x2={xOf(activeIdx)}
            y1={padT}
            y2={padT + plotH}
            stroke="#334155"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Top area fill */}
          <path d={buildArea(topC)} fill="url(#p1EdgeGradV4)" />

          {/* Optional 10-set Top reference in Focus mode */}
          {refTopCurve && (
            <polyline fill="none" stroke="#475569" strokeWidth="1.5" strokeDasharray="3 3" points={buildPolyline(refTopCurve)} />
          )}

          {/* 3 Family curves */}
          <polyline fill="none" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="4 3" points={buildPolyline(botC)} />
          <polyline fill="none" stroke="#22d3ee" strokeWidth="2.1" strokeOpacity="0.85" points={buildPolyline(midC)} />
          <polyline fill="none" stroke="#34d399" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" points={buildPolyline(topC)} />

          {/* Direct end labels at P10 (collision-free) */}
          {p10Labels.map((lbl) => (
            <g key={lbl.key}>
              {Math.abs(lbl.y - lbl.rawY) > 2.5 && (
                <line
                  x1={xOf(9) + 4}
                  y1={lbl.rawY}
                  x2={xOf(9) + 9}
                  y2={lbl.y}
                  stroke={lbl.color}
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
              )}
              <text
                x={xOf(9) + 11}
                y={lbl.y + 3.5}
                fill={lbl.color}
                fontSize="10"
                fontWeight={lbl.bold ? '800' : '700'}
              >
                {lbl.text}
              </text>
            </g>
          ))}

          {/* Interactive pick columns */}
          {Array.from({ length: 10 }, (_, i) => {
            const cx = xOf(i)
            const tv = topC[i]
            const mv = midC[i]
            const bv = botC[i]
            const isSel = i === activeIdx
            return (
              <g
                key={i}
                className={tv != null ? 'cursor-pointer focus:outline-none' : undefined}
                tabIndex={tv != null ? 0 : undefined}
                onMouseEnter={() => tv != null && setHoverIdx(i)}
                onClick={() => tv != null && setHoverIdx(i)}
                onFocus={() => tv != null && setHoverIdx(i)}
              >
                <rect x={cx - 26} y={padT} width={52} height={plotH + 22} fill="transparent" />
                {isSel && tv != null && <circle cx={cx} cy={yOf(tv)} r={8.5} fill="rgba(52,211,153,0.22)" />}
                {bv != null && <circle cx={cx} cy={yOf(bv)} r={isSel ? 3.2 : 2.2} fill="#94a3b8" />}
                {mv != null && <circle cx={cx} cy={yOf(mv)} r={isSel ? 3.4 : 2.3} fill="#22d3ee" />}
                {tv != null && (
                  <circle cx={cx} cy={yOf(tv)} r={isSel ? 4.6 : 3.2} fill="#34d399" stroke="#020617" strokeWidth="1.5" />
                )}
                <text
                  x={cx}
                  y={H - 8}
                  textAnchor="middle"
                  fill={tv == null ? '#334155' : isSel ? '#6ee7b7' : '#64748b'}
                  fontSize="10"
                  fontWeight={isSel ? '800' : '600'}
                  fontFamily="monospace"
                >
                  P{i + 1}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2. Clean 3-Family Metric Row (Zero buried sublines, strictly factual)
// ---------------------------------------------------------------------------
const ThreeCohortMetric: React.FC<{
  title: string
  help: React.ReactNode
  top: number | null
  mid: number | null
  bot: number | null
  mode: CohortMode
  unit?: string
  digits?: number
  signed?: boolean
  maxScale?: number
  minScale?: number
  lowerIsBetter?: boolean
  refTop?: number | null
}> = ({
  title,
  help,
  top,
  mid,
  bot,
  mode,
  unit = '',
  digits = 1,
  signed = false,
  maxScale,
  minScale = 0,
  lowerIsBetter = false,
  refTop = null,
}) => {
  const labels = COHORT_LABELS[mode]
  if (top == null || mid == null || bot == null) {
    return (
      <div className="flex items-center justify-between py-2 text-xs text-slate-500">
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-300">{title}</span>
          <HelpTip label={title} text={help} size={11} />
        </div>
        <span className="font-mono">—</span>
      </div>
    )
  }

  const diff = top - bot
  const isNeutral = Math.abs(diff) < (digits === 2 ? 0.05 : 0.4)
  const isPositiveGap = lowerIsBetter ? diff < 0 : diff > 0
  const badgeCls = isNeutral
    ? 'text-slate-400 bg-slate-800/80 border-slate-700/80'
    : isPositiveGap
      ? 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35'
      : 'text-amber-300 bg-amber-500/15 border-amber-400/35'

  const fmtVal = (v: number) => `${signed ? fmtSigned(v, digits) : v.toFixed(digits)}${unit}`
  const diffSuffix = unit === '%' ? ' pts' : unit ? ` ${unit}` : ''
  const hi = maxScale ?? Math.max(top, mid, bot, 1) * 1.15

  const rows = [
    { key: 'top', label: labels.topShort, val: top, barCls: 'bg-gradient-to-r from-emerald-500 to-emerald-400', valCls: 'text-emerald-300 font-black' },
    { key: 'mid', label: labels.midShort, val: mid, barCls: 'bg-gradient-to-r from-cyan-500/85 to-sky-400/85', valCls: 'text-cyan-200 font-bold' },
    { key: 'bot', label: labels.botShort, val: bot, barCls: 'bg-slate-500/80', valCls: 'text-slate-400 font-semibold' },
  ]

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-bold text-slate-100 truncate">{title}</span>
          <HelpTip label={title} text={help} size={11} />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {refTop != null && (
            <span className="text-[10px] font-mono text-slate-500 hidden sm:inline">
              10-set {fmtVal(refTop)}
            </span>
          )}
          <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-black tabular-nums ${badgeCls}`}>
            {fmtSigned(diff, digits)}
            {diffSuffix}
          </span>
        </div>
      </div>

      <div className="space-y-1.5">
        {rows.map((r) => {
          const pct = Math.max(3, Math.min(100, ((r.val - minScale) / Math.max(0.001, hi - minScale)) * 100))
          return (
            <div key={r.key} className="grid grid-cols-[2.75rem_minmax(0,1fr)_3.85rem] items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{r.label}</span>
              <div className="h-2 rounded-full bg-slate-950/90 border border-slate-800/80 overflow-hidden">
                <div className={`h-full rounded-full ${r.barCls}`} style={{ width: `${pct}%` }} />
              </div>
              <span className={`text-[11px] font-mono text-right tabular-nums ${r.valCls}`}>{fmtVal(r.val)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Two Balanced Curated Cards (3 metrics each = 6 orthogonal KPIs)
//    IDENTICAL in All Formats and Format Focus!
// ---------------------------------------------------------------------------
const TwoCuratedCards: React.FC<{
  split: ThreeFamilySplit
  mode: CohortMode
  refSplit?: ThreeFamilySplit | null
}> = ({ split, mode, refSplit = null }) => {
  const { top, mid, bot } = split
  const refTop = refSplit?.top ?? null

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Card A: Pack 1 · Evaluation & Signals */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 space-y-5">
        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-800/80">
          <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono font-black text-emerald-300">
            01
          </span>
          <h4 className="text-xs font-black uppercase tracking-wider text-white">
            Pack 1 · Evaluation &amp; Signals
          </h4>
        </div>

        <ThreeCohortMetric
          title="Top-2 Pack Pick Rate (P1P1–8)"
          help="% of P1P1–P1P8 selections where the drafted card ranks 1st or 2nd in global GIH WR among all cards remaining in that pack."
          top={top.top2PackRate}
          mid={mid.top2PackRate}
          bot={bot.top2PackRate}
          mode={mode}
          unit="%"
          digits={1}
          minScale={25}
          maxScale={65}
          refTop={refTop?.top2PackRate}
        />

        <ThreeCohortMetric
          title="Pass Weak Rares (P1/P2/P3P1)"
          help="% of pack openers (P1P1, P2P1, P3P1) containing a Rare/Mythic with GIH WR ≤ −1.0 pt vs set mean alongside a Common/Uncommon ≥ +1.5 pts vs set mean where the player passes the weak Rare/Mythic."
          top={top.passWeakRareRate}
          mid={mid.passWeakRareRate}
          bot={bot.passWeakRareRate}
          mode={mode}
          unit="%"
          digits={1}
          minScale={60}
          maxScale={98}
          refTop={refTop?.passWeakRareRate}
        />

        <ThreeCohortMetric
          title="Off-Color Signals (P1P5–8)"
          help="% of P1P5–P1P8 packs containing a card with GIH WR ≥ +1.5 pts vs set mean, seen ≥ 1.5 picks past ALSA, and requiring a mana color outside the player's P1P1–P1P4 picks, where the player drafts that card."
          top={top.offColorSignalTake}
          mid={mid.offColorSignalTake}
          bot={bot.offColorSignalTake}
          mode={mode}
          unit="%"
          digits={1}
          maxScale={30}
          refTop={refTop?.offColorSignalTake}
        />
      </div>

      {/* Card B: Wheels, Pack 2-3 & Maindeck */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 space-y-5">
        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-800/80">
          <span className="px-2 py-0.5 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-mono font-black text-cyan-300">
            02
          </span>
          <h4 className="text-xs font-black uppercase tracking-wider text-white">
            Wheels, Pack 2–3 &amp; Maindeck
          </h4>
        </div>

        <ThreeCohortMetric
          title="Good Wheels Played (P1P9–12)"
          help="% of maindecked non-land cards drafted in Pack 1 Picks 9–12 whose global GIH WR is at or above the set average."
          top={top.goodWheelShare}
          mid={mid.goodWheelShare}
          bot={bot.goodWheelShare}
          mode={mode}
          unit="%"
          digits={1}
          minScale={25}
          maxScale={72}
          refTop={refTop?.goodWheelShare}
        />

        <ThreeCohortMetric
          title="Pack 2–3 Pick WR (P2P1–6 & P3P1–6)"
          help="Mean global GIH WR (percentage points vs set average) of cards drafted in Pack 2 Picks 1–6 and Pack 3 Picks 1–6."
          top={top.p23PickWr}
          mid={mid.p23PickWr}
          bot={bot.p23PickWr}
          mode={mode}
          unit=" pts"
          digits={2}
          signed
          maxScale={2.1}
          refTop={refTop?.p23PickWr}
        />

        <ThreeCohortMetric
          title="Trap Cards in Maindeck (≤ −3 pts WR)"
          help="Mean count of non-land cards per final maindeck whose global GIH WR is ≤ −3.0 pts below the set average."
          top={top.trapCardsMd}
          mid={mid.trapCardsMd}
          bot={bot.trapCardsMd}
          mode={mode}
          unit=""
          digits={2}
          maxScale={4.2}
          lowerIsBetter
          refTop={refTop?.trapCardsMd}
        />
      </div>
    </div>
  )
}

// ===========================================================================
// MAIN POPUP COMPONENT (V4 — CURATED 6 METRICS + HERO CURVE + FACTUAL ?)
// ===========================================================================
export const DraftFormatsBlueprintPopup: React.FC<DraftFormatsBlueprintPopupProps> = ({
  activeSet,
  onClose,
}) => {
  const { data, isLoading, isError } = useDraftFormatBlueprints('PremierDraft', true)
  const [tab, setTab] = useState<ViewTab>('all')
  const [cohortMode, setCohortMode] = useState<CohortMode>('bySkill')
  const [focusCode, setFocusCode] = useState<string>(activeSet)
  const [sortKey, setSortKey] = useState<TableSortKey>('release')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const scrollBodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scrollBodyRef.current?.scrollTo({ top: 0 })
  }, [tab, focusCode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const formats = data?.formats ?? []
  const hasActiveSetDump = formats.some((f) => f.setCode === activeSet)

  useEffect(() => {
    if (!formats.length) return
    if (formats.some((f) => f.setCode === focusCode)) return
    setFocusCode(hasActiveSetDump ? activeSet : formats[0].setCode)
  }, [formats, focusCode, activeSet, hasActiveSetDump])

  const openFocusFor = (code: string) => {
    setFocusCode(code)
    setTab('focus')
  }

  const toggleSort = (key: TableSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const getSplit = (f: DraftFormatBlueprintRow): ThreeFamilySplit =>
    cohortMode === 'bySkill' ? f.metrics.bySkill : f.metrics.byOutcome

  const avgSplit = cohortMode === 'bySkill' ? (data?.avgBySkill ?? null) : (data?.avgByOutcome ?? null)
  const focusFormat = formats.find((f) => f.setCode === focusCode) ?? formats[0] ?? null
  const labels = COHORT_LABELS[cohortMode]

  const getSortVal = (f: DraftFormatBlueprintRow, key: TableSortKey): number | null => {
    const t: CohortV4 = getSplit(f).top
    switch (key) {
      case 'top2PackRate':
        return t.top2PackRate
      case 'passWeakRareRate':
        return t.passWeakRareRate
      case 'offColorSignalTake':
        return t.offColorSignalTake
      case 'goodWheelShare':
        return t.goodWheelShare
      case 'p23PickWr':
        return t.p23PickWr
      case 'trapCardsMd':
        return t.trapCardsMd
      case 'trueSplashRate':
        return t.trueSplashRate
      default:
        return null
    }
  }

  const sortedFormats = useMemo(() => {
    const list = [...formats]
    list.sort((a, b) => {
      if (sortKey === 'release') {
        const ra = a.releaseDate || ''
        const rb = b.releaseDate || ''
        return sortDir === 'desc' ? rb.localeCompare(ra) : ra.localeCompare(rb)
      }
      const va = getSortVal(a, sortKey)
      const vb = getSortVal(b, sortKey)
      if (va == null && vb == null) return 0
      if (va == null) return 1
      if (vb == null) return -1
      return sortDir === 'desc' ? vb - va : va - vb
    })
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formats, sortKey, sortDir, cohortMode])

  const renderSortIcon = (key: TableSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="text-slate-600" />
    return sortDir === 'desc' ? (
      <ArrowDown size={11} className="text-emerald-400" />
    ) : (
      <ArrowUp size={11} className="text-emerald-400" />
    )
  }

  const renderCellWithDelta = (
    topVal: number | null,
    botVal: number | null,
    digits: number,
    unit: string,
    opts?: { signed?: boolean; lowerBetter?: boolean; neutralDelta?: boolean },
  ) => {
    if (topVal == null) return <span className="text-slate-600">—</span>
    const diff = botVal != null ? topVal - botVal : null
    const neutral = opts?.neutralDelta || diff == null || Math.abs(diff) < (digits === 2 ? 0.05 : 0.4)
    const good = diff != null && (opts?.lowerBetter ? diff < 0 : diff > 0)
    return (
      <div className="inline-flex flex-col items-end leading-tight tabular-nums">
        <span className="font-bold text-slate-100">
          {opts?.signed ? fmtSigned(topVal, digits) : topVal.toFixed(digits)}
          {unit}
        </span>
        {diff != null && (
          <span
            className={`text-[9.5px] font-mono ${
              neutral ? 'text-slate-500' : good ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {fmtSigned(diff, digits)}
          </span>
        )}
      </div>
    )
  }

  const activeSplit = tab === 'all' ? avgSplit : focusFormat ? getSplit(focusFormat) : null

  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Draft Formats Blueprints"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-[1150] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5 overflow-hidden"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 14 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-3xl border border-slate-700/80 bg-slate-950 shadow-2xl overflow-hidden"
      >
        <div className="pointer-events-none absolute -top-28 -right-28 w-80 h-80 rounded-full bg-emerald-500/10 blur-[100px]" />
        <div className="pointer-events-none absolute -bottom-28 -left-28 w-80 h-80 rounded-full bg-cyan-500/10 blur-[100px]" />

        {/* ── Modal Header ─────────────────────────────────────────────── */}
        <div className="relative flex flex-col gap-2.5 px-4 sm:px-6 py-3.5 border-b border-slate-800/90 bg-slate-950 flex-shrink-0 z-20">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex items-center justify-between md:justify-start gap-3 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                  <Compass size={18} className="text-emerald-400" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black text-white tracking-tight truncate">
                    Draft Formats Blueprints
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate">
                    {formats.length > 0
                      ? `${formats.length} sets · ${(data!.totalDrafts / 1000).toFixed(1)}k Premier Draft runs (0-3 → 7-2)`
                      : '17Lands Premier Draft public datasets'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Draft Formats Blueprints"
                className="md:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            {/* Dual Switchers */}
            <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 shrink-0">
              {formats.length > 0 && (
                <>
                  <div className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1">
                    <button
                      type="button"
                      onClick={() => setCohortMode('bySkill')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        cohortMode === 'bySkill'
                          ? 'bg-cyan-600/90 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Player Level
                    </button>
                    <button
                      type="button"
                      onClick={() => setCohortMode('byOutcome')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        cohortMode === 'byOutcome'
                          ? 'bg-cyan-600/90 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Run Score
                    </button>
                    <div className="px-1">
                      <HelpTip
                        label="Cohort grouping"
                        size={12}
                        text={
                          <div className="space-y-1.5">
                            <p>
                              <strong className="text-cyan-300">Player Level:</strong> Groups drafts by account season
                              game WR (≥60% with ≥50 games / 55–59% / &lt;55%), including all run outcomes 0-3 to 7-2.
                            </p>
                            <p>
                              <strong className="text-white">Run Score:</strong> Groups drafts by single-event match
                              wins (6–7 wins / 4–5 wins / 0–3 wins).
                            </p>
                          </div>
                        }
                      />
                    </div>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Blueprint view mode"
                    className="inline-flex rounded-xl border border-slate-800 bg-slate-900/90 p-1 gap-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'all'}
                      onClick={() => setTab('all')}
                      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        tab === 'all'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Layers size={12} />
                      <span>All Formats</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'focus'}
                      onClick={() => setTab('focus')}
                      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        tab === 'focus'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Target size={12} />
                      <span>Format Focus</span>
                    </button>
                  </div>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Draft Formats Blueprints"
                className="hidden md:inline-flex p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* 3-Family Legend Bar */}
          {activeSplit && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70 text-[11px]">
              <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-bold">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                  {labels.top}
                  <span className="font-mono text-[10px] text-slate-500 font-normal">
                    n={activeSplit.top.n.toLocaleString()}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-cyan-200 font-bold">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                  {labels.mid}
                  <span className="font-mono text-[10px] text-slate-500 font-normal">
                    n={activeSplit.mid.n.toLocaleString()}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-300 font-semibold">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-500" />
                  {labels.bot}
                  <span className="font-mono text-[10px] text-slate-500 font-normal">
                    n={activeSplit.bot.n.toLocaleString()}
                  </span>
                </span>
              </div>
              <span className="text-[10px] text-slate-500">
                Badges = <strong className="text-slate-300">Top − Bottom</strong>
              </span>
            </div>
          )}
        </div>

        {/* ── Scrollable Body ──────────────────────────────────────────── */}
        <div
          ref={scrollBodyRef}
          className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 sm:py-5"
        >
          {isLoading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3">
              <Loader2 size={32} className="animate-spin text-emerald-400" />
              <p className="text-xs font-bold uppercase tracking-widest text-slate-400">
                Loading 17Lands draft blueprints…
              </p>
            </div>
          ) : isError ? (
            <div className="py-20 text-center space-y-2">
              <p className="text-sm font-bold text-rose-300">Could not load Draft Formats Blueprints.</p>
              <p className="text-xs text-slate-500">Check your connection and retry in a moment.</p>
            </div>
          ) : formats.length === 0 || !avgSplit ? (
            <div className="py-20 text-center space-y-2 max-w-md mx-auto">
              <Compass size={36} className="text-slate-700 mx-auto" />
              <p className="text-sm font-bold text-slate-300">No published V4 format blueprints yet.</p>
              <p className="text-xs text-slate-500">
                Run <code className="text-slate-300">publish_format_blueprints.py</code> to populate Supabase.
              </p>
            </div>
          ) : tab === 'all' ? (
            /* ============================================================
               TAB 1: ALL FORMATS (10-SET AVERAGE + FULL MATRIX)
               ============================================================ */
            <div className="space-y-5 pb-2">
              {!hasActiveSetDump && activeSet && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2 text-xs text-slate-400 flex items-center gap-2">
                  <Sparkles size={14} className="text-amber-400 shrink-0" />
                  <span>
                    Public 17Lands draft dump for <strong className="text-slate-200">{activeSet}</strong> is not
                    published yet — displaying the {formats.length} latest completed Premier Draft sets.
                  </span>
                </div>
              )}

              <Pack1PickQualityChart
                split={avgSplit}
                mode={cohortMode}
                scopeLabel={`${formats.length}-set avg`}
              />

              <TwoCuratedCards split={avgSplit} mode={cohortMode} />

              {/* Multi-Format Table (exact same 6 KPIs + neutral Splash % context) */}
              <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-xs font-black uppercase tracking-wider text-white">
                        All {formats.length} Formats — {labels.topShort} Value &amp; Top−Bot Gap
                      </h4>
                      <HelpTip
                        label="Multi-format table"
                        size={13}
                        text={`Top line in each cell shows the ${labels.top} value; bottom line shows (Top − Bottom). Click any column header to sort or any row to open Format Focus.`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Click any column to sort · click any row to open its Format Focus
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[780px]">
                    <thead>
                      <tr className="border-b border-slate-800/90 bg-slate-950/60 text-[10px] font-black uppercase tracking-wider text-slate-400">
                        <th className="sticky left-0 z-10 bg-slate-950 px-4 py-2.5 border-r border-slate-800/60">
                          <button
                            type="button"
                            onClick={() => toggleSort('release')}
                            className="inline-flex items-center gap-1 hover:text-white"
                          >
                            Set {renderSortIcon('release')}
                          </button>
                        </th>
                        {(
                          [
                            ['top2PackRate', 'Top-2 P1–8', '% of P1P1–P1P8 selections ranked 1st or 2nd in global GIH WR among cards remaining in the pack.'],
                            ['passWeakRareRate', 'Pass Rare', '% of P1P1/P2P1/P3P1 packs passing a Rare/Mythic ≤ −1.0 pt WR when a C/U ≥ +1.5 pts WR is present.'],
                            ['offColorSignalTake', 'Off-Sig', '% of P1P5–P1P8 packs drafting a card ≥ +1.5 pts WR, seen ≥ 1.5 picks past ALSA, outside P1–P4 colors.'],
                            ['goodWheelShare', 'Wheels ≥Avg', '% of maindecked P1P9–P1P12 non-land cards with global GIH WR ≥ set average.'],
                            ['p23PickWr', 'P2–3 WR', 'Mean global GIH WR (pts vs set average) of cards drafted in P2P1–6 and P3P1–6.'],
                            ['trapCardsMd', 'Traps / Deck', 'Mean count of maindeck non-land cards with global GIH WR ≤ −3.0 pts vs set average.'],
                            ['trueSplashRate', 'Splash %', '% of maindecks requiring ≥ 1 mana color outside the deck’s primary two colors (castable hybrids excluded). Format context only.'],
                          ] as Array<[TableSortKey, string, string]>
                        ).map(([key, label, help]) => (
                          <th key={key} className="px-2.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => toggleSort(key)}
                                className="inline-flex items-center gap-1 hover:text-white"
                              >
                                {label} {renderSortIcon(key)}
                              </button>
                              <HelpTip label={label} size={11} text={help} />
                            </div>
                          </th>
                        ))}
                        <th className="w-7 px-2 py-2.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 text-xs">
                      {sortedFormats.map((f) => {
                        const sp = getSplit(f)
                        const isCur = f.setCode === activeSet
                        return (
                          <tr
                            key={f.setCode}
                            onClick={() => openFocusFor(f.setCode)}
                            className={`group cursor-pointer transition-colors ${
                              isCur ? 'bg-emerald-500/[0.08] hover:bg-emerald-500/[0.13]' : 'hover:bg-slate-800/45'
                            }`}
                          >
                            <td
                              className={`sticky left-0 z-10 px-4 py-2.5 font-bold whitespace-nowrap border-r border-slate-800/60 ${
                                isCur
                                  ? 'bg-slate-900 text-emerald-300'
                                  : 'bg-slate-950 group-hover:bg-slate-900 text-white'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <span>{f.setCode}</span>
                                <span className="text-[10px] font-normal text-slate-500 hidden sm:inline truncate max-w-[125px]">
                                  {f.setName}
                                </span>
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.top2PackRate, sp.bot.top2PackRate, 1, '%')}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.passWeakRareRate, sp.bot.passWeakRareRate, 1, '%')}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.offColorSignalTake, sp.bot.offColorSignalTake, 1, '%')}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.goodWheelShare, sp.bot.goodWheelShare, 1, '%')}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.p23PickWr, sp.bot.p23PickWr, 2, '', { signed: true })}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.trapCardsMd, sp.bot.trapCardsMd, 2, '', { lowerBetter: true })}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {renderCellWithDelta(sp.top.trueSplashRate, sp.bot.trueSplashRate, 1, '%', {
                                neutralDelta: true,
                              })}
                            </td>
                            <td className="px-2 py-2 text-right text-slate-600 group-hover:text-emerald-400 transition-colors">
                              <ChevronRight size={14} />
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            /* ============================================================
               TAB 2: FORMAT FOCUS (EXACT SAME HERO CURVE + 2 CURATED CARDS)
               ============================================================ */
            focusFormat && (
              <div className="space-y-5 pb-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                    {formats.map((f) => {
                      const active = f.setCode === focusFormat.setCode
                      return (
                        <button
                          key={f.setCode}
                          type="button"
                          onClick={() => setFocusCode(f.setCode)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black tracking-wide shrink-0 transition-all border ${
                            active
                              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 shadow-sm'
                              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                          }`}
                        >
                          {f.setCode}
                        </button>
                      )
                    })}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
                    <strong className="text-white">{focusFormat.setName}</strong>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-[10px] font-mono text-slate-300">
                      Splash {getSplit(focusFormat).top.trueSplashRate.toFixed(1)}%
                      <HelpTip
                        label="True Splash %"
                        size={11}
                        text={`% of ${labels.top} maindecks in ${focusFormat.setCode} containing ≥ 1 non-land card requiring a mana color outside the deck's primary two colors (castable hybrids excluded).`}
                      />
                    </span>
                  </div>
                </div>

                <Pack1PickQualityChart
                  split={getSplit(focusFormat)}
                  mode={cohortMode}
                  scopeLabel={focusFormat.setCode}
                  refTopCurve={avgSplit.top.pickEdgeCurveP1P10}
                  refLabel={`${formats.length}-set Top avg`}
                />

                <TwoCuratedCards
                  split={getSplit(focusFormat)}
                  mode={cohortMode}
                  refSplit={avgSplit}
                />
              </div>
            )
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  )
}
