import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowRight, Check, Compass, Crown, HelpCircle, Loader2,
  RefreshCw, RotateCcw, Sparkles, Target, Zap,
} from 'lucide-react'
import { getCardImage } from '../../utils/helpers'
import { haptics } from '../../utils/haptics'
import CardImage from '../Common/CardImage'
import { ManaIcons, Tooltip } from '../Common'
import { useCards } from '../../queries/useCards'
import { useFormatFlex } from '../../queries/useFormatFlex'
import { useFormatNiche } from '../../queries/useFormatNiche'
import { useDraftDrillPool, type DraftSessionMeta } from '../../queries/useDraftPractice'
import {
  buildDrillSpots, packWrPercentile,
  type DrillCardStats, type DrillMode, type DrillSpot,
} from '../../utils/draftDrills'

const PRACTICE_FORMAT = 'PremierDraft'

interface DraftDrillViewProps {
  activeSet: string
  sessions: DraftSessionMeta[]
  initialMode: DrillMode
  onBackToLobby: () => void
}

interface DrillAnswer {
  spotNum: number
  spot: DrillSpot
  yourPick: string
  agreed: boolean
  yourWr: number | null
  mythicWr: number | null
  topWr: number | null
  yourPct: number | null
  mythicPct: number | null
}

const wrColor = (wr: number | null, mean: number) => {
  if (wr == null) return 'text-slate-400'
  if (wr >= mean + 2.5) return 'text-emerald-400'
  if (wr >= mean) return 'text-cyan-300'
  if (wr >= mean - 2.0) return 'text-slate-300'
  return 'text-rose-400'
}

export const DraftDrillView: React.FC<DraftDrillViewProps> = ({
  activeSet,
  sessions,
  initialMode,
  onBackToLobby,
}) => {
  const [mode, setMode] = useState<DrillMode>(initialMode)
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 1_000_000) + 1)
  const [idx, setIdx] = useState(0)
  const [picked, setPicked] = useState<{ name: string; idx: number } | null>(null)
  const [answers, setAnswers] = useState<DrillAnswer[]>([])
  const [recapFilter, setRecapFilter] = useState<'all' | 'diverged'>('all')
  const [zoomedCard, setZoomedCard] = useState<string | null>(null)

  const { data: cardsResult, isLoading: cardsLoading } = useCards(activeSet, PRACTICE_FORMAT, 'Global')
  const { data: flexData } = useFormatFlex(activeSet, PRACTICE_FORMAT, true)
  const { data: nicheData } = useFormatNiche(activeSet, PRACTICE_FORMAT, true)
  const { data: drillCandidates = [], isLoading: poolLoading } = useDraftDrillPool(
    activeSet,
    PRACTICE_FORMAT,
    sessions,
    seed,
    sessions.length > 0,
  )

  const { cardsByName, globalMeanWr } = useMemo(() => {
    const map = new Map<string, DrillCardStats>()
    const list = cardsResult?.cards || []
    for (const c of list) {
      const wr = c.gih_wr != null && c.gih_wr > 0 ? Number(c.gih_wr) : null
      const alsa = c.alsa != null && c.alsa > 0 ? Number(c.alsa) : null
      map.set(c.name, {
        name: c.name,
        wr,
        alsa,
        colors: c.colors || '',
        rarity: c.rarity || 'common',
      })
    }
    return {
      cardsByName: map,
      globalMeanWr: cardsResult?.globalMeanWR ?? 55.0,
    }
  }, [cardsResult])

  const spots = useMemo(
    () => buildDrillSpots(drillCandidates, cardsByName, globalMeanWr, mode, seed, 10),
    [drillCandidates, cardsByName, globalMeanWr, mode, seed],
  )

  const finished = spots.length > 0 && answers.length >= spots.length
  const current: DrillSpot | null = !finished ? (spots[idx] ?? null) : null

  const startFreshSprint = (nextMode: DrillMode = mode) => {
    haptics.medium()
    setMode(nextMode)
    setSeed((s) => s + 17 + Math.floor(Math.random() * 997))
    setIdx(0)
    setPicked(null)
    setAnswers([])
    setRecapFilter('all')
    setZoomedCard(null)
  }

  const handlePick = (cardName: string, optIdx: number) => {
    if (!current || picked) return
    haptics.light()
    setPicked({ name: cardName, idx: optIdx })
  }

  const advance = useCallback(() => {
    if (!current || !picked) return
    haptics.selection()
    const yourWr = cardsByName.get(picked.name)?.wr ?? null
    const mythicWr = cardsByName.get(current.mythicPick)?.wr ?? null
    const answer: DrillAnswer = {
      spotNum: idx + 1,
      spot: current,
      yourPick: picked.name,
      agreed: picked.name === current.mythicPick,
      yourWr,
      mythicWr,
      topWr: current.topWr,
      yourPct: packWrPercentile(picked.name, current.options, cardsByName),
      mythicPct: packWrPercentile(current.mythicPick, current.options, cardsByName),
    }
    setAnswers((prev) => [...prev, answer])
    setPicked(null)
    setIdx((i) => i + 1)
  }, [current, picked, cardsByName, idx])

  // Keyboard shortcuts: Escape closes card zoom lightbox; Right Arrow / Enter advances after reveal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (zoomedCard) {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setZoomedCard(null)
        }
        return
      }
      if (!picked || finished) return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        advance()
      } else if (
        e.key === 'Enter' &&
        !(e.target instanceof HTMLElement && e.target.closest('button, a, input, select, textarea'))
      ) {
        e.preventDefault()
        advance()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [picked, finished, zoomedCard, advance])

  const renderRoleBadge = (cardName: string) => {
    const isFlex = flexData?.flexNames.has(cardName)
    const niche = nicheData?.nicheByName[cardName]
    if (isFlex) {
      return (
        <Tooltip tapToOpen content={<div className="max-w-[210px] text-[10px] leading-relaxed"><strong className="text-emerald-300">FLEX card:</strong> performs consistently across almost every archetype — keeps you open early.</div>}>
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-[9px] font-black text-emerald-300 cursor-help">
            FLEX
          </span>
        </Tooltip>
      )
    }
    if (niche) {
      return (
        <Tooltip tapToOpen content={<div className="max-w-[210px] text-[10px] leading-relaxed"><strong className="text-amber-300">NICHE ({niche.home}):</strong> overperforms strongly in {niche.home} (+{niche.gap.toFixed(1)} pts vs other pairs), ordinary elsewhere.</div>}>
          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-[9px] font-black text-amber-300 cursor-help">
            NICHE · {niche.home}
          </span>
        </Tooltip>
      )
    }
    return null
  }

  const loading = poolLoading || cardsLoading

  if (loading) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
        <Loader2 className="animate-spin text-emerald-400" size={38} strokeWidth={1.5} />
        <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">
          Curating {mode === 'p1p1' ? 'tough Pack 1 openers' : 'late-signal decision spots'}…
        </p>
      </div>
    )
  }

  if (spots.length === 0) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
        <Target size={40} className="text-slate-700" />
        <p className="text-sm font-bold text-slate-300">Not enough draft spots available for this set yet.</p>
        <button
          type="button"
          onClick={onBackToLobby}
          className="mt-1 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 transition-colors"
        >
          Back to Draft Stats &amp; Practice
        </button>
      </div>
    )
  }

  // ── SPRINT RECAP ────────────────────────────────────────────────────────────
  if (finished) {
    const agreedCount = answers.filter((a) => a.agreed).length
    const yourPcts = answers.map((a) => a.yourPct).filter((v): v is number => v != null)
    const mythicPcts = answers.map((a) => a.mythicPct).filter((v): v is number => v != null)
    const avgYourPct = yourPcts.length ? Math.round(yourPcts.reduce((s, v) => s + v, 0) / yourPcts.length) : null
    const avgMythicPct = mythicPcts.length ? Math.round(mythicPcts.reduce((s, v) => s + v, 0) / mythicPcts.length) : null
    const visibleAnswers = recapFilter === 'diverged' ? answers.filter((a) => !a.agreed) : answers
    const otherMode: DrillMode = mode === 'p1p1' ? 'signals' : 'p1p1'

    return (
      <div className="absolute inset-0 overflow-y-auto px-4 md:px-6 py-5">
        <div className="max-w-4xl mx-auto space-y-5">
          {/* Header summary */}
          <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-slate-900/95 via-slate-950 to-emerald-950/20 p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-emerald-400">
                  {mode === 'p1p1' ? <Zap size={12} /> : <Compass size={12} />}
                  {mode === 'p1p1' ? 'P1P1 Tough Openers' : 'Read the Signals · P1P5–P1P8'} · Sprint Complete
                </span>
                <h3 className="text-xl md:text-2xl font-black text-white mt-1">
                  Your {answers.length}-Spot Decision Breakdown
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  No letter grade — compare your pick quality and trade-offs against Mythic trophy runs and raw card data.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => startFreshSprint(mode)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black transition-colors"
                >
                  <RefreshCw size={13} /> New Sprint
                </button>
                <button
                  type="button"
                  onClick={() => startFreshSprint(otherMode)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition-colors"
                >
                  Try {otherMode === 'p1p1' ? 'P1P1 Openers' : 'Read the Signals'}
                </button>
              </div>
            </div>

            {/* 2 honest KPI cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Avg Pack WR Percentile
                  <Tooltip tapToOpen content={
                    <div className="max-w-[240px] text-[10px] leading-relaxed">
                      Measures how close your pick was to the highest GIH WR card in each pack (100% = highest WR in pack). Comparing yours vs the Mythic player shows whether divergences favored raw power or flexibility/signals.
                    </div>
                  }>
                    <button type="button" aria-label="About Avg Pack WR Percentile" className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help">
                      <HelpCircle size={12} />
                    </button>
                  </Tooltip>
                </div>
                <div className="mt-1.5 flex items-baseline gap-4">
                  <div>
                    <span className="text-2xl font-black text-white tabular-nums">{avgYourPct ?? '—'}%</span>
                    <span className="ml-1.5 text-[11px] font-semibold text-indigo-300">You</span>
                  </div>
                  <div className="text-slate-600">vs</div>
                  <div>
                    <span className="text-2xl font-black text-amber-300 tabular-nums">{avgMythicPct ?? '—'}%</span>
                    <span className="ml-1.5 text-[11px] font-semibold text-amber-300/80">Mythic ref</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Mythic Alignment
                  <Tooltip tapToOpen content={
                    <div className="max-w-[240px] text-[10px] leading-relaxed">
                      How often you picked the exact same card as the Mythic trophy player. Even top Mythic players disagree on close picks — inspect divergences below rather than chasing 10/10.
                    </div>
                  }>
                    <button type="button" aria-label="About Mythic Alignment" className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help">
                      <HelpCircle size={12} />
                    </button>
                  </Tooltip>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-2xl font-black text-white tabular-nums">{agreedCount} / {answers.length}</span>
                  <span className="text-xs text-slate-400">
                    ({answers.length - agreedCount} divergence{answers.length - agreedCount === 1 ? '' : 's'} to inspect)
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Spot-by-spot review list */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-300">Spot-by-Spot Review</h4>
              <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setRecapFilter('all')}
                  className={`px-2.5 py-1 rounded-md transition-colors ${recapFilter === 'all' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  All ({answers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRecapFilter('diverged')}
                  className={`px-2.5 py-1 rounded-md transition-colors ${recapFilter === 'diverged' ? 'bg-amber-500/20 text-amber-200' : 'text-slate-400 hover:text-slate-200'}`}
                >
                  Divergences ({answers.length - agreedCount})
                </button>
              </div>
            </div>

            {visibleAnswers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                You matched the Mythic reference on every single spot in this sprint!
              </div>
            ) : (
              <div className="space-y-2">
                {visibleAnswers.map((a) => (
                  <div
                    key={a.spot.id}
                    className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center gap-3 ${
                      a.agreed ? 'border-emerald-500/20 bg-slate-900/50' : 'border-amber-500/25 bg-slate-900/75'
                    }`}
                  >
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black ${
                        a.agreed ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                      }`}>
                        {a.agreed ? <Check size={12} /> : `#${a.spotNum}`}
                      </span>
                      <div>
                        <div className="text-[11px] font-black text-white">
                          P{a.spot.packNumber}P{a.spot.pickNumber}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {a.spot.rankLabel}
                          {a.spot.finalColors ? ` · ${a.spot.finalColors}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                      <div className="flex items-center gap-2 rounded-lg bg-slate-950/70 border border-indigo-500/25 px-2.5 py-1.5 min-w-0">
                        <CardImage src={getCardImage(a.yourPick)} alt={a.yourPick} className="w-7 h-10 rounded object-cover shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[9px] font-black uppercase tracking-wider text-indigo-300">You</div>
                          <div className="text-xs font-bold text-white truncate">{a.yourPick}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {a.yourWr != null ? `${a.yourWr.toFixed(1)}% WR` : '—'}
                            {cardsByName.get(a.yourPick)?.alsa != null ? ` · ALSA ${cardsByName.get(a.yourPick)!.alsa!.toFixed(1)}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 rounded-lg bg-slate-950/70 border border-amber-500/25 px-2.5 py-1.5 min-w-0">
                        <CardImage src={getCardImage(a.spot.mythicPick)} alt={a.spot.mythicPick} className="w-7 h-10 rounded object-cover shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[9px] font-black uppercase tracking-wider text-amber-300">Mythic Ref</div>
                          <div className="text-xs font-bold text-white truncate">{a.spot.mythicPick}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {a.mythicWr != null ? `${a.mythicWr.toFixed(1)}% WR` : '—'}
                            {cardsByName.get(a.spot.mythicPick)?.alsa != null ? ` · ALSA ${cardsByName.get(a.spot.mythicPick)!.alsa!.toFixed(1)}` : ''}
                          </div>
                        </div>
                      </div>
                    </div>

                    {a.spot.topWrCard && a.spot.topWrCard !== a.yourPick && a.spot.topWrCard !== a.spot.mythicPick && (
                      <div className="text-[10px] text-emerald-300/90 sm:text-right shrink-0">
                        <div className="font-black uppercase tracking-wider text-[9px] text-emerald-400">Top WR</div>
                        <div className="font-bold truncate max-w-[140px]">{a.spot.topWrCard}</div>
                        <div className="font-mono">{a.topWr?.toFixed(1)}%</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-center pt-2 pb-6">
            <button
              type="button"
              onClick={onBackToLobby}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold text-slate-300 transition-colors"
            >
              <RotateCcw size={13} /> Back to Sprint Lobby
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!current) return null

  // Build lookup of late signals and unique pack indices (prevents duplicate foil/non-foil double-badges)
  const signalMap = new Map(current.lateSignals.map((s) => [s.name, s]))
  const mythicIdx = picked?.name === current.mythicPick ? picked.idx : current.options.indexOf(current.mythicPick)
  const topWrIdx =
    picked?.name === current.topWrCard
      ? picked.idx
      : current.topWrCard
        ? current.options.indexOf(current.topWrCard)
        : -1

  const yourStat = picked ? cardsByName.get(picked.name) : null
  const mythicStat = cardsByName.get(current.mythicPick)
  const topWrStat = current.topWrCard ? cardsByName.get(current.topWrCard) : null
  const showDistinctTopWr =
    !!picked &&
    !!current.topWrCard &&
    current.topWrCard !== picked.name &&
    current.topWrCard !== current.mythicPick

  // Pedagogical 1-sentence coaching takeaway shown after reveal
  const coachNote = (() => {
    if (!picked) return null
    if (mode === 'p1p1') {
      if (current.wrGap != null && current.wrGap <= 1.8) {
        return `Close opener: only ${current.wrGap.toFixed(1)} pts separate the top two cards by GIH WR — FLEX staying-open value and archetype preference matter as much as raw power.`
      }
      return `Compare your pick's GIH WR and FLEX/NICHE profile against both the Mythic reference and the pack's highest WR card.`
    }
    const topSig = current.lateSignals[0]
    if (topSig) {
      return `Late signal in this pack: ${topSig.name} (ALSA ${topSig.alsa.toFixed(1)}, ${topSig.wr.toFixed(1)}% WR) is still here at Pick ${current.pickNumber} (+${topSig.picksLate.toFixed(1)} picks late${topSig.isOffColor ? ', off-color from your first picks' : ''}).`
    }
    return `Weigh staying disciplined in your first picks' colors against taking the highest-impact card left in the pack.`
  })()

  return (
    <div className="absolute inset-0 flex flex-col">
      {/* Top progress & mode bar */}
      <div className="px-4 md:px-6 pt-3 pb-2 flex-shrink-0 border-b border-slate-800/60 bg-slate-950/60">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-black uppercase tracking-wider text-emerald-300 shrink-0">
                {mode === 'p1p1' ? <Zap size={11} /> : <Compass size={11} />}
                {mode === 'p1p1' ? 'P1P1 Tough Openers' : 'Read the Signals'}
              </span>
              <span className="text-[11px] font-black text-slate-200 truncate">
                Pack {current.packNumber} · Pick {current.pickNumber}
              </span>
              <Tooltip tapToOpen content={
                mode === 'p1p1' ? (
                  <div className="max-w-[260px] text-[10px] leading-relaxed space-y-1">
                    <p><strong className="text-white">P1P1 Tough Openers:</strong> Real Mythic Pack 1 Pick 1s filtered to remove obvious A+ bombs (3+ pt gaps) and prioritize close decisions.</p>
                    <p>The Mythic player&apos;s pick is shown as a <strong>reference point</strong> alongside raw GIH WR and FLEX/NICHE tags — not an absolute right/wrong grade.</p>
                  </div>
                ) : (
                  <div className="max-w-[270px] text-[10px] leading-relaxed space-y-1">
                    <p><strong className="text-white">Read the Signals (P1P5–P1P8):</strong> Inspect the seat&apos;s first picks above, then decide whether to stay in lane or pivot on a late signal.</p>
                    <p><strong className="text-cyan-300">Late Signal:</strong> a strong card seen at least 1.5 picks past its average ALSA — a clue that color may be open from your right.</p>
                  </div>
                )
              }>
                <button type="button" aria-label="About this drill" className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help shrink-0">
                  <HelpCircle size={13} />
                </button>
              </Tooltip>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                Spot {idx + 1} / {spots.length}
              </span>
              <button
                type="button"
                onClick={onBackToLobby}
                className="text-[10px] font-bold uppercase tracking-wider text-slate-400 hover:text-white px-2 py-1 rounded-md bg-slate-900 border border-slate-800 transition-colors"
              >
                Exit
              </button>
            </div>
          </div>

          <div className="h-1.5 bg-slate-900 rounded-full overflow-hidden">
            <motion.div
              className="h-full bg-gradient-to-r from-emerald-500 to-cyan-400"
              animate={{ width: `${((idx + (picked ? 1 : 0)) / spots.length) * 100}%` }}
              transition={{ type: 'spring', stiffness: 140, damping: 22 }}
            />
          </div>
        </div>
      </div>

      {/* Mandatory Prior Picks Strip for Read-the-Signals mode */}
      {mode === 'signals' && current.priorPicks.length > 0 && (
        <div className="px-4 md:px-6 py-2.5 flex-shrink-0 border-b border-slate-800/70 bg-slate-900/50">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-black uppercase tracking-wider text-cyan-300">
                Seat&apos;s first {current.priorPicks.length} picks
              </span>
              <Tooltip tapToOpen content={
                <div className="max-w-[240px] text-[10px] leading-relaxed">
                  Exact cards taken in P1P1–P1P{current.priorPicks.length} before this pack arrived. Tap any thumbnail to zoom in.
                </div>
              }>
                <button type="button" aria-label="About prior picks" className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help">
                  <HelpCircle size={12} />
                </button>
              </Tooltip>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {current.priorPicks.map((name, i) => (
                <button
                  key={`${name}-${i}`}
                  type="button"
                  onClick={() => setZoomedCard(name)}
                  title={`P1P${i + 1}: ${name}`}
                  className="group relative shrink-0 rounded-md overflow-hidden border border-slate-700/80 hover:border-cyan-400 transition-all"
                >
                  <CardImage
                    src={getCardImage(name)}
                    alt={name}
                    className="h-14 w-10 sm:h-16 sm:w-[46px] object-cover bg-slate-950"
                  />
                  <span className="absolute bottom-0 inset-x-0 bg-slate-950/85 text-[8px] font-black text-center text-slate-300 py-0.5">
                    P{i + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pack Grid */}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ type: 'spring', stiffness: 260, damping: 28 }}
            className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2.5 md:gap-3 max-w-6xl mx-auto pb-4"
          >
            {current.options.map((name, optIdx) => {
              const isYou = picked?.idx === optIdx
              const isMythic = !!picked && optIdx === mythicIdx
              const isTopWr = !!picked && optIdx === topWrIdx
              const signal = picked && optIdx === current.options.indexOf(name) ? signalMap.get(name) : undefined
              const stat = cardsByName.get(name)
              const dim = !!picked && !isYou && !isMythic && !isTopWr && !signal

              const ringCls = isYou
                ? 'ring-2 ring-indigo-400 shadow-[0_0_20px_rgba(99,102,241,0.45)]'
                : isMythic
                  ? 'ring-2 ring-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.35)]'
                  : isTopWr
                    ? 'ring-2 ring-emerald-400/80'
                    : signal
                      ? 'ring-1 ring-cyan-400/70'
                      : 'ring-1 ring-slate-800 hover:ring-emerald-400/60'

              return (
                <button
                  key={`${name}-${optIdx}`}
                  type="button"
                  onClick={() => (picked ? setZoomedCard(name) : handlePick(name, optIdx))}
                  title={picked ? `Tap to zoom ${name}` : `Pick ${name}`}
                  className={`group relative rounded-xl overflow-hidden bg-slate-900 text-left transition-all cursor-pointer ${ringCls} ${
                    dim ? 'opacity-35 scale-[0.98] hover:opacity-75' : picked ? '' : 'hover:-translate-y-0.5'
                  }`}
                >
                  <CardImage
                    src={getCardImage(name)}
                    alt={name}
                    className="w-full aspect-[488/680] object-cover bg-slate-950"
                  />

                  {picked && (
                    <>
                      {/* Stacked tags anchored ABOVE bottom stat bar so card titles at top stay 100% readable */}
                      <div className="absolute bottom-7 left-1.5 flex flex-wrap items-center gap-1 max-w-[calc(100%-0.75rem)]">
                        {isYou && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500 text-white text-[9px] font-black uppercase tracking-wide shadow-md">
                            You
                          </span>
                        )}
                        {isMythic && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9px] font-black uppercase tracking-wide shadow-md">
                            Mythic
                          </span>
                        )}
                        {isTopWr && !isYou && !isMythic && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950 text-[9px] font-black uppercase tracking-wide shadow-md">
                            Top WR
                          </span>
                        )}
                        {signal && (
                          <span className="px-1.5 py-0.5 rounded bg-cyan-400 text-slate-950 text-[8px] font-black uppercase tracking-wide shadow-md">
                            +{signal.picksLate.toFixed(1)} late
                          </span>
                        )}
                      </div>

                      {/* Bottom stats strip */}
                      <div className="absolute bottom-0 inset-x-0 bg-slate-950/95 backdrop-blur-sm px-1.5 sm:px-2 py-1 flex items-center justify-between gap-1 text-[9px] sm:text-[10px] font-mono">
                        <span className={`font-black ${wrColor(stat?.wr ?? null, globalMeanWr)}`}>
                          {stat?.wr != null ? `${stat.wr.toFixed(1)}%` : '—'}
                        </span>
                        <span className="text-slate-300">
                          {stat?.alsa != null ? `ALSA ${stat.alsa.toFixed(1)}` : ''}
                        </span>
                      </div>
                    </>
                  )}
                </button>
              )
            })}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Multi-Signal Coach Reveal Bar (compact on mobile so revealed pack stays visible) */}
      <AnimatePresence>
        {picked && (
          <motion.div
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28 }}
            className="flex-shrink-0 max-h-[42vh] sm:max-h-none overflow-y-auto border-t border-slate-700/80 bg-slate-950/98 backdrop-blur-md px-3 sm:px-4 md:px-6 py-2.5 sm:py-3 shadow-[0_-12px_40px_rgba(0,0,0,0.65)]"
          >
            <div className="max-w-6xl mx-auto space-y-2">
              <div className="flex flex-col lg:flex-row lg:items-center gap-2">
                {/* 2-col compact grid on mobile; 2 or 3 cols on sm+ */}
                <div className={`flex-1 grid grid-cols-2 ${showDistinctTopWr ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-1.5 sm:gap-2`}>
                  {/* Your Pick */}
                  <div className="rounded-xl border border-indigo-500/35 bg-indigo-950/25 px-2.5 sm:px-3 py-1.5 sm:py-2 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[9px] font-black uppercase tracking-wider text-indigo-300">
                        Your pick
                      </span>
                      {renderRoleBadge(picked.name)}
                    </div>
                    <div className="text-[11px] sm:text-xs font-black text-white truncate mt-0.5">{picked.name}</div>
                    <div className="text-[10px] font-mono text-slate-300 mt-0.5 truncate">
                      <span className={wrColor(yourStat?.wr ?? null, globalMeanWr)}>
                        {yourStat?.wr != null ? `${yourStat.wr.toFixed(1)}%` : '—'}
                      </span>
                      {yourStat?.alsa != null && <span className="text-slate-400"> · ALSA {yourStat.alsa.toFixed(1)}</span>}
                    </div>
                  </div>

                  {/* Mythic Reference */}
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 px-2.5 sm:px-3 py-1.5 sm:py-2 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-amber-300 truncate">
                        <Crown size={10} className="shrink-0" /> <span className="truncate">{current.rankLabel}</span>
                        {picked.name === current.mythicPick && (
                          <span className="px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">Match</span>
                        )}
                      </span>
                      {renderRoleBadge(current.mythicPick)}
                    </div>
                    <div className="text-[11px] sm:text-xs font-black text-white truncate mt-0.5">{current.mythicPick}</div>
                    <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono mt-0.5">
                      <span className="truncate">
                        <span className={wrColor(mythicStat?.wr ?? null, globalMeanWr)}>
                          {mythicStat?.wr != null ? `${mythicStat.wr.toFixed(1)}%` : '—'}
                        </span>
                        {mythicStat?.alsa != null && <span className="text-slate-400"> · ALSA {mythicStat.alsa.toFixed(1)}</span>}
                      </span>
                      {mode === 'signals' && current.finalColors && (
                        <span className="inline-flex items-center gap-1 text-[9px] font-sans font-bold text-slate-300 shrink-0">
                          <span className="hidden sm:inline">Ended</span> <ManaIcons colors={current.finalColors} size="sm" />
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Highest WR in pack (compact 1-line row on mobile so reveal bar stays slim) */}
                  {showDistinctTopWr && current.topWrCard && (
                    <div className="col-span-2 sm:col-span-1 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-2.5 sm:px-3 py-1.5 sm:py-2 flex items-center justify-between gap-2 sm:block min-w-0">
                      <div className="flex items-center gap-1.5 sm:justify-between min-w-0">
                        <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-emerald-300 shrink-0">
                          <Sparkles size={10} /> Top WR
                        </span>
                        <span className="sm:hidden text-[11px] font-black text-white truncate">{current.topWrCard}</span>
                        <span className="hidden sm:inline-flex">{renderRoleBadge(current.topWrCard)}</span>
                      </div>
                      <div className="hidden sm:block text-xs font-black text-white truncate mt-0.5">{current.topWrCard}</div>
                      <div className="text-[10px] font-mono text-slate-300 sm:mt-0.5 shrink-0">
                        <span className="text-emerald-400 font-bold">{topWrStat?.wr?.toFixed(1)}%</span>
                        {topWrStat?.alsa != null && <span className="text-slate-400"> · ALSA {topWrStat.alsa.toFixed(1)}</span>}
                      </div>
                    </div>
                  )}
                </div>

                {/* Next CTA */}
                <button
                  type="button"
                  onClick={advance}
                  className="w-full lg:w-auto lg:min-w-[156px] flex items-center justify-center gap-2 px-5 py-2.5 sm:py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-xs font-black uppercase tracking-wider shadow-lg transition-all shrink-0"
                >
                  {idx + 1 >= spots.length ? 'View Recap' : 'Next Spot'}
                  <ArrowRight size={14} />
                </button>
              </div>

              {coachNote && (
                <p className="text-[11px] text-slate-400 leading-snug">
                  {coachNote}
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lightbox zoom for prior pick thumbnails */}
      {zoomedCard && (
        <div
          onClick={() => setZoomedCard(null)}
          className="fixed inset-0 z-[1200] bg-black/75 backdrop-blur-sm flex items-center justify-center p-6 cursor-pointer"
        >
          <div className="max-w-[280px] w-full space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <CardImage
              src={getCardImage(zoomedCard)}
              alt={zoomedCard}
              className="w-full aspect-[488/680] rounded-2xl shadow-2xl border border-slate-700"
            />
            <p className="text-xs font-bold text-slate-300">{zoomedCard}</p>
            <button
              type="button"
              onClick={() => setZoomedCard(null)}
              className="text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-white"
            >
              Tap anywhere to close
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
