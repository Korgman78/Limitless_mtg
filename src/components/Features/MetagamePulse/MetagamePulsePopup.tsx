import React, { useState, useRef, useEffect, useCallback } from 'react'
import { motion } from 'framer-motion'
import {
  TrendingUp, TrendingDown, Trophy, Activity, Layers, BarChart3,
  HelpCircle, Flame, Tag, Gem, Clock,
} from 'lucide-react'
import {
  useMetagamePulse, MIN_META_SHARE, MIN_CARD_GAMES, MIN_MARKET_DAYS,
  type PulseTimeWindow, type ArchetypePulseItem, type CardPulseItem, type TrophyPulseItem, type HeatedTag,
} from '../../../queries/useMetagamePulse'
import { ManaIcons } from '../../Common/ManaIcons'
import { Sparkline } from '../../Charts/Sparkline'
import { getCardImage } from '../../../utils/helpers'
import CardImage from '../../Common/CardImage'
import { Tooltip } from '../../Common/Tooltip'

type MarketBucket = 'heated' | 'discounts' | 'underpriced'

const TIME_WINDOW_PHRASE: Record<PulseTimeWindow, string> = {
  '3d': '3 days ago',
  '1w': '1 week ago',
  '3w': '3 weeks ago',
  'start': 'set launch',
}

// ── Time filter ─────────────────────────────────────────────────────────────

const TIME_OPTIONS: { value: PulseTimeWindow; label: string }[] = [
  { value: '3d', label: '3 Days' },
  { value: '1w', label: '1 Week' },
  { value: '3w', label: '3 Weeks' },
  { value: 'start', label: 'Since Start' },
]

// ── Deck: static grid on desktop, swipeable rail on mobile ─────────────────
// Desktop (md+) : plain CSS grid, everything visible at once, zero motion.
// Mobile        : native scroll-snap rail. Each slide takes ~78% of the
//                 viewport so the next card always peeks — the swipe
//                 affordance stays visible. Dots reflect / drive position.

const SwipeDeck: React.FC<{ children: React.ReactNode; cols?: string }> = ({
  children,
  cols = 'md:grid-cols-5',
}) => {
  const items = React.Children.toArray(children)
  const railRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)

  // Stable signature of the current list — changes only when the items
  // themselves change (toggle Rising/Falling, metric, time window).
  const signature = items.map((c) => (React.isValidElement(c) ? c.key : '')).join('|')

  // Stride = distance between two slide origins (width + gap), read from DOM
  // so it stays correct whatever the responsive width ends up being.
  const strideOf = (rail: HTMLDivElement): number => {
    const kids = rail.children
    if (kids.length > 1) {
      return (kids[1] as HTMLElement).offsetLeft - (kids[0] as HTMLElement).offsetLeft
    }
    return (kids[0] as HTMLElement)?.offsetWidth || rail.clientWidth
  }

  const handleScroll = useCallback(() => {
    const rail = railRef.current
    if (!rail) return
    const stride = strideOf(rail)
    if (!stride) return
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(rail.scrollLeft / stride)))
    setActive((prev) => (prev === idx ? prev : idx))
  }, [items.length])

  const scrollTo = useCallback((idx: number) => {
    const rail = railRef.current
    if (!rail) return
    rail.scrollTo({ left: strideOf(rail) * idx, behavior: 'smooth' })
  }, [])

  // Reset to the first slide when the underlying list changes (toggle, filter)
  useEffect(() => {
    railRef.current?.scrollTo({ left: 0 })
    setActive(0)
  }, [signature])

  return (
    <div className="space-y-2.5">
      <div className="relative">
        <div
          ref={railRef}
          onScroll={handleScroll}
          className={`flex gap-3 overflow-x-auto snap-x snap-mandatory pb-1 pr-8 pulse-rail md:grid ${cols} md:gap-3 md:overflow-visible md:pr-0 md:pb-0`}
        >
          {/* snap-always : un flick ne peut pas sauter par-dessus une carte,
              le scroll doit s'arreter a chaque point de snap */}
          {items.map((child, i) => (
            <div key={i} className="snap-start snap-always shrink-0 w-[78%] md:w-auto">
              {child}
            </div>
          ))}
        </div>

        {/* Right fade — hints there is more to the right (mobile only) */}
        {items.length > 1 && active < items.length - 1 && (
          <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-slate-950 to-transparent md:hidden" />
        )}
      </div>

      {/* Dots — mobile only */}
      {items.length > 1 && (
        <div className="flex items-center justify-center gap-1.5 md:hidden">
          {items.map((_, i) => (
            <button
              key={i}
              onClick={() => scrollTo(i)}
              aria-label={`Go to item ${i + 1}`}
              className={`h-1.5 rounded-full transition-all ${
                i === active ? 'w-5 bg-indigo-400' : 'w-1.5 bg-slate-700'
              }`}
            />
          ))}
        </div>
      )}

      <style>{`
        .pulse-rail { scrollbar-width: none; -ms-overflow-style: none; }
        .pulse-rail::-webkit-scrollbar { display: none; }
      `}</style>
    </div>
  )
}

// ── Section wrapper ─────────────────────────────────────────────────────────

const PulseSection: React.FC<{
  icon: React.ReactNode
  title: string
  subtitle: string
  helpContent?: React.ReactNode
  children: React.ReactNode
  delay?: number
  badge?: { label: string; hint: string }
}> = ({ icon, title, subtitle, helpContent, children, delay = 0, badge }) => (
  <motion.div
    initial={{ opacity: 0, y: 16 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ delay, duration: 0.35 }}
    className="space-y-3"
  >
    <div className="flex items-center gap-2.5">
      <div className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          {helpContent && (
            <Tooltip content={helpContent} tapToOpen>
              <button type="button" aria-label={`About ${title}`} className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help transition-colors shrink-0">
                <HelpCircle size={13} />
              </button>
            </Tooltip>
          )}
          {badge && (
            <Tooltip content={<span className="text-[10px]">{badge.hint}</span>} tapToOpen>
              <span className="px-1.5 py-px rounded border border-slate-700/60 bg-slate-800/60 text-[9px] font-semibold text-slate-400 cursor-help whitespace-nowrap">
                {badge.label}
              </span>
            </Tooltip>
          )}
        </div>
        <p className="text-[11px] text-slate-400">{subtitle}</p>
      </div>
    </div>
    {children}
  </motion.div>
)

// ── Toggle pill ─────────────────────────────────────────────────────────────

const TogglePill: React.FC<{
  options: { value: string; label: string; icon?: React.ReactNode }[]
  value: string
  onChange: (v: string) => void
}> = ({ options, value, onChange }) => (
  <div className="inline-flex rounded-lg bg-slate-800/80 border border-slate-700/50 p-0.5">
    {options.map((opt) => (
      <button
        key={opt.value}
        onClick={() => onChange(opt.value)}
        className={`flex items-center gap-1 px-3 py-1.5 md:px-2.5 md:py-1 rounded-md text-xs md:text-[11px] font-semibold transition-all min-h-[36px] md:min-h-0 ${
          value === opt.value
            ? 'bg-indigo-500/20 text-indigo-300 shadow-sm'
            : 'text-slate-500 hover:text-slate-300'
        }`}
      >
        {opt.icon}
        {opt.label}
      </button>
    ))}
  </div>
)

// ── Archetype card ──────────────────────────────────────────────────────────

const ArchetypeCard: React.FC<{ item: ArchetypePulseItem; index: number; direction: 'rising' | 'falling'; onClick?: () => void }> = ({
  item,
  index,
  direction,
  onClick,
}) => {
  const isRising = direction === 'rising'
  const deltaColor = isRising ? 'text-emerald-400' : 'text-red-400'
  const deltaBg = isRising ? 'bg-emerald-500/15' : 'bg-red-500/15'
  const borderColor = isRising ? 'border-emerald-500/20' : 'border-red-500/20'

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.25 }}
      onClick={onClick}
      className={`rounded-xl border ${borderColor} bg-slate-800/50 p-2 md:p-3 space-y-1.5 md:space-y-2.5 backdrop-blur-sm ${onClick ? 'cursor-pointer active:scale-[0.97] transition-transform' : ''}`}
    >
      <div className="flex items-center gap-1.5 md:gap-2">
        <ManaIcons colors={item.colors} size="sm" />
        <span className="text-[10px] md:text-xs font-semibold text-slate-200 truncate">{item.name}</span>
      </div>

      <div className="flex items-center justify-between gap-1">
        <span className="text-sm md:text-lg font-black text-white tabular-nums">{item.wr.toFixed(1)}%</span>
        <span className={`inline-flex items-center gap-0.5 px-1 md:px-1.5 py-0.5 rounded-md text-[9px] md:text-xs font-bold whitespace-nowrap ${deltaBg} ${deltaColor}`}>
          {isRising ? <TrendingUp size={8} className="md:hidden" /> : <TrendingDown size={8} className="md:hidden" />}
          {isRising ? <TrendingUp size={10} className="hidden md:block" /> : <TrendingDown size={10} className="hidden md:block" />}
          {item.wrDelta >= 0 ? '+' : ''}{item.wrDelta.toFixed(1)} pts
        </span>
      </div>

      {item.history.length > 1 && (
        <div className="flex justify-center">
          <Sparkline data={item.history} width={80} height={18} />
        </div>
      )}
    </motion.div>
  )
}

// ── Card item (bigger) ─────────────────────────────────────────────────────

const DELTA_TOOLTIPS = {
  wr: 'Cumulative GIH win rate change (pts) vs the start of the selected window.',
  alsa: 'Average Last Seen At (pick order) change — earlier means the table is taking it higher.',
  trophy: 'Share of 7-win trophy decks playing this card vs the previous window (non-cumulative).',
}

const HEATED_BADGE: Record<HeatedTag, { label: string; cls: string; tip: string }> = {
  over_contested: {
    label: 'Over-Contested',
    cls: 'bg-rose-500/90 text-white border-rose-300/40',
    tip: 'Drafted noticeably earlier now, AND its win rate slipped — stop expecting it to wheel or forcing it.',
  },
  still_elite: {
    label: 'Still Elite',
    cls: 'bg-emerald-500/90 text-slate-950 border-emerald-200/50',
    tip: 'More contested than before, yet it keeps winning well above format average — still worth early picks.',
  },
  priced_up: {
    label: 'Priced Up',
    cls: 'bg-amber-400/95 text-slate-950 border-amber-200/50',
    tip: 'Table caught on and drafts it earlier now, while its win rate stayed roughly steady.',
  },
}

const MarketCardItem: React.FC<{
  item: CardPulseItem
  index: number
  bucket: MarketBucket
  baselineWr: number
  periodPhrase: string
  onClick?: () => void
}> = ({ item, index, bucket, baselineWr, periodPhrase, onClick }) => {
  const alsaDelta = item.alsaDelta ?? 0
  const isEarlier = alsaDelta <= -0.015
  const isLater = alsaDelta >= 0.015

  const borderColor =
    bucket === 'heated'
      ? item.heatedTag === 'over_contested'
        ? 'border-rose-500/30'
        : 'border-amber-500/25'
      : bucket === 'discounts'
        ? 'border-emerald-500/30'
        : 'border-cyan-500/30'

  const topBadge =
    bucket === 'heated'
      ? HEATED_BADGE[item.heatedTag ?? 'priced_up']
      : bucket === 'discounts'
        ? {
            label: 'New Discount',
            cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35',
            tip: 'Drafted later than before while still winning at or above format average — fresh value target.',
          }
        : {
            label: 'Underpriced',
            cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/35',
            tip: `Wins ${(item.wr - baselineWr).toFixed(1)} pts above format average, yet still goes pick ${item.alsa?.toFixed(1)} with no market correction yet.`,
          }

  const alsaMoveText = isEarlier
    ? `${Math.abs(alsaDelta).toFixed(2)} earlier`
    : isLater
      ? `${Math.abs(alsaDelta).toFixed(2)} later`
      : 'Flat'

  const alsaMoveTip = isEarlier
    ? `Drafted ${Math.abs(alsaDelta).toFixed(2)} picks earlier than ${periodPhrase} (lower ALSA = higher table demand).`
    : isLater
      ? `Drafted ${Math.abs(alsaDelta).toFixed(2)} picks later than ${periodPhrase} (higher ALSA = easier to wheel).`
      : `Pick order stayed flat vs ${periodPhrase}.`

  const alsaMoveCls = isEarlier
    ? 'bg-amber-500/15 text-amber-300'
    : isLater
      ? 'bg-emerald-500/15 text-emerald-300'
      : 'bg-slate-700/40 text-slate-400'

  const wrDeltaCls =
    item.wrDelta >= 0.4
      ? 'text-emerald-400'
      : item.wrDelta <= -0.4
        ? 'text-rose-400'
        : 'text-slate-400'

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.25 }}
      onClick={onClick}
      className={`w-full h-full rounded-xl border ${borderColor} bg-slate-900/75 overflow-hidden backdrop-blur-sm flex flex-col ${
        onClick ? 'cursor-pointer hover:border-slate-500/70 active:scale-[0.98] transition-all' : ''
      }`}
    >
      {/* Status badge sits cleanly ABOVE artwork so card titles are never covered */}
      <div
        className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-950/80 border-b border-slate-800/70"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-[11px] font-bold text-slate-100 truncate" title={item.name}>
          {item.name}
        </span>
        <Tooltip content={<div className="max-w-[220px] text-[10px] leading-relaxed">{topBadge.tip}</div>} tapToOpen>
          <span className={`inline-block px-1.5 py-0.5 rounded border text-[8px] font-black uppercase tracking-wide whitespace-nowrap shrink-0 cursor-help ${topBadge.cls}`}>
            {topBadge.label}
          </span>
        </Tooltip>
      </div>

      <div className="relative">
        <CardImage
          src={getCardImage(item.name)}
          alt={item.name}
          className="w-full aspect-[488/680] object-cover"
        />
        <div className="absolute bottom-0 inset-x-0 h-10 bg-gradient-to-t from-slate-950/90 to-transparent" />
      </div>

      <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
        <div className="space-y-1.5">
          {/* Row 1: ALSA + plain-English pick-order shift */}
          <div className="flex items-center justify-between gap-1">
            <span className="text-xs font-bold text-slate-300 tabular-nums">
              ALSA <span className="text-white font-black">{item.alsa != null ? item.alsa.toFixed(1) : '—'}</span>
            </span>
            <div onClick={(e) => e.stopPropagation()}>
              <Tooltip content={<div className="max-w-[220px] text-[10px] leading-relaxed">{alsaMoveTip}</div>} tapToOpen>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums cursor-help whitespace-nowrap ${alsaMoveCls}`}>
                  {alsaMoveText}
                </span>
              </Tooltip>
            </div>
          </div>

          {/* Row 2: Current GIH WR + cumulative WR shift */}
          <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums">
            <span className="font-bold text-slate-300">
              {item.wr.toFixed(1)}% <span className="text-[10px] font-normal text-slate-500">WR</span>
            </span>
            <span className={`font-bold text-[10px] ${wrDeltaCls}`}>
              {item.wrDelta >= 0 ? '+' : ''}{item.wrDelta.toFixed(1)} pts
            </span>
          </div>
        </div>

        {/* ALSA Sparkline (window-sliced to match active timeframe) */}
        {item.alsaHistory.length > 1 && (
          <div
            className="flex items-center justify-between pt-1 border-t border-slate-800/70"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">Demand</span>
            <Sparkline data={item.alsaHistory} width={92} height={18} mode="alsa" />
          </div>
        )}
      </div>
    </motion.div>
  )
}

const CardItem: React.FC<{
  item: CardPulseItem
  index: number
  direction: 'rising' | 'falling'
  metric: 'wr' | 'alsa'
  onClick?: () => void
}> = ({ item, index, direction, metric, onClick }) => {
  const isRising = direction === 'rising'
  const deltaColor = isRising ? 'text-emerald-400' : 'text-red-400'
  const deltaBg = isRising ? 'bg-emerald-500/15' : 'bg-red-500/15'
  const borderColor = isRising ? 'border-emerald-500/20' : 'border-red-500/20'

  const displayValue = metric === 'wr' ? `${item.wr.toFixed(1)}%` : item.alsa != null ? `ALSA ${item.alsa.toFixed(1)}` : '-'
  const delta = metric === 'wr' ? item.wrDelta : item.alsaDelta
  const deltaLabel = metric === 'wr'
    ? `${delta != null && delta >= 0 ? '+' : ''}${delta?.toFixed(1) ?? '?'} pts`
    : `${delta != null && delta >= 0 ? '+' : ''}${delta?.toFixed(1) ?? '?'}`
  const sparkData = metric === 'alsa' ? item.alsaHistory : item.wrHistory

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.25 }}
      onClick={onClick}
      className={`w-full h-full rounded-xl border ${borderColor} bg-slate-800/50 overflow-hidden backdrop-blur-sm ${onClick ? 'cursor-pointer active:scale-[0.97] transition-transform' : ''}`}
    >
      <div className="relative">
        <CardImage
          src={getCardImage(item.name)}
          alt={item.name}
          className="w-full aspect-[488/680] object-cover"
        />
        <div className="absolute bottom-0 inset-x-0 h-16 bg-gradient-to-t from-slate-900 to-transparent" />
      </div>

      <div className="p-2.5 md:p-3 space-y-1.5">
        <div className="text-[11px] font-bold text-slate-100 truncate" title={item.name}>{item.name}</div>
        <div className="flex items-center justify-between gap-1">
          <span className="text-sm md:text-base font-bold text-white tabular-nums">{displayValue}</span>
          <Tooltip content={<span className="text-[10px]">{DELTA_TOOLTIPS[metric]}</span>} tapToOpen>
            <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] md:text-[11px] font-bold cursor-help ${deltaBg} ${deltaColor}`}>
              {isRising ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
              {deltaLabel}
            </span>
          </Tooltip>
        </div>

        {sparkData.length > 1 && (
          <div className="flex justify-center">
            <Sparkline data={sparkData} width={130} height={22} mode={metric} />
          </div>
        )}
      </div>
    </motion.div>
  )
}

// ── Trophy card ─────────────────────────────────────────────────────────────

const TrophyCard: React.FC<{ item: TrophyPulseItem; index: number; direction: 'gaining' | 'losing'; onClick?: () => void }> = ({
  item,
  index,
  direction,
  onClick,
}) => {
  const isGaining = direction === 'gaining'
  const deltaColor = isGaining ? 'text-amber-400' : 'text-red-400'
  const borderColor = isGaining ? 'border-amber-500/20' : 'border-red-500/20'
  const Icon = isGaining ? TrendingUp : TrendingDown

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.25 }}
      onClick={onClick}
      className={`w-full h-full rounded-xl border ${borderColor} bg-slate-800/50 overflow-hidden backdrop-blur-sm ${onClick ? 'cursor-pointer active:scale-[0.97] transition-transform' : ''}`}
    >
      <div className="relative">
        <CardImage
          src={getCardImage(item.name)}
          alt={item.name}
          className="w-full aspect-[488/680] object-cover"
        />
        <div className="absolute bottom-0 inset-x-0 h-16 bg-gradient-to-t from-slate-900 to-transparent" />
      </div>

      <div className="p-2.5 md:p-3 space-y-1.5">
        <div className="text-[11px] font-bold text-slate-100 truncate" title={item.name}>{item.name}</div>
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] md:text-xs text-slate-400">Trophy share</span>
          <span className="text-sm md:text-base font-bold text-white tabular-nums">
            {(item.freq * 100).toFixed(1)}%
          </span>
        </div>
        <Tooltip content={<span className="text-[10px]">{DELTA_TOOLTIPS.trophy}</span>} tapToOpen>
          <div className="flex items-center justify-end gap-1 cursor-help">
            <Icon size={11} className={deltaColor} />
            <span className={`text-sm font-bold ${deltaColor}`}>
              {item.delta > 0 ? '+' : ''}{(item.delta * 100).toFixed(1)} pts
            </span>
          </div>
        </Tooltip>
      </div>
    </motion.div>
  )
}

// ── Section shimmer (used per-section during refetch) ───────────────────────

const SectionShimmer: React.FC<{ height?: string }> = ({ height = 'h-[200px]' }) => (
  <div className="grid grid-cols-3 md:grid-cols-5 gap-3 animate-pulse">
    {[0, 1, 2, 3, 4].map((j) => (
      <div key={j} className={`${height} bg-slate-800/40 rounded-xl ${j > 2 ? 'hidden md:block' : ''}`} />
    ))}
  </div>
)

// ── Full loading skeleton (first load only) ─────────────────────────────────

const PulseSkeleton: React.FC = () => (
  <div className="space-y-6 animate-pulse">
    {[0, 1, 2].map((i) => (
      <div key={i} className="space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 bg-slate-800 rounded-lg" />
          <div className="space-y-1">
            <div className="h-3.5 w-32 bg-slate-800 rounded" />
            <div className="h-2.5 w-44 bg-slate-800/60 rounded" />
          </div>
        </div>
        <div className="grid grid-cols-3 md:grid-cols-5 gap-3">
          {[0, 1, 2, 3, 4].map((j) => (
            <div key={j} className={`h-[200px] bg-slate-800/40 rounded-xl ${j > 2 ? 'hidden md:block' : ''}`} />
          ))}
        </div>
      </div>
    ))}
  </div>
)

// ── Empty state ─────────────────────────────────────────────────────────────

const EmptyState: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center justify-center py-6 text-xs text-slate-600">
    No {label} data for this time window.
  </div>
)

// ── Main popup ──────────────────────────────────────────────────────────────

interface Props {
  activeSet: string
  activeFormat: string
  onArchetypeClick?: (colors: string) => void
  onCardClick?: (cardName: string) => void
}

export const MetagamePulsePopup: React.FC<Props> = ({ activeSet, activeFormat, onArchetypeClick, onCardClick }) => {
  const [timeWindow, setTimeWindow] = useState<PulseTimeWindow>('1w')
  const [archDirection, setArchDirection] = useState<'rising' | 'falling'>('rising')
  const [cardDirection, setCardDirection] = useState<'rising' | 'falling'>('rising')
  const [marketBucket, setMarketBucket] = useState<MarketBucket>('heated')
  const [trophyDirection, setTrophyDirection] = useState<'gaining' | 'losing'>('gaining')

  const isDraft = activeFormat === 'PremierDraft' || activeFormat === 'TradDraft'

  const { data, isLoading, isFetching } = useMetagamePulse(activeSet, activeFormat, timeWindow)
  const isRefetching = isFetching && !isLoading // has old data but fetching new

  const archetypes = data?.archetypes[archDirection] || []
  const sealedCards = (cardDirection === 'rising' ? data?.cards.risingByWr : data?.cards.fallingByWr) || []
  const marketCards = data?.market[marketBucket] || []
  const trophyMovers = data?.trophyMovers[trophyDirection] || []
  const periodPhrase = TIME_WINDOW_PHRASE[timeWindow]

  const bucketExplainer: Record<MarketBucket, string> = {
    heated: `Commons & uncommons drafted at least ${data?.market.alsaThreshold.toFixed(2) ?? '0.25'} picks earlier than ${periodPhrase}. Watch for "Over-Contested" cards whose win rate slipped as tables fought over them.`,
    discounts: `Commons & uncommons drafted later than ${periodPhrase} while still winning at or above format average (${data?.market.formatBaselineWr.toFixed(1) ?? '55.0'}%). Fresh wheel targets and open-lane clues.`,
    underpriced: `Commons & uncommons winning at least 1.8 pts above format average, still going around pick 4.5+, with little or no pick-order correction yet.`,
  }

  return (
    <div className="flex flex-col h-full bg-slate-950 overflow-y-auto">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="sticky top-0 z-10 bg-gradient-to-r from-indigo-950/95 via-slate-900/95 to-purple-950/95 backdrop-blur-md px-4 pt-6 pb-2.5 md:px-5 md:py-3.5 border-b border-indigo-500/20">
        <div className="max-w-3xl lg:max-w-5xl mx-auto space-y-2 md:space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 md:p-2 rounded-xl bg-gradient-to-br from-indigo-500/20 to-purple-500/20 border border-indigo-500/30 shrink-0">
                <Activity className="w-4 h-4 md:w-5 md:h-5 text-indigo-400" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-base md:text-lg font-black text-white tracking-tight truncate">Metagame Pulse</h2>
                  <Tooltip
                    tapToOpen
                    content={
                      <div className="max-w-[270px] text-[10px] leading-relaxed space-y-1.5">
                        <p><strong className="text-white">How trends work:</strong></p>
                        <p>• <strong className="text-indigo-300">{isDraft ? 'Archetypes & Market Correction' : 'Archetypes & Cards'}</strong> compare today&apos;s cumulative 17Lands averages against {periodPhrase} (small shifts on late days still reflect real recent drift).</p>
                        <p>• <strong className="text-amber-300">Trophy Decks</strong> compare two separate rolling time windows — the fastest signal for recent meta shifts.</p>
                      </div>
                    }
                  >
                    <button type="button" aria-label="How trends work" className="p-0.5 -m-0.5 text-slate-400 hover:text-white cursor-help transition-colors shrink-0">
                      <HelpCircle size={14} />
                    </button>
                  </Tooltip>
                </div>
                <p className="hidden sm:block text-[11px] text-slate-400 mt-0.5">
                  {isDraft
                    ? 'How archetypes, draft pick order & trophy decks are shifting'
                    : 'How archetypes, card win rates & trophy decks are shifting'}
                </p>
              </div>
            </div>
          </div>

          {/* Time filter — single row on both mobile (4-col grid) & desktop */}
          <div className="grid grid-cols-4 sm:inline-flex gap-1.5 sm:gap-2">
            {TIME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTimeWindow(opt.value)}
                className={`px-1.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap text-center transition-all ${
                  timeWindow === opt.value
                    ? 'bg-indigo-500/25 text-indigo-300 border border-indigo-500/40 shadow-[0_0_12px_rgba(99,102,241,0.15)]'
                    : 'bg-slate-800/60 text-slate-400 border border-slate-700/40 hover:text-slate-200 hover:border-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────── */}
      <div className="px-4 sm:px-6 py-6 space-y-8 max-w-3xl lg:max-w-5xl mx-auto w-full">
        {isLoading ? (
          <PulseSkeleton />
        ) : (
          <>
            {/* ── Archetypes Pulse ─────────────────────────────────── */}
            <PulseSection
              icon={<Layers size={16} className="text-indigo-400" />}
              title="Archetypes Pulse"
              subtitle={`Cumulative win rate change vs ${periodPhrase}`}
              helpContent={
                <div className="max-w-[250px] text-[10px] leading-relaxed">
                  Shows 2- and 3-color decks whose cumulative win rate moved the most since {periodPhrase}. Decks below {(MIN_META_SHARE * 100).toFixed(0)}% meta share are hidden to filter noise.
                </div>
              }
              delay={0}
              badge={{
                label: `>${(MIN_META_SHARE * 100).toFixed(0)}% meta only`,
                hint: `Archetypes played in less than ${(MIN_META_SHARE * 100).toFixed(0)}% of the metagame are excluded — their samples are too small for a reliable trend.`,
              }}
            >
              <div className="flex items-center gap-2 mb-1">
                <TogglePill
                  value={archDirection}
                  onChange={(v) => setArchDirection(v as 'rising' | 'falling')}
                  options={[
                    { value: 'rising', label: 'Rising', icon: <TrendingUp size={10} /> },
                    { value: 'falling', label: 'Falling', icon: <TrendingDown size={10} /> },
                  ]}
                />
              </div>
              {isRefetching ? (
                <SectionShimmer height="h-[130px]" />
              ) : archetypes.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 md:gap-3">
                  {archetypes.map((a, i) => (
                    <ArchetypeCard key={a.colors} item={a} index={i} direction={archDirection} onClick={onArchetypeClick ? () => onArchetypeClick(a.colors) : undefined} />
                  ))}
                </div>
              ) : (
                <EmptyState label="archetype" />
              )}
            </PulseSection>

            {/* ── Market Correction (Draft) / Cards Pulse (Sealed) ──── */}
            {isDraft ? (
              <PulseSection
                icon={<Flame size={16} className="text-amber-400" />}
                title="Draft Market Correction"
                subtitle={`Where pick order (ALSA) & win rate are diverging vs ${periodPhrase}`}
                helpContent={
                  <div className="max-w-[280px] text-[10px] leading-relaxed space-y-1.5">
                    <p><strong className="text-white">Why Commons &amp; Uncommons ({data?.market.minCardGames ?? MIN_CARD_GAMES}+ games)?</strong> Rares and mythics have noisy Day-1 win rates. C/U pick order converges fast and drives real draft equity. The game &amp; shift thresholds scale automatically with the selected timeframe.</p>
                    <p><strong className="text-amber-300">Heated:</strong> Drafted earlier now. <em>Still Elite</em> = still worth it; <em>Over-Contested</em> = WR slipped as tables fought over it.</p>
                    <p><strong className="text-emerald-300">New Discounts:</strong> Drafted later now, yet still winning above format average.</p>
                    <p><strong className="text-cyan-300">Still Underpriced:</strong> High WR, still going late (ALSA 4.5+), table hasn&apos;t adjusted yet.</p>
                  </div>
                }
                badge={{
                  label: `C/U · ${data?.market.minCardGames ?? MIN_CARD_GAMES}+ games`,
                  hint: `Only commons and uncommons with at least ${data?.market.minCardGames ?? MIN_CARD_GAMES} GIH games are evaluated for this format & timeframe, preventing Day-1 rare/mythic variance.`,
                }}
                delay={0.08}
              >
                {!data?.market.ready ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/50 p-5 flex items-center gap-3 text-slate-400">
                    <Clock size={18} className="text-slate-500 shrink-0" />
                    <div className="text-xs leading-relaxed">
                      <p className="font-bold text-slate-300">Market still settling ({data?.market.historyDays ?? 0}/{MIN_MARKET_DAYS} days)</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Draft pricing trends unlock after Day {MIN_MARKET_DAYS - 1} once enough daily ALSA snapshots accumulate.
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-3 sm:inline-flex w-full sm:w-auto rounded-lg bg-slate-800/80 border border-slate-700/50 p-0.5 gap-0.5">
                      {([
                        { value: 'heated' as MarketBucket, label: 'Heated', count: data.market.heated.length, icon: <Flame size={11} className="text-amber-400 shrink-0" /> },
                        { value: 'discounts' as MarketBucket, label: 'Discounts', count: data.market.discounts.length, icon: <Tag size={11} className="text-emerald-400 shrink-0" /> },
                        { value: 'underpriced' as MarketBucket, label: 'Underpriced', count: data.market.underpriced.length, icon: <Gem size={11} className="text-cyan-400 shrink-0" /> },
                      ]).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setMarketBucket(opt.value)}
                          className={`flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-semibold transition-all whitespace-nowrap ${
                            marketBucket === opt.value
                              ? 'bg-indigo-500/25 text-indigo-200 shadow-sm'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                          <span className="text-[10px] opacity-75">({opt.count})</span>
                        </button>
                      ))}
                    </div>

                    <p className="text-[11px] text-slate-400 leading-relaxed bg-slate-900/60 border border-slate-800/80 rounded-xl px-3 py-2">
                      {bucketExplainer[marketBucket]}
                    </p>

                    {isRefetching ? (
                      <SectionShimmer />
                    ) : marketCards.length > 0 ? (
                      <SwipeDeck>
                        {marketCards.map((c, i) => (
                          <MarketCardItem
                            key={c.name}
                            item={c}
                            index={i}
                            bucket={marketBucket}
                            baselineWr={data.market.formatBaselineWr}
                            periodPhrase={periodPhrase}
                            onClick={onCardClick ? () => onCardClick(c.name) : undefined}
                          />
                        ))}
                      </SwipeDeck>
                    ) : (
                      <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 py-6 px-4 text-center text-xs text-slate-500">
                        No cards cross the threshold for this bucket in the selected window — try a wider timeframe like <strong>3 Weeks</strong> or <strong>Since Start</strong>.
                      </div>
                    )}
                  </>
                )}
              </PulseSection>
            ) : (
              <PulseSection
                icon={<BarChart3 size={16} className="text-indigo-400" />}
                title="Cards Pulse"
                subtitle={`Top common/uncommon win rate movers vs ${periodPhrase}`}
                helpContent={
                  <div className="max-w-[240px] text-[10px] leading-relaxed">
                    Cumulative GIH win rate shifts for commons &amp; uncommons ({data?.market.minCardGames ?? 100}+ games). Sealed has no draft pick order (ALSA), so Market Correction is Draft-only.
                  </div>
                }
                delay={0.08}
              >
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <TogglePill
                    value={cardDirection}
                    onChange={(v) => setCardDirection(v as 'rising' | 'falling')}
                    options={[
                      { value: 'rising', label: 'Rising', icon: <TrendingUp size={10} /> },
                      { value: 'falling', label: 'Falling', icon: <TrendingDown size={10} /> },
                    ]}
                  />
                </div>
                {isRefetching ? (
                  <SectionShimmer />
                ) : sealedCards.length > 0 ? (
                  <SwipeDeck>
                    {sealedCards.map((c, i) => (
                      <CardItem key={c.name} item={c} index={i} direction={cardDirection} metric="wr" onClick={onCardClick ? () => onCardClick(c.name) : undefined} />
                    ))}
                  </SwipeDeck>
                ) : (
                  <EmptyState label="card" />
                )}
              </PulseSection>
            )}

            {/* ── Trophy Decks Pulse ───────────────────────────────── */}
            <PulseSection
              icon={<Trophy size={16} className="text-amber-400" />}
              title="Trophy Decks Pulse"
              subtitle="Cards gaining or losing share in recent 7-win decks"
              helpContent={
                <div className="max-w-[250px] text-[10px] leading-relaxed">
                  Compares how often a card appears in 7-win trophy decks during the current window vs the previous window of the same length. Because this isn&apos;t cumulative, it reacts fastest to fresh meta shifts.
                </div>
              }
              delay={0.16}
            >
              <div className="flex items-center gap-2 mb-1">
                <TogglePill
                  value={trophyDirection}
                  onChange={(v) => setTrophyDirection(v as 'gaining' | 'losing')}
                  options={[
                    { value: 'gaining', label: 'Gaining', icon: <TrendingUp size={10} /> },
                    { value: 'losing', label: 'Losing', icon: <TrendingDown size={10} /> },
                  ]}
                />
              </div>
              {isRefetching ? (
                <SectionShimmer />
              ) : trophyMovers.length > 0 ? (
                <SwipeDeck>
                  {trophyMovers.map((t, i) => (
                    <TrophyCard key={t.name} item={t} index={i} direction={trophyDirection} onClick={onCardClick ? () => onCardClick(t.name) : undefined} />
                  ))}
                </SwipeDeck>
              ) : (
                <EmptyState label="trophy" />
              )}
            </PulseSection>
          </>
        )}
      </div>
    </div>
  )
}
