import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion } from 'framer-motion'
import {
  ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Compass,
  HelpCircle, Layers, Loader2, Sparkles, Target, X,
} from 'lucide-react'
import {
  useDraftFormatBlueprints,
  type DraftFormatBlueprintRow,
  type MaindeckBlueprint,
  type MetricRange,
  type PairOverIndexItem,
} from '../../queries/useDraftFormatBlueprints'
import { ManaIcons, Tooltip } from '../Common'

interface DraftFormatsBlueprintPopupProps {
  activeSet: string
  onClose: () => void
}

type ViewTab = 'all' | 'focus'
type ScatterYAxis = 'cmc12' | 'wheelPlayables' | 'offColorSignalTakeRate' | 'p2p3BombTakeRate'
type TableSortKey =
  | 'release'
  | 'cmc12'
  | 'creatures'
  | 'removals'
  | 'fixers'
  | 'trueSplashRate'
  | 'wheelPlayables'
  | 'offColorSignalTakeRate'
  | 'p2p3BombTakeRate'
  | 'lockP8'

const fmtSigned = (v: number, digits = 1) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`

const HelpTip: React.FC<{ label: string; text: React.ReactNode; size?: number }> = ({
  label,
  text,
  size = 12,
}) => (
  <Tooltip
    tapToOpen
    content={
      <div className="max-w-[250px] text-[11px] font-normal normal-case tracking-normal leading-relaxed text-left">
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

const SCATTER_Y_META: Record<
  ScatterYAxis,
  {
    pill: string
    label: string
    unit: string
    digits: number
    lowTag: string
    highTag: string
    getter: (f: DraftFormatBlueprintRow) => number | null
  }
> = {
  cmc12: {
    pill: 'Format Speed',
    label: 'Early Plays (CMC ≤ 2)',
    unit: '',
    digits: 2,
    lowTag: 'Slower Curve',
    highTag: 'Fast Curve',
    getter: (f) => f.metrics.top.maindeck.cmc12,
  },
  wheelPlayables: {
    pill: 'Pack Depth',
    label: 'Wheel Playables (P9–12)',
    unit: '',
    digits: 2,
    lowTag: 'Shallow Packs',
    highTag: 'Deep Packs',
    getter: (f) => f.metrics.top.wheelPlayables,
  },
  offColorSignalTakeRate: {
    pill: 'Off-Col Signals',
    label: 'Off-Color Signal Take %',
    unit: '%',
    digits: 1,
    lowTag: 'Stay-in-Lane',
    highTag: 'Signal-Driven',
    getter: (f) => f.metrics.top.offColorSignalTakeRate,
  },
  p2p3BombTakeRate: {
    pill: 'P2/P3 Bombs',
    label: 'Off-Color Bomb Take %',
    unit: '%',
    digits: 1,
    lowTag: 'Lane Discipline',
    highTag: 'Bomb-Driven',
    getter: (f) => f.metrics.top.p2p3BombTakeRate,
  },
}

// ---------------------------------------------------------------------------
// 1. Dot-on-Range Positioning Gauge (Format Focus Hero Strip)
// ---------------------------------------------------------------------------
const RangePositionCard: React.FC<{
  title: string
  help: React.ReactNode
  value: number | null
  range: MetricRange | null
  unit?: string
  digits?: number
  accentColor?: 'emerald' | 'cyan' | 'amber' | 'indigo'
  subline?: string
}> = ({ title, help, value, range, unit = '%', digits = 1, accentColor = 'emerald', subline }) => {
  const hasVal = value != null && Number.isFinite(value)
  const avg = range?.avg ?? (value ?? 0)
  const min = range?.min ?? (value ?? 0)
  const max = range?.max ?? (value ?? 0)
  const span = Math.max(0.001, max - min)
  const pctVal = hasVal ? Math.max(4, Math.min(96, (((value as number) - min) / span) * 100)) : 50
  const pctAvg = Math.max(4, Math.min(96, ((avg - min) / span) * 100))
  const delta = hasVal ? (value as number) - avg : null

  const dotCls =
    accentColor === 'cyan'
      ? 'bg-cyan-400 ring-cyan-400/30 shadow-cyan-500/40'
      : accentColor === 'amber'
        ? 'bg-amber-400 ring-amber-400/30 shadow-amber-500/40'
        : accentColor === 'indigo'
          ? 'bg-indigo-400 ring-indigo-400/30 shadow-indigo-500/40'
          : 'bg-emerald-400 ring-emerald-400/30 shadow-emerald-500/40'

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 flex flex-col justify-between gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 truncate">{title}</span>
          <HelpTip label={title} text={help} />
        </div>
        {delta != null && (
          <span
            className={`text-[11px] font-bold tabular-nums shrink-0 ${
              Math.abs(delta) < (digits === 2 ? 0.12 : 0.8)
                ? 'text-slate-400'
                : delta > 0
                  ? 'text-emerald-300'
                  : 'text-amber-300'
            }`}
          >
            {fmtSigned(delta, digits)}
            {unit === '%' ? ' pts' : unit}
          </span>
        )}
      </div>

      <div>
        <div className="text-2xl font-black text-white tabular-nums leading-none">
          {hasVal ? `${(value as number).toFixed(digits)}${unit}` : '—'}
        </div>
        {subline && <div className="text-[11px] text-slate-400 mt-1 truncate">{subline}</div>}
      </div>

      {range && (
        <div className="space-y-1.5 pt-1">
          <div className="relative h-2 rounded-full bg-slate-800/90">
            {hasVal && (
              <div
                className="absolute top-0 bottom-0 rounded-full bg-slate-600/50"
                style={{
                  left: `${Math.min(pctAvg, pctVal)}%`,
                  width: `${Math.max(2, Math.abs(pctVal - pctAvg))}%`,
                }}
              />
            )}
            <div
              className="absolute -top-1 -bottom-1 w-0.5 bg-slate-300/85 rounded-full"
              style={{ left: `${pctAvg}%` }}
              title={`Multi-set avg: ${avg.toFixed(digits)}${unit}`}
            />
            {hasVal && (
              <div
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full ring-4 shadow-lg ${dotCls}`}
                style={{ left: `${pctVal}%` }}
              />
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
            <span>
              {range.minSet} {min.toFixed(digits)}
              {unit}
            </span>
            <span className="text-slate-400">
              avg {avg.toFixed(digits)}
              {unit}
            </span>
            <span>
              {range.maxSet} {max.toFixed(digits)}
              {unit}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2. Shared Mirror Card Left: Maindeck Blueprint (Curve + Composition)
//    Used identically in BOTH All Formats and Format Focus!
// ---------------------------------------------------------------------------
const MaindeckBlueprintCard: React.FC<{
  title: string
  subtitle: string
  maindeck: MaindeckBlueprint
  refMaindeck?: MaindeckBlueprint | null
  nSets: number
}> = ({ title, subtitle, maindeck, refMaindeck = null, nSets }) => {
  const curveCols = [
    { key: 'cmc12' as const, label: 'CMC ≤2', val: maindeck.cmc12, ref: refMaindeck?.cmc12 ?? null },
    { key: 'cmc3' as const, label: 'CMC 3', val: maindeck.cmc3, ref: refMaindeck?.cmc3 ?? null },
    { key: 'cmc4' as const, label: 'CMC 4', val: maindeck.cmc4, ref: refMaindeck?.cmc4 ?? null },
    { key: 'cmc5p' as const, label: 'CMC 5+', val: maindeck.cmc5p, ref: refMaindeck?.cmc5p ?? null },
  ]
  const maxCurve = Math.max(12, ...curveCols.map((c) => Math.max(c.val, c.ref ?? 0)))

  const anatomyBars = [
    {
      label: 'Creatures / Deck',
      help: 'Average number of creature spells in Top ≥60% WR 40-card maindecks. Shows creature-heavy vs spells-matter formats (e.g. SOS 9.0 vs ECL 15.4).',
      val: maindeck.creatures,
      ref: refMaindeck?.creatures ?? null,
      max: 18,
      digits: 1,
      barCls: 'from-emerald-500 to-teal-400',
    },
    {
      label: 'Removals / Deck',
      help: 'Average non-land removal spells (destroy, exile, damage, fight, bounce, pacifism) using unified rules across all sets.',
      val: maindeck.removals,
      ref: refMaindeck?.removals ?? null,
      max: 7.5,
      digits: 2,
      barCls: 'from-rose-500 to-amber-400',
    },
    {
      label: 'Mana Fixers / Deck',
      help: 'Average mana fixers (dual/5c lands, multi-color mana producers, land search & landcyclers) played in maindeck.',
      val: maindeck.fixers,
      ref: refMaindeck?.fixers ?? null,
      max: 6,
      digits: 2,
      barCls: 'from-indigo-500 to-cyan-400',
    },
    {
      label: 'On-Color Hybrids / Deck',
      help: 'Average hybrid spells (e.g. {W/U}, {B/G}) castable strictly within the deck’s top-2 colors — separated cleanly from True Splash %.',
      val: maindeck.hybridOnColor,
      ref: refMaindeck?.hybridOnColor ?? null,
      max: 4.5,
      digits: 1,
      barCls: 'from-violet-500 to-fuchsia-400',
    },
  ]

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">{title}</h4>
            <HelpTip
              label={title}
              size={13}
              text={
                <>
                  Exact maindeck spell curve and composition of Top ≥60% WR drafters (0-3 → 7-2, ~2,400 Top runs per set).
                  {refMaindeck && ` White ticks mark the ${nSets}-set average.`}
                </>
              }
            />
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
        </div>
      </div>

      {/* Visual 4-bucket Mana Curve */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3 space-y-2">
        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
          <div className="flex items-center gap-1.5">
            <span>Spell Curve (Non-Lands)</span>
            <HelpTip
              label="Spell Curve"
              size={11}
              text="Average count of non-land maindeck spells by mana value bucket (CMC ≤2, 3, 4, 5+) in Top ≥60% WR decks."
            />
          </div>
          {refMaindeck && <span className="text-slate-500 font-normal normal-case">Tick = {nSets}-set avg</span>}
        </div>
        <div className="grid grid-cols-4 gap-2.5 items-end pt-2">
          {curveCols.map((c) => {
            const hPct = Math.max(8, Math.min(100, (c.val / maxCurve) * 100))
            const refPct = c.ref != null ? Math.max(6, Math.min(100, (c.ref / maxCurve) * 100)) : null
            const diff = c.ref != null ? c.val - c.ref : null
            return (
              <div key={c.key} className="flex flex-col items-center gap-1">
                <span className="text-xs font-black text-white tabular-nums">{c.val.toFixed(1)}</span>
                <div className="relative w-full h-16 rounded-lg bg-slate-900/90 border border-slate-800/80 flex items-end overflow-hidden">
                  <div
                    className="w-full rounded-t-md bg-gradient-to-t from-emerald-600/80 to-cyan-400/90 transition-all"
                    style={{ height: `${hPct}%` }}
                  />
                  {refPct != null && (
                    <div
                      className="absolute left-0 right-0 h-0.5 bg-white/85 shadow"
                      style={{ bottom: `${refPct}%` }}
                      title={`${nSets}-set avg: ${c.ref?.toFixed(1)}`}
                    />
                  )}
                </div>
                <span className="text-[10px] font-mono text-slate-400">{c.label}</span>
                {diff != null && (
                  <span
                    className={`text-[9px] font-mono font-bold tabular-nums ${
                      Math.abs(diff) < 0.25 ? 'text-slate-500' : diff > 0 ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {fmtSigned(diff, 1)}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* 4 Composition Bars */}
      <div className="space-y-3">
        {anatomyBars.map((b) => {
          const pct = Math.min(100, (b.val / b.max) * 100)
          const refPct = b.ref != null ? Math.min(100, (b.ref / b.max) * 100) : null
          const diff = b.ref != null ? b.val - b.ref : null
          return (
            <div key={b.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-slate-200 font-semibold truncate">{b.label}</span>
                  <HelpTip label={b.label} size={11} text={b.help} />
                </div>
                <div className="flex items-center gap-2 tabular-nums shrink-0">
                  <span className="font-black text-white">{b.val.toFixed(b.digits)}</span>
                  {diff != null && b.ref != null && (
                    <span
                      className={`text-[10px] font-bold ${
                        Math.abs(diff) < 0.2 ? 'text-slate-500' : diff > 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      ({fmtSigned(diff, b.digits)} vs {b.ref.toFixed(b.digits)})
                    </span>
                  )}
                </div>
              </div>
              <div className="relative h-2 rounded-full bg-slate-950/90 border border-slate-800/80">
                <div
                  className={`h-full rounded-full bg-gradient-to-r ${b.barCls}`}
                  style={{ width: `${pct}%` }}
                />
                {refPct != null && (
                  <div
                    className="absolute -top-1 -bottom-1 w-0.5 bg-white/85 rounded-full"
                    style={{ left: `${refPct}%` }}
                    title={`${nSets}-set avg: ${b.ref?.toFixed(b.digits)}`}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. Shared Mirror Card Right: Top vs Field Draft Edges (Real Skill Levers!)
//    Used identically in BOTH All Formats and Format Focus!
// ---------------------------------------------------------------------------
const TopVsFieldEdgesCard: React.FC<{
  title: string
  subtitle: string
  topOffSig: number
  avgOffSig: number
  cardEvalWrDelta: number
  refCardEvalDelta?: number | null
  bombTakeRate: number | null
  bombPlayRate: number | null
  refBombTakeRate?: number | null
  topWheelMd: number
  avgWheelMd: number
}> = ({
  title,
  subtitle,
  topOffSig,
  avgOffSig,
  cardEvalWrDelta,
  refCardEvalDelta = null,
  bombTakeRate,
  bombPlayRate,
  refBombTakeRate = null,
  topWheelMd,
  avgWheelMd,
}) => {
  const sigDelta = topOffSig - avgOffSig
  const wheelDelta = topWheelMd - avgWheelMd

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">{title}</h4>
            <HelpTip
              label={title}
              size={13}
              text="The concrete draft-table decisions where Top ≥60% WR players genuinely separate from Average <55% WR players (zero noise, zero vanity stats)."
            />
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2.5 text-[10px] font-bold shrink-0">
          <span className="inline-flex items-center gap-1 text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400" /> Top
          </span>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <span className="w-2 h-2 rounded-full bg-slate-500" /> Avg
          </span>
        </div>
      </div>

      <div className="space-y-4">
        {/* Edge 1: Strictly Off-Color Signal Take (P1P5-8) */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-slate-200 font-semibold truncate">Off-Color Signals (P5–8)</span>
              <HelpTip
                label="Off-Color Signal Take"
                size={11}
                text="Strictly filtered to strong cards (≥+1.5 pts WR) passing ≥1.5 picks past ALSA OUTSIDE your P1P1–4 colors. Measures real lane-reading, not just taking on-color sleepers."
              />
            </div>
            <div className="flex items-center gap-2 tabular-nums shrink-0">
              <span className="text-[11px] text-slate-400">
                <strong className="text-white">{topOffSig.toFixed(1)}%</strong> vs {avgOffSig.toFixed(1)}%
              </span>
              <span className="text-[11px] font-black text-emerald-300">{fmtSigned(sigDelta, 1)} pts</span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="h-2 rounded-full bg-slate-950/90 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                style={{ width: `${Math.min(100, (topOffSig / 32) * 100)}%` }}
              />
            </div>
            <div className="h-1.5 rounded-full bg-slate-950/90 overflow-hidden">
              <div
                className="h-full rounded-full bg-slate-500/80"
                style={{ width: `${Math.min(100, (avgOffSig / 32) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Edge 2: Early Card-Eval Edge (P1P1-8 WR Delta) */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-slate-200 font-semibold truncate">Card-Eval Edge (P1–8)</span>
              <HelpTip
                label="Card-Evaluation Edge"
                size={11}
                text="Average GIH Win Rate advantage of Top players' P1P1–P1P8 picks over Average players. Higher values mean the set has steeper card-eval traps that reward format study."
              />
            </div>
            <div className="flex items-center gap-2 tabular-nums shrink-0">
              <span className="text-xs font-black text-cyan-300">+{cardEvalWrDelta.toFixed(2)} pts WR</span>
              {refCardEvalDelta != null && (
                <span className="text-[10px] text-slate-500">(avg +{refCardEvalDelta.toFixed(2)})</span>
              )}
            </div>
          </div>
          <div className="relative h-2 rounded-full bg-slate-950/90 border border-slate-800/80">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-indigo-400"
              style={{ width: `${Math.min(100, Math.max(6, (cardEvalWrDelta / 1.1) * 100))}%` }}
            />
            {refCardEvalDelta != null && (
              <div
                className="absolute -top-1 -bottom-1 w-0.5 bg-white/85 rounded-full"
                style={{ left: `${Math.min(98, (refCardEvalDelta / 1.1) * 100)}%` }}
              />
            )}
          </div>
        </div>

        {/* Edge 3: P2P1/P3P1 Off-Color Bomb Take & Play (Prince vs Discipline) */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-slate-200 font-semibold truncate">P2/P3 Off-Color Bombs</span>
              <HelpTip
                label="P2/P3 Off-Color Bomb Take"
                size={11}
                text="When a Top player opens a ≥+4.5 pts GIH WR bomb outside their current colors in P2P1 or P3P1, how often they draft it (full bar) and actually play it in maindeck (bright fill). High = bomb-driven Prince format; low = stay disciplined."
              />
            </div>
            <div className="flex items-center gap-2 tabular-nums shrink-0">
              {bombTakeRate != null ? (
                <>
                  <span className="font-black text-amber-300">{bombTakeRate.toFixed(1)}%</span>
                  {bombPlayRate != null && (
                    <span className="text-[10px] text-slate-400">({bombPlayRate.toFixed(1)}% played)</span>
                  )}
                </>
              ) : (
                <span className="text-slate-500">—</span>
              )}
            </div>
          </div>
          {bombTakeRate != null && (
            <div className="relative h-2.5 rounded-full bg-slate-950/90 border border-slate-800/80">
              <div
                className="h-full rounded-full bg-amber-500/35"
                style={{ width: `${Math.min(100, (bombTakeRate / 35) * 100)}%` }}
              />
              {bombPlayRate != null && (
                <div
                  className="absolute top-0 bottom-0 left-0 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400"
                  style={{ width: `${Math.min(100, (bombPlayRate / 35) * 100)}%` }}
                />
              )}
              {refBombTakeRate != null && (
                <div
                  className="absolute -top-1 -bottom-1 w-0.5 bg-white/85 rounded-full"
                  style={{ left: `${Math.min(98, (refBombTakeRate / 35) * 100)}%` }}
                  title={`10-set avg take: ${refBombTakeRate.toFixed(1)}%`}
                />
              )}
            </div>
          )}
        </div>

        {/* Edge 4: Wheel Maindeck Conversion (P1P9-P1P12) */}
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-slate-200 font-semibold truncate">Wheel Play Rate (P9–12)</span>
              <HelpTip
                label="Wheel Maindeck Rate"
                size={11}
                text="Percentage of Pack 1 Pick 9–12 cards that actually make the final 40-card maindeck — measures how well players find open lanes and extract value from late wheels."
              />
            </div>
            <div className="flex items-center gap-2 tabular-nums shrink-0">
              <span className="text-[11px] text-slate-400">
                <strong className="text-white">{topWheelMd.toFixed(1)}%</strong> vs {avgWheelMd.toFixed(1)}%
              </span>
              <span
                className={`text-[11px] font-black ${
                  wheelDelta >= 0.5 ? 'text-emerald-300' : wheelDelta <= -0.5 ? 'text-amber-300' : 'text-slate-400'
                }`}
              >
                {fmtSigned(wheelDelta, 1)} pts
              </span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="h-2 rounded-full bg-slate-950/90 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400"
                style={{ width: `${Math.min(100, (topWheelMd / 65) * 100)}%` }}
              />
            </div>
            <div className="h-1.5 rounded-full bg-slate-950/90 overflow-hidden">
              <div
                className="h-full rounded-full bg-slate-500/80"
                style={{ width: `${Math.min(100, (avgWheelMd / 65) * 100)}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 4. Interactive Format Landscape (SVG Scatter Plot — All 10 Sets Always!)
// ---------------------------------------------------------------------------
const FormatLandscapeChart: React.FC<{
  formats: DraftFormatBlueprintRow[]
  activeSet: string
  yAxis: ScatterYAxis
  onChangeYAxis: (y: ScatterYAxis) => void
  onSelectSet: (setCode: string) => void
}> = ({ formats, activeSet, yAxis, onChangeYAxis, onSelectSet }) => {
  const [hoveredCode, setHoveredCode] = useState<string | null>(null)
  const meta = SCATTER_Y_META[yAxis]

  const W = 600
  const H = 285
  const padL = 46
  const padR = 24
  const padT = 26
  const padB = 38
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const points = useMemo(() => {
    const raw = formats
      .map((f) => ({
        setCode: f.setCode,
        setName: f.setName,
        x: f.metrics.top.trueSplashRate,
        y: meta.getter(f),
      }))
      .filter((p): p is { setCode: string; setName: string; x: number; y: number } => p.y != null && Number.isFinite(p.y))

    const xs = raw.map((p) => p.x)
    const ys = raw.map((p) => p.y)
    const xAvg = xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length)
    const yAvg = ys.reduce((s, v) => s + v, 0) / Math.max(1, ys.length)

    const xSpread = Math.max(10, Math.max(...xs) - Math.min(...xs))
    const ySpread = Math.max(meta.unit === '%' ? 4 : 1.0, Math.max(...ys) - Math.min(...ys))
    const xMin = Math.max(0, Math.floor((Math.min(...xs) - xSpread * 0.14) / 5) * 5)
    const xMax = Math.min(100, Math.ceil((Math.max(...xs) + xSpread * 0.14) / 5) * 5)
    const yStep = meta.unit === '%' ? 2 : 0.5
    const yMin = Math.max(0, Math.floor((Math.min(...ys) - ySpread * 0.18) / yStep) * yStep)
    const yMax = Math.ceil((Math.max(...ys) + ySpread * 0.18) / yStep) * yStep

    const sx = (v: number) => padL + ((v - xMin) / Math.max(0.01, xMax - xMin)) * plotW
    const sy = (v: number) => padT + plotH - ((v - yMin) / Math.max(0.01, yMax - yMin)) * plotH

    const CANDIDATES: Array<[number, number]> = [
      [0, -12],
      [0, 17],
      [-22, 4],
      [22, 4],
      [-18, -12],
      [18, -12],
      [-18, 17],
      [18, 17],
    ]
    const positioned = raw.map((p) => ({
      ...p,
      cx: sx(p.x),
      cy: sy(p.y),
      dx: 0,
      dy: -12,
    }))

    const placedLabels: Array<{ lx: number; ly: number }> = []
    for (let i = 0; i < positioned.length; i++) {
      const p = positioned[i]
      let best: [number, number] = [0, -12]
      let bestCost = Infinity
      for (const [cdx, cdy] of CANDIDATES) {
        const lx = p.cx + cdx
        const ly = p.cy + cdy
        let cost = 0
        if (ly < padT + 11 || ly > H - padB - 4 || lx < padL + 16 || lx > W - padR - 16) cost += 500
        for (let k = 0; k < positioned.length; k++) {
          if (k === i) continue
          const dDot = Math.hypot(lx - positioned[k].cx, ly - 4 - positioned[k].cy)
          if (dDot < 20) cost += (20 - dDot) * 25
        }
        for (const pl of placedLabels) {
          const dxL = Math.abs(lx - pl.lx)
          const dyL = Math.abs(ly - pl.ly)
          if (dxL < 34 && dyL < 14) cost += (34 - dxL) * 18 + (14 - dyL) * 30
        }
        cost += Math.abs(cdx) * 0.2 + (cdy > 0 ? 1.5 : 0)
        if (cost < bestCost) {
          bestCost = cost
          best = [cdx, cdy]
        }
      }
      p.dx = best[0]
      p.dy = best[1]
      placedLabels.push({ lx: p.cx + p.dx, ly: p.cy + p.dy })
    }

    return { positioned, xMin, xMax, yMin, yMax, xAvg, yAvg, sx, sy }
  }, [formats, meta, plotW, plotH])

  const hovered = points.positioned.find((p) => p.setCode === hoveredCode) ?? null
  const xTicks = [points.xMin, Math.round((points.xMin + points.xMax) / 2), points.xMax]
  const yTicks = [points.yMin, Math.round(((points.yMin + points.yMax) / 2) * 10) / 10, points.yMax]

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">
              Format Landscape ({points.positioned.length} Sets)
            </h4>
            <HelpTip
              label="Format Landscape"
              size={13}
              text={
                <>
                  Each dot plots one Premier Draft format (Top ≥60% WR players across 0-3 → 7-2 runs).{' '}
                  <strong>X-axis:</strong> True Splash % (hybrid cards castable on-color excluded).{' '}
                  <strong>Y-axis:</strong> switch between Format Speed, Pack Depth, Off-Color Signals, or P2/P3 Bombs. Click any dot to open its Format Focus.
                </>
              }
            />
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {hovered ? (
              <span className="text-slate-200">
                <strong className="text-emerald-300">{hovered.setCode}</strong> ({hovered.setName}) · True Splash{' '}
                <strong className="font-mono">{hovered.x.toFixed(1)}%</strong> · {meta.label}{' '}
                <strong className="font-mono">
                  {hovered.y.toFixed(meta.digits)}
                  {meta.unit}
                </strong>{' '}
                · Click to inspect
              </span>
            ) : (
              'True Splash % (X) vs Format DNA (Y) — click any set to open its Format Focus'
            )}
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-800 bg-slate-950/80 p-0.5 self-start sm:self-auto shrink-0 gap-0.5">
          {(['cmc12', 'wheelPlayables', 'offColorSignalTakeRate', 'p2p3BombTakeRate'] as ScatterYAxis[]).map(
            (axis) => (
              <button
                key={axis}
                type="button"
                onClick={() => onChangeYAxis(axis)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${
                  yAxis === axis
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {SCATTER_Y_META[axis].pill}
              </button>
            ),
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto rounded-xl bg-slate-950/60 border border-slate-800/70 p-2">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full min-w-[440px] sm:min-w-0 h-auto select-none"
          role="img"
          aria-label="Draft format landscape scatter chart"
        >
          {yTicks.map((yt) => (
            <g key={`y-${yt}`}>
              <line x1={padL} x2={W - padR} y1={points.sy(yt)} y2={points.sy(yt)} stroke="#1e293b" strokeWidth="1" />
              <text
                x={padL - 8}
                y={points.sy(yt) + 3.5}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                {yt}
                {meta.unit}
              </text>
            </g>
          ))}
          {xTicks.map((xt) => (
            <g key={`x-${xt}`}>
              <line x1={points.sx(xt)} x2={points.sx(xt)} y1={padT} y2={H - padB} stroke="#1e293b" strokeWidth="1" />
              <text
                x={points.sx(xt)}
                y={H - padB + 15}
                textAnchor="middle"
                fill="#64748b"
                fontSize="10"
                fontFamily="monospace"
              >
                {xt}%
              </text>
            </g>
          ))}

          <line
            x1={points.sx(points.xAvg)}
            x2={points.sx(points.xAvg)}
            y1={padT}
            y2={H - padB}
            stroke="#475569"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          <line
            x1={padL}
            x2={W - padR}
            y1={points.sy(points.yAvg)}
            y2={points.sy(points.yAvg)}
            stroke="#475569"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />

          <text x={padL + 6} y={padT + 12} fill="#475569" fontSize="9.5" fontWeight="700">
            Strict 2c · {meta.highTag}
          </text>
          <text x={W - padR - 6} y={padT + 12} textAnchor="end" fill="#475569" fontSize="9.5" fontWeight="700">
            Splashy · {meta.highTag}
          </text>
          <text x={padL + 6} y={H - padB - 6} fill="#475569" fontSize="9.5" fontWeight="700">
            Strict 2c · {meta.lowTag}
          </text>
          <text x={W - padR - 6} y={H - padB - 6} textAnchor="end" fill="#475569" fontSize="9.5" fontWeight="700">
            Splashy · {meta.lowTag}
          </text>

          <text x={padL + plotW / 2} y={H - 6} textAnchor="middle" fill="#64748b" fontSize="10" fontWeight="700">
            True Splash % (non-hybrid 3rd color required in maindeck) →
          </text>

          {points.positioned.map((p) => {
            const isActive = p.setCode === activeSet
            const isHov = p.setCode === hoveredCode
            return (
              <g
                key={p.setCode}
                className="cursor-pointer focus:outline-none"
                tabIndex={0}
                role="button"
                aria-label={`${p.setCode}: True Splash ${p.x.toFixed(1)}%, ${meta.label} ${p.y.toFixed(meta.digits)}${meta.unit}`}
                onMouseEnter={() => setHoveredCode(p.setCode)}
                onMouseLeave={() => setHoveredCode(null)}
                onFocus={() => setHoveredCode(p.setCode)}
                onBlur={() => setHoveredCode(null)}
                onClick={() => onSelectSet(p.setCode)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectSet(p.setCode)
                  }
                }}
              >
                {(isActive || isHov) && (
                  <circle
                    cx={p.cx}
                    cy={p.cy}
                    r={isActive ? 14 : 12}
                    fill={isActive ? 'rgba(16,185,129,0.22)' : 'rgba(56,189,248,0.20)'}
                  />
                )}
                <circle
                  cx={p.cx}
                  cy={p.cy}
                  r={isActive ? 6.5 : isHov ? 6 : 5}
                  fill={isActive ? '#34d399' : isHov ? '#38bdf8' : '#818cf8'}
                  stroke="#020617"
                  strokeWidth="1.8"
                />
                <text
                  x={p.cx + p.dx}
                  y={p.cy + p.dy}
                  textAnchor="middle"
                  fill={isActive ? '#6ee7b7' : isHov ? '#e0f2fe' : '#cbd5e1'}
                  fontSize={isActive || isHov ? '12' : '11'}
                  fontWeight={isActive || isHov ? '800' : '700'}
                >
                  {p.setCode}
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
// 5. Pack 1 Commitment Curve (Hybrid-Aware: Top + Avg + Cross-Set Overlay)
// ---------------------------------------------------------------------------
const Pack1LockCurveChart: React.FC<{
  focus: DraftFormatBlueprintRow
  avgTopCurve: number[]
  allFormats: DraftFormatBlueprintRow[]
  compareCode: string
  onChangeCompare: (code: string) => void
}> = ({ focus, avgTopCurve, allFormats, compareCode, onChangeCompare }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const focusTop = focus.metrics.top.lockCurveP1P8
  const focusAvg = focus.metrics.avg.lockCurveP1P8
  const compareFormat = compareCode === '__AVG__' ? null : allFormats.find((f) => f.setCode === compareCode) ?? null
  const refCurve = compareFormat ? compareFormat.metrics.top.lockCurveP1P8 : avgTopCurve
  const refLabel = compareFormat ? `${compareFormat.setCode} Top` : `${allFormats.length}-set Top avg`

  const W = 520
  const H = 200
  const padL = 40
  const padR = 16
  const padT = 18
  const padB = 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const allVals = [...focusTop, ...focusAvg, ...refCurve].filter((v) => Number.isFinite(v))
  const rawMin = allVals.length ? Math.min(...allVals) : 68
  const rawMax = allVals.length ? Math.max(...allVals) : 95
  const yMin = Math.max(40, Math.floor((rawMin - 4) / 5) * 5)
  const yMax = Math.min(100, Math.ceil((rawMax + 3) / 5) * 5)

  const xOf = (i: number) => padL + (i / 7) * plotW
  const yOf = (v: number) => padT + plotH - ((v - yMin) / Math.max(5, yMax - yMin)) * plotH

  const topPts = focusTop.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ')
  const avgPts = focusAvg.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ')
  const refPts = refCurve.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ')
  const areaPath =
    focusTop.length === 8
      ? `M ${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
        focusTop.map((v, i) => `L ${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ') +
        ` L ${xOf(7).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : ''

  const yTicks = [yMin, Math.round((yMin + yMax) / 2), yMax]
  const activeIdx = hoverIdx ?? 5
  const topVal = focusTop[activeIdx] ?? 0
  const avgVal = focusAvg[activeIdx] ?? 0
  const refVal = refCurve[activeIdx] ?? 0

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 flex flex-col justify-between gap-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <h4 className="text-xs font-black uppercase tracking-wider text-white">
              Pack 1 Lock Curve (P1 → P8)
            </h4>
            <HelpTip
              label="Pack 1 Lock Curve"
              size={13}
              text="Hybrid-aware share of Pack 1 non-land spells castable in the drafter's final top-2 colors. Notice how Average players (amber) often lock earlier in P1P1–P1P5 than Top players (emerald), who stay slightly more open before locking cleanly by P1P7–8."
            />
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            <strong className="text-white">P1P{activeIdx + 1}:</strong>{' '}
            <strong className="text-emerald-300 font-mono">{topVal.toFixed(1)}%</strong> Top ·{' '}
            <strong className="text-amber-300 font-mono">{avgVal.toFixed(1)}%</strong> Avg ·{' '}
            <span className="text-slate-300 font-mono">{refVal.toFixed(1)}%</span> ({refLabel})
          </p>
        </div>

        <select
          aria-label="Compare Pack 1 curve against another format"
          value={compareCode}
          onChange={(e) => onChangeCompare(e.target.value)}
          className="bg-slate-950 border border-slate-700/80 text-slate-200 text-[11px] font-bold rounded-lg px-2 py-1 focus:outline-none focus:border-emerald-400 cursor-pointer self-start sm:self-auto"
        >
          <option value="__AVG__">vs {allFormats.length}-set avg</option>
          {allFormats
            .filter((f) => f.setCode !== focus.setCode)
            .map((f) => (
              <option key={f.setCode} value={f.setCode}>
                vs {f.setCode}
              </option>
            ))}
        </select>
      </div>

      <div className="rounded-xl bg-slate-950/60 border border-slate-800/70 p-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
          <defs>
            <linearGradient id="lockAreaV2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
            </linearGradient>
          </defs>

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
                {yt}%
              </text>
            </g>
          ))}

          <line
            x1={xOf(activeIdx)}
            x2={xOf(activeIdx)}
            y1={padT}
            y2={padT + plotH}
            stroke="#334155"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {areaPath && <path d={areaPath} fill="url(#lockAreaV2)" />}

          {/* Cross-set dashed reference */}
          <polyline fill="none" stroke="#64748b" strokeWidth="1.6" strokeDasharray="4 4" points={refPts} />

          {/* Average players curve on this set */}
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeOpacity="0.75" points={avgPts} />

          {/* Top players curve on this set */}
          <polyline
            fill="none"
            stroke="#34d399"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={topPts}
          />

          {focusTop.map((v, i) => {
            const cx = xOf(i)
            const cy = yOf(v)
            const isSel = i === activeIdx
            return (
              <g
                key={i}
                className="cursor-pointer focus:outline-none"
                tabIndex={0}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => setHoverIdx(i)}
                onFocus={() => setHoverIdx(i)}
              >
                <rect x={cx - 22} y={padT} width={44} height={plotH + 22} fill="transparent" />
                {isSel && <circle cx={cx} cy={cy} r={8.5} fill="rgba(52,211,153,0.22)" />}
                <circle cx={cx} cy={yOf(focusAvg[i] ?? v)} r={isSel ? 3.2 : 2} fill="#f59e0b" />
                <circle cx={cx} cy={cy} r={isSel ? 4.5 : 3} fill="#34d399" stroke="#020617" strokeWidth="1.5" />
                <text
                  x={cx}
                  y={H - 7}
                  textAnchor="middle"
                  fill={isSel ? '#6ee7b7' : '#64748b'}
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

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
        <div className="flex flex-wrap items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5 text-emerald-300 font-bold">
            <span className="w-3 h-0.5 bg-emerald-400 rounded-full" /> {focus.setCode} Top
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300 font-bold">
            <span className="w-3 h-0.5 bg-amber-400 rounded-full" /> {focus.setCode} Avg
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-400 font-bold">
            <span className="w-3 border-t-2 border-dashed border-slate-500" /> {refLabel}
          </span>
        </div>
        <span>Hover/tap P1–P8</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 6. Top-Player Archetype Over-Indexing Card (Format Focus)
// ---------------------------------------------------------------------------
const PairOverIndexCard: React.FC<{
  setCode: string
  pairs: PairOverIndexItem[]
}> = ({ setCode, pairs }) => {
  const activePairs = pairs.filter((p) => p.topShare >= 1.0 || p.avgShare >= 1.0)
  const top3 = activePairs.slice(0, 3)
  const bottom3 = [...activePairs].reverse().slice(0, 3).reverse()
  const shown = [
    ...top3,
    ...bottom3.filter((b) => !top3.some((t) => t.pair === b.pair)),
  ]
  const maxAbs = Math.max(4, ...shown.map((p) => Math.abs(p.delta)))

  return (
    <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-4 sm:p-5 flex flex-col justify-between gap-3">
      <div>
        <div className="flex items-center gap-1.5">
          <h4 className="text-xs font-black uppercase tracking-wider text-white">
            Top-Player Pair Shifts
          </h4>
          <HelpTip
            label="Top-Player Pair Shifts"
            size={13}
            text={`Difference in main color-pair metagame share between Top (≥60% WR) and Average (<55% WR) drafters in ${setCode}. Positive (emerald) = pairs winning drafters draft significantly more than the field; negative (rose) = pairs they avoid.`}
          />
        </div>
        <p className="text-[11px] text-slate-400 mt-0.5">
          Most over- vs under-drafted pairs by Top players in {setCode}
        </p>
      </div>

      <div className="space-y-2.5">
        {shown.map((p) => {
          const pos = p.delta >= 0
          const barW = Math.max(3, Math.min(48, (Math.abs(p.delta) / maxAbs) * 48))
          return (
            <div key={p.pair} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <ManaIcons colors={p.pair} size="sm" />
                  <span className="font-mono font-bold text-slate-200">{p.pair}</span>
                  <span className="text-[10px] text-slate-500 tabular-nums">
                    {p.topShare.toFixed(1)}% vs {p.avgShare.toFixed(1)}%
                  </span>
                </div>
                <span
                  className={`font-mono text-xs font-black tabular-nums ${
                    pos ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {fmtSigned(p.delta, 1)}%
                </span>
              </div>
              <div className="relative h-2 rounded-full bg-slate-950/90 border border-slate-800/80 overflow-hidden">
                <div className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-600/80" />
                <div
                  className={`absolute top-0.5 bottom-0.5 rounded-full ${
                    pos ? 'bg-emerald-400' : 'bg-rose-400/90'
                  }`}
                  style={
                    pos
                      ? { left: '50%', width: `${barW}%` }
                      : { right: '50%', width: `${barW}%` }
                  }
                />
              </div>
            </div>
          )
        })}
      </div>

      <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-[10px] text-slate-500">
        <span>← Avoided by Top</span>
        <span>Over-drafted by Top →</span>
      </div>
    </div>
  )
}

// ===========================================================================
// MAIN POPUP COMPONENT (100% SYMMETRIC V2)
// ===========================================================================
export const DraftFormatsBlueprintPopup: React.FC<DraftFormatsBlueprintPopupProps> = ({
  activeSet,
  onClose,
}) => {
  const { data, isLoading, isError } = useDraftFormatBlueprints('PremierDraft', true)
  const [tab, setTab] = useState<ViewTab>('all')
  const [focusCode, setFocusCode] = useState<string>(activeSet)
  const [scatterY, setScatterY] = useState<ScatterYAxis>('cmc12')
  const [compareCode, setCompareCode] = useState<string>('__AVG__')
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

  useEffect(() => {
    if (compareCode === focusCode) setCompareCode('__AVG__')
  }, [focusCode, compareCode])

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

  const getSortVal = (f: DraftFormatBlueprintRow, key: TableSortKey): number | null => {
    const t = f.metrics.top
    switch (key) {
      case 'cmc12':
        return t.maindeck.cmc12
      case 'creatures':
        return t.maindeck.creatures
      case 'removals':
        return t.maindeck.removals
      case 'fixers':
        return t.maindeck.fixers
      case 'trueSplashRate':
        return t.trueSplashRate
      case 'wheelPlayables':
        return t.wheelPlayables
      case 'offColorSignalTakeRate':
        return t.offColorSignalTakeRate
      case 'p2p3BombTakeRate':
        return t.p2p3BombTakeRate
      case 'lockP8':
        return t.lockCurveP1P8[7] ?? null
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
  }, [formats, sortKey, sortDir])

  const focusFormat = formats.find((f) => f.setCode === focusCode) ?? formats[0] ?? null
  const avgTop = data?.avgTop ?? null
  const avgAvg = data?.avgAvg ?? null
  const avgEdges = data?.avgEdges ?? null

  const renderSortIcon = (key: TableSortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={11} className="text-slate-600" />
    return sortDir === 'desc' ? (
      <ArrowDown size={11} className="text-emerald-400" />
    ) : (
      <ArrowUp size={11} className="text-emerald-400" />
    )
  }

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
        className="relative w-full max-w-5xl max-h-[90dvh] flex flex-col rounded-3xl border border-slate-700/80 bg-slate-950 shadow-2xl overflow-hidden"
      >
        <div className="pointer-events-none absolute -top-28 -right-28 w-80 h-80 rounded-full bg-emerald-500/10 blur-[100px]" />
        <div className="pointer-events-none absolute -bottom-28 -left-28 w-80 h-80 rounded-full bg-indigo-500/10 blur-[100px]" />

        {/* ── Modal Header ─────────────────────────────────────────────── */}
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-800/90 bg-slate-950 flex-shrink-0 z-20">
          <div className="flex items-center justify-between sm:justify-start gap-3 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Compass size={18} className="text-emerald-400" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-black text-white tracking-tight truncate">
                  Draft Formats Blueprints
                </h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {formats.length > 0 ? (
                    <>
                      <span className="sm:hidden">
                        {formats.length} sets · {(data!.totalDrafts / 1000).toFixed(1)}k runs (0-3 → 7-2)
                      </span>
                      <span className="hidden sm:inline">
                        17Lands Premier Draft dumps · {formats.length} sets · {(data!.totalDrafts / 1000).toFixed(1)}k runs (0-3 → 7-2)
                      </span>
                    </>
                  ) : (
                    '17Lands Premier Draft public datasets'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Draft Formats Blueprints"
              className="sm:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white shrink-0"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
            {formats.length > 0 && (
              <div
                role="tablist"
                aria-label="Blueprint view mode"
                className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto rounded-xl border border-slate-800 bg-slate-900/90 p-1 gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'all'}
                  onClick={() => setTab('all')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    tab === 'all'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Layers size={13} />
                  <span>All Formats</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'focus'}
                  onClick={() => setTab('focus')}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    tab === 'focus'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Target size={13} />
                  <span>Format Focus</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Draft Formats Blueprints"
              className="hidden sm:inline-flex p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors"
            >
              <X size={16} />
            </button>
          </div>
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
                Loading 17Lands format blueprints…
              </p>
            </div>
          ) : isError ? (
            <div className="py-20 text-center space-y-2">
              <p className="text-sm font-bold text-rose-300">Could not load Draft Formats Blueprints.</p>
              <p className="text-xs text-slate-500">Check your connection and retry in a moment.</p>
            </div>
          ) : formats.length === 0 || !avgTop || !avgAvg || !avgEdges ? (
            <div className="py-20 text-center space-y-2 max-w-md mx-auto">
              <Compass size={36} className="text-slate-700 mx-auto" />
              <p className="text-sm font-bold text-slate-300">No published V2 format blueprints yet.</p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Run <code className="text-slate-300">publish_format_blueprints.py</code> to populate{' '}
                <code className="text-slate-300">draft_format_blueprints</code> in Supabase.
              </p>
            </div>
          ) : tab === 'all' ? (
            /* ============================================================
               TAB 1: ALL FORMATS (10-SET BENCHMARK — SYMMETRIC WITH FOCUS)
               ============================================================ */
            <div className="space-y-5 pb-2">
              {!hasActiveSetDump && activeSet && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-400 flex items-center gap-2">
                  <Sparkles size={14} className="text-amber-400 shrink-0" />
                  <span>
                    Public 17Lands draft dump for <strong className="text-slate-200">{activeSet}</strong> isn&apos;t published yet — showing the {formats.length} latest completed Premier Draft formats.
                  </span>
                </div>
              )}

              {/* Pillar 1: 4 Unified Hero KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    title: 'Early Plays (≤2)',
                    value: avgTop.maindeck.cmc12.toFixed(2),
                    sub: `${avgTop.maindeck.creatures.toFixed(1)} crea · ${avgTop.maindeck.removals.toFixed(1)} rem`,
                    accent: 'text-white',
                    help: 'Average number of 1–2 mana non-land spells in Top ≥60% WR maindecks across all 10 formats. Higher = faster early-board pressure.',
                  },
                  {
                    title: 'True Splash %',
                    value: `${avgTop.trueSplashRate.toFixed(1)}%`,
                    sub: `${avgTop.maindeck.fixers.toFixed(2)} fixers · ${avgTop.maindeck.hybridOnColor.toFixed(1)} hybrids`,
                    accent: 'text-indigo-300',
                    help: 'Share of Top decks playing ≥1 non-land spell strictly requiring a 3rd color of mana. Hybrid spells castable in your top-2 colors are excluded (counted separately).',
                  },
                  {
                    title: 'Wheel Depth',
                    value: avgTop.wheelPlayables.toFixed(2),
                    sub: `${avgTop.wheelMdRate.toFixed(1)}% played in deck`,
                    accent: 'text-cyan-300',
                    help: 'Average number of above-replacement cards (GIH WR ≥ format mean) still available in Pack 1 Picks 9–12, plus how often Top players maindeck their late wheels.',
                  },
                  {
                    title: 'Signal Take',
                    value: `${avgTop.offColorSignalTakeRate.toFixed(1)}%`,
                    sub: `${fmtSigned(avgEdges.offColorSignalDelta, 1)} pts vs Avg`,
                    accent: 'text-emerald-300',
                    subHighlight: true,
                    help: 'In P1P5–P1P8, take rate on strong cards (≥+1.5 pts WR) seen ≥1.5 picks past ALSA STRICTLY OUTSIDE the drafter’s P1P1–4 colors. Cleanest lane-reading skill edge.',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.title}
                    className="rounded-2xl border border-slate-800/90 bg-slate-900/65 p-3.5 sm:p-4 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">
                        {kpi.title}
                      </span>
                      <HelpTip label={kpi.title} text={kpi.help} />
                    </div>
                    <div className={`text-2xl sm:text-[26px] font-black tabular-nums leading-none ${kpi.accent}`}>
                      {kpi.value}
                    </div>
                    <div
                      className={`text-[11px] truncate ${
                        kpi.subHighlight ? 'text-emerald-300 font-bold' : 'text-slate-400'
                      }`}
                    >
                      {kpi.sub}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pillar 2: Interactive Format Landscape */}
              <FormatLandscapeChart
                formats={formats}
                activeSet={activeSet}
                yAxis={scatterY}
                onChangeYAxis={setScatterY}
                onSelectSet={openFocusFor}
              />

              {/* Pillars 3 & 4 (Mirrored identically in Format Focus!) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <MaindeckBlueprintCard
                  title={`Maindeck Blueprint (${formats.length}-Set Avg)`}
                  subtitle="Average Top ≥60% WR deck curve & composition across all sets"
                  maindeck={avgTop.maindeck}
                  nSets={formats.length}
                />
                <TopVsFieldEdgesCard
                  title={`Top vs Field Draft Edges (${formats.length}-Set Avg)`}
                  subtitle="Where Top ≥60% WR players beat Average <55% WR pods"
                  topOffSig={avgTop.offColorSignalTakeRate}
                  avgOffSig={avgAvg.offColorSignalTakeRate}
                  cardEvalWrDelta={avgEdges.cardEvalWrDelta}
                  bombTakeRate={avgTop.p2p3BombTakeRate}
                  bombPlayRate={avgTop.p2p3BombPlayRate}
                  topWheelMd={avgTop.wheelMdRate}
                  avgWheelMd={avgAvg.wheelMdRate}
                />
              </div>

              {/* Full Sortable 10-Set Comparison Table */}
              <div className="rounded-2xl border border-slate-800/90 bg-slate-900/65 overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h4 className="text-xs font-black uppercase tracking-wider text-white">
                        All {formats.length} Formats — Complete Top ≥60% WR Matrix
                      </h4>
                      <HelpTip
                        label="All Formats Comparison Table"
                        size={13}
                        text={`Side-by-side comparison of all ${formats.length} Premier Draft public datasets (~2,400 Top runs per set, 0-3 → 7-2). Every pillar metric is included — click any column to sort or any row to open Format Focus.`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Click any column to sort · click any row to open its Format Focus
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[880px]">
                    <thead>
                      <tr className="border-b border-slate-800/90 bg-slate-950/60 text-[10px] font-black uppercase tracking-wider text-slate-400">
                        <th className="sticky left-0 z-10 bg-slate-950 px-4 py-2.5">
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
                            ['cmc12', 'CMC ≤2', 'Average non-land spells costing 1–2 mana in Top maindecks (format speed).'],
                            ['creatures', 'Crea', 'Average creatures played in Top 40-card maindecks.'],
                            ['removals', 'Rem', 'Average non-land removal spells (unified tagger across all sets).'],
                            ['fixers', 'Fix', 'Average mana fixers (dual/5c lands, mana dorks, land search/cyclers).'],
                            ['trueSplashRate', 'Splash', 'True Splash %: decks requiring a 3rd color of mana (on-color hybrids excluded).'],
                            ['wheelPlayables', 'Wheels', 'Average above-replacement playables (GIH WR ≥ format mean) still in P1P9–P1P12.'],
                            ['offColorSignalTakeRate', 'Off-Sig', 'Take rate on strong late signals (P1P5–8) strictly outside P1P1–4 colors.'],
                            ['p2p3BombTakeRate', 'P2/3 Bomb', 'How often Top players take an off-color ≥+4.5 pts WR bomb opened in P2P1/P3P1.'],
                            ['lockP8', 'Lock P8', 'Hybrid-aware % of P1P8 spells matching final top-2 deck colors.'],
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
                        const t = f.metrics.top
                        const md = t.maindeck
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
                              className={`sticky left-0 z-10 px-4 py-2.5 font-bold whitespace-nowrap ${
                                isCur
                                  ? 'bg-slate-900 text-emerald-300'
                                  : 'bg-slate-950/95 group-hover:bg-slate-900 text-white'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <span>{f.setCode}</span>
                                <span className="text-[10px] font-normal text-slate-500 hidden sm:inline truncate max-w-[120px]">
                                  {f.setName}
                                </span>
                              </div>
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums font-bold text-slate-100">
                              {md.cmc12.toFixed(1)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-slate-300">
                              {md.creatures.toFixed(1)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-slate-300">
                              {md.removals.toFixed(1)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-slate-300">
                              {md.fixers.toFixed(2)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums">
                              <div className="inline-flex flex-col items-end gap-1">
                                <span className="font-bold text-indigo-300">{t.trueSplashRate.toFixed(1)}%</span>
                                <div className="w-11 h-1 rounded-full bg-slate-800 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-indigo-400"
                                    style={{ width: `${Math.min(100, t.trueSplashRate)}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums font-semibold text-cyan-300">
                              {t.wheelPlayables.toFixed(2)}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums font-bold text-emerald-300">
                              {t.offColorSignalTakeRate.toFixed(1)}%
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-amber-300 font-semibold">
                              {t.p2p3BombTakeRate != null ? `${t.p2p3BombTakeRate.toFixed(1)}%` : '—'}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-slate-200">
                              {(t.lockCurveP1P8[7] ?? 0).toFixed(1)}%
                            </td>
                            <td className="px-2 py-2.5 text-right text-slate-600 group-hover:text-emerald-400 transition-colors">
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
               TAB 2: FORMAT FOCUS (100% SYMMETRIC MIRROR OF ALL FORMATS)
               ============================================================ */
            focusFormat && (
              <div className="space-y-5 pb-2">
                {/* Format Selector Pills */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                  <div className="text-[11px] text-slate-400 shrink-0">
                    <strong className="text-white">{focusFormat.setName}</strong> ·{' '}
                    <span className="font-mono">
                      {focusFormat.topDrafts.toLocaleString()} Top + {focusFormat.avgDrafts.toLocaleString()} Avg runs
                    </span>
                  </div>
                </div>

                {/* Pillar 1: Exact Same 4 KPIs as Dot-on-Range Gauges */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <RangePositionCard
                    title="Early Plays (≤2)"
                    value={focusFormat.metrics.top.maindeck.cmc12}
                    range={data!.ranges.cmc12}
                    unit=""
                    digits={2}
                    accentColor="emerald"
                    subline={`${focusFormat.metrics.top.maindeck.creatures.toFixed(1)} crea · ${focusFormat.metrics.top.maindeck.removals.toFixed(1)} rem`}
                    help={`Average 1–2 mana non-land spells in Top ${focusFormat.setCode} maindecks, positioned across all ${formats.length} formats.`}
                  />
                  <RangePositionCard
                    title="True Splash %"
                    value={focusFormat.metrics.top.trueSplashRate}
                    range={data!.ranges.trueSplashRate}
                    unit="%"
                    digits={1}
                    accentColor="indigo"
                    subline={`${focusFormat.metrics.top.maindeck.fixers.toFixed(2)} fixers · ${focusFormat.metrics.top.maindeck.hybridOnColor.toFixed(1)} hybrids`}
                    help={`Share of Top ${focusFormat.setCode} decks playing ≥1 non-land spell strictly requiring a 3rd color of mana (on-color hybrids excluded).`}
                  />
                  <RangePositionCard
                    title="Wheel Depth"
                    value={focusFormat.metrics.top.wheelPlayables}
                    range={data!.ranges.wheelPlayables}
                    unit=""
                    digits={2}
                    accentColor="cyan"
                    subline={`${focusFormat.metrics.top.wheelMdRate.toFixed(1)}% played in deck`}
                    help={`Average above-replacement playables (GIH WR ≥ format mean) still available in P1P9–P1P12 in ${focusFormat.setCode}.`}
                  />
                  <RangePositionCard
                    title="Signal Take"
                    value={focusFormat.metrics.top.offColorSignalTakeRate}
                    range={data!.ranges.offColorSignalTakeRate}
                    unit="%"
                    digits={1}
                    accentColor="amber"
                    subline={`${fmtSigned(focusFormat.metrics.edges.offColorSignalDelta, 1)} pts vs Avg (${focusFormat.metrics.avg.offColorSignalTakeRate.toFixed(1)}%)`}
                    help={`In P1P5–P1P8, how often Top ${focusFormat.setCode} players grab strong late cards (≥+1.5 pts WR, ≥1.5 picks past ALSA) strictly outside their P1P1–4 colors.`}
                  />
                </div>

                {/* Pillar 2: Pack 1 Lock Curve (Top + Avg + Compare) & Top-Player Pair Shifts */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7">
                    <Pack1LockCurveChart
                      focus={focusFormat}
                      avgTopCurve={avgTop.lockCurveP1P8}
                      allFormats={formats}
                      compareCode={compareCode}
                      onChangeCompare={setCompareCode}
                    />
                  </div>
                  <div className="lg:col-span-5">
                    <PairOverIndexCard
                      setCode={focusFormat.setCode}
                      pairs={focusFormat.metrics.pairOverIndex}
                    />
                  </div>
                </div>

                {/* Pillars 3 & 4: Exact Symmetric Mirror of All Formats! */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <MaindeckBlueprintCard
                    title={`${focusFormat.setCode} Maindeck Blueprint`}
                    subtitle={`Top ≥60% WR curve & composition vs ${formats.length}-set average`}
                    maindeck={focusFormat.metrics.top.maindeck}
                    refMaindeck={avgTop.maindeck}
                    nSets={formats.length}
                  />
                  <TopVsFieldEdgesCard
                    title={`${focusFormat.setCode} Top vs Field Edges`}
                    subtitle={`Where Top ≥60% WR drafters separate in ${focusFormat.setCode}`}
                    topOffSig={focusFormat.metrics.top.offColorSignalTakeRate}
                    avgOffSig={focusFormat.metrics.avg.offColorSignalTakeRate}
                    cardEvalWrDelta={focusFormat.metrics.edges.cardEvalWrDelta}
                    refCardEvalDelta={avgEdges.cardEvalWrDelta}
                    bombTakeRate={focusFormat.metrics.top.p2p3BombTakeRate}
                    bombPlayRate={focusFormat.metrics.top.p2p3BombPlayRate}
                    refBombTakeRate={avgTop.p2p3BombTakeRate}
                    topWheelMd={focusFormat.metrics.top.wheelMdRate}
                    avgWheelMd={focusFormat.metrics.avg.wheelMdRate}
                  />
                </div>
              </div>
            )
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  )
}
