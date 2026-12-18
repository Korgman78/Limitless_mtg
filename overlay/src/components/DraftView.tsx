import React, { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronUp, Sparkles, RefreshCw, Shield, Layers } from 'lucide-react'
import type { DraftOverlayState } from '../core/arenaStateMachine'
import type { ScoredOption } from '../core/draftEngineV2'
import { ManaPips, PairBadge } from './ManaPips'

interface DraftViewProps {
  draft: DraftOverlayState | null
  demoMode?: boolean
  onSimulatePick?: (cardName: string) => void
}

const WHEEL_BADGE: Record<ScoredOption['wheelStatus'], { label: string; cls: string } | null> = {
  unlikely: { label: 'Gone', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  possible: { label: '50/50', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  likely: { label: 'Wheel', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  unknown: null,
}

const ContributionBar: React.FC<{ label: string; value: number }> = ({ label, value }) => {
  const clamped = Math.max(-2.5, Math.min(2.5, value))
  const widthPct = Math.min(100, (Math.abs(clamped) / 2.5) * 100)
  const pos = value >= 0
  return (
    <div className="flex items-center gap-2 text-[10px]">
      <span className="w-24 text-slate-400 truncate">{label}</span>
      <div className="flex-1 h-1.5 bg-slate-800/90 rounded-full overflow-hidden flex items-center">
        <div
          className={`h-full rounded-full ${pos ? 'bg-emerald-400' : 'bg-rose-400'}`}
          style={{ width: `${Math.max(4, widthPct)}%` }}
        />
      </div>
      <span className={`w-10 text-right font-mono font-bold ${pos ? 'text-emerald-300' : 'text-rose-300'}`}>
        {value >= 0 ? '+' : ''}
        {value.toFixed(2)}
      </span>
    </div>
  )
}

export const DraftView: React.FC<DraftViewProps> = ({ draft, demoMode, onSimulatePick }) => {
  const [expandedCard, setExpandedCard] = useState<string | null>(null)

  if (!draft || !draft.currentRecommendation) {
    return (
      <div className="p-4 text-center space-y-2">
        <div className="w-9 h-9 mx-auto rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-indigo-400">
          <Layers size={18} />
        </div>
        <p className="text-xs font-bold text-slate-200">Aucun booster actif</p>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Lance un Premier / Quick / Trad Draft sur MTG Arena ou clique sur <strong className="text-indigo-300">Démo</strong> en haut pour simuler le moteur V2.
        </p>
      </div>
    )
  }

  const rec = draft.currentRecommendation
  const { seat } = rec

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ── Soft-Lock Seat HUD ── */}
      <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-900/70 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/40 text-[10px] font-black text-indigo-200 font-mono">
              {draft.setCode} · P{rec.pack + 1}P{rec.pick + 1}
            </span>
            <span className="text-[10px] font-semibold text-slate-400">{rec.phaseName}</span>
          </div>
          <span className="text-[10px] font-mono text-slate-400">
            Pool <strong className="text-slate-200">{seat.totalCards}</strong>
          </span>
        </div>

        {/* Top 3 Soft-Lock pairs */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 flex-wrap">
            {seat.topPairs.map((p, idx) => (
              <PairBadge key={p.pair} pair={p.pair} weightPct={p.weight * 100} primary={idx === 0 && seat.poolStrength > 0.15} />
            ))}
          </div>
          <div className="flex items-center gap-1 shrink-0" title="Force du verrouillage Soft-Lock">
            <span className="text-[9px] uppercase tracking-wider text-slate-500 font-bold">Lock</span>
            <div className="w-10 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-400 to-emerald-400 rounded-full"
                style={{ width: `${Math.round(seat.poolStrength * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Mini seat curve + removals + fixers */}
        <div className="grid grid-cols-4 gap-1.5 pt-0.5 text-[10px]">
          <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 px-2 py-1 flex items-center justify-between">
            <span className="text-slate-500">≤2</span>
            <span className="font-mono font-bold text-slate-200">{seat.seatCurve[0].toFixed(0)}</span>
          </div>
          <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 px-2 py-1 flex items-center justify-between">
            <span className="text-slate-500">3–4</span>
            <span className="font-mono font-bold text-slate-200">
              {(seat.seatCurve[1] + seat.seatCurve[2]).toFixed(0)}
            </span>
          </div>
          <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 px-2 py-1 flex items-center justify-between">
            <span className="text-rose-400/90">Rem</span>
            <span className="font-mono font-bold text-rose-200">{seat.seatRemovals.toFixed(0)}</span>
          </div>
          <div className="rounded-lg bg-slate-950/70 border border-slate-800/80 px-2 py-1 flex items-center justify-between">
            <span className="text-cyan-400/90">Fix</span>
            <span className="font-mono font-bold text-cyan-200">{seat.fixerCount}</span>
          </div>
        </div>

        {/* Day 0–2 low-volume confidence guardrail */}
        {rec.confidence !== 'high' && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200">
            <AlertTriangle size={12} className="shrink-0 text-amber-400" />
            <span>
              {rec.confidence === 'low'
                ? 'Volume Day 0–1 faible : stats GIH WR encore bruitées.'
                : 'Volume intermédiaire : confiance modérée sur les pair WR.'}
            </span>
          </div>
        )}
      </div>

      {/* ── Ranked Booster List ── */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {rec.options.map((opt) => {
          const isTop1 = opt.rank === 1
          const isTop3 = opt.rank <= 3
          const isOpen = expandedCard === opt.name
          const probPct = Math.round(opt.prob * 100)
          const wheelBadge = WHEEL_BADGE[opt.wheelStatus]

          return (
            <div
              key={opt.name}
              className={`rounded-xl border transition-colors ${
                isTop1
                  ? 'bg-emerald-950/80 border-emerald-500/50 shadow-sm shadow-emerald-950/50'
                  : isTop3
                    ? 'bg-slate-900/90 border-indigo-500/35'
                    : 'bg-slate-900/65 border-slate-800/80'
              }`}
            >
              <button
                type="button"
                onClick={() => setExpandedCard(isOpen ? null : opt.name)}
                className="w-full text-left px-2.5 py-2 flex items-start gap-2"
              >
                {/* Rank pill */}
                <span
                  className={`mt-0.5 w-5 h-5 rounded-md text-[10px] font-black font-mono flex items-center justify-center shrink-0 ${
                    isTop1
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                      : isTop3
                        ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/40'
                        : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {opt.rank}
                </span>

                {/* Main card info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ManaPips colors={opt.card.colors} size="xs" />
                      <span
                        className={`text-xs font-bold truncate ${
                          isTop1 ? 'text-white' : isTop3 ? 'text-slate-100' : 'text-slate-300'
                        }`}
                      >
                        {opt.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-[11px] font-mono font-black ${
                          isTop1 ? 'text-emerald-300' : isTop3 ? 'text-indigo-300' : 'text-slate-400'
                        }`}
                      >
                        {probPct}%
                      </span>
                      {isOpen ? <ChevronUp size={12} className="text-slate-500" /> : <ChevronDown size={12} className="text-slate-500" />}
                    </div>
                  </div>

                  {/* Softmax confidence bar */}
                  <div className="mt-1 h-1 w-full bg-slate-800/90 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        isTop1 ? 'bg-emerald-400' : isTop3 ? 'bg-indigo-400' : 'bg-slate-600'
                      }`}
                      style={{ width: `${Math.max(3, probPct)}%` }}
                    />
                  </div>

                  {/* Key metrics & role tags */}
                  <div className="mt-1.5 flex items-center flex-wrap gap-1 text-[10px]">
                    <span className="font-mono text-slate-300">
                      WR{' '}
                      <strong className={opt.wrDeltaVsMean >= 1.5 ? 'text-emerald-300' : opt.wrDeltaVsMean <= -2 ? 'text-rose-300' : 'text-slate-100'}>
                        {opt.seatWr.toFixed(1)}%
                      </strong>
                    </span>
                    {opt.card.alsa !== null && (
                      <span className="font-mono text-slate-400">· ALSA {opt.card.alsa.toFixed(1)}</span>
                    )}
                    {opt.wheeledFromEarlier && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 font-bold text-[9px]">
                        <RefreshCw size={8} /> Wheeled!
                      </span>
                    )}
                    {!opt.wheeledFromEarlier && wheelBadge && (
                      <span className={`px-1 py-0.2 rounded border text-[9px] font-semibold ${wheelBadge.cls}`}>
                        {wheelBadge.label}
                      </span>
                    )}
                    {opt.card.isHybrid && (
                      <span className="px-1 py-0.2 rounded bg-violet-500/20 border border-violet-400/35 text-violet-200 text-[9px] font-semibold">
                        Hyb
                      </span>
                    )}
                    {opt.card.isRemoval && (
                      <span className="px-1 py-0.2 rounded bg-rose-500/15 border border-rose-400/30 text-rose-200 text-[9px] font-semibold">
                        Rem
                      </span>
                    )}
                    {opt.card.isFixer && (
                      <span className="px-1 py-0.2 rounded bg-teal-500/15 border border-teal-400/30 text-teal-200 text-[9px] font-semibold">
                        Fix
                      </span>
                    )}
                    {opt.synergyPartners.length > 0 && (
                      <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[9px] font-semibold">
                        <Sparkles size={8} /> Syn
                      </span>
                    )}
                  </div>
                </div>
              </button>

              {/* Expandable Explainability Drawer */}
              {isOpen && (
                <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-800/70 space-y-1.5 bg-slate-950/45 rounded-b-xl">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Décomposition V2 (vs moyenne booster)</span>
                    <span className="font-mono text-slate-300">
                      Global {opt.card.wrGlobal.toFixed(1)}% · CMC {opt.card.cmc}
                    </span>
                  </div>
                  <ContributionBar label="Qualité & Wheel" value={opt.contributions.qualityAndWheel} />
                  <ContributionBar label="Fit Siège" value={opt.contributions.seatFit} />
                  <ContributionBar label="Synergie Pool" value={opt.contributions.synergy} />
                  <ContributionBar label="Courbe / Rem." value={opt.contributions.curveAndRemoval} />
                  <ContributionBar label="Fixing / Mana" value={opt.contributions.fixingAndMana} />

                  {opt.synergyPartners.length > 0 && (
                    <div className="pt-1 text-[10px] text-amber-200/90 flex items-start gap-1">
                      <Sparkles size={11} className="shrink-0 mt-0.5 text-amber-400" />
                      <span>
                        Synergie avec :{' '}
                        {opt.synergyPartners
                          .map((p) => `${p.name} (×${p.lift.toFixed(2)})`)
                          .join(', ')}
                      </span>
                    </div>
                  )}

                  {demoMode && onSimulatePick && (
                    <div className="pt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedCard(null)
                          onSimulatePick(opt.name)
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-400/50 text-[10px] font-bold text-indigo-100 inline-flex items-center gap-1"
                      >
                        <Shield size={10} /> Simuler ce pick
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
