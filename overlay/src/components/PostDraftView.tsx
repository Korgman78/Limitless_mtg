import React from 'react'
import { Award, GitCompare, ArrowRight } from 'lucide-react'
import type { PostDraftReview } from '../core/arenaStateMachine'
import { PairBadge } from './ManaPips'

interface PostDraftViewProps {
  review: PostDraftReview | null
}

export const PostDraftView: React.FC<PostDraftViewProps> = ({ review }) => {
  if (!review) {
    return (
      <div className="p-4 text-center space-y-2">
        <div className="w-9 h-9 mx-auto rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-emerald-400">
          <Award size={18} />
        </div>
        <p className="text-xs font-bold text-slate-200">Aucun bilan de draft disponible</p>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Généré automatiquement à la fin d’un draft : score d’adhésion au modèle V2 et Top 5 des picks divergents pour débriefer.
        </p>
      </div>
    )
  }

  const scoreTone =
    review.adherenceScore >= 75
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/15'
      : review.adherenceScore >= 55
        ? 'text-cyan-300 border-cyan-500/40 bg-cyan-500/15'
        : 'text-amber-300 border-amber-500/40 bg-amber-500/15'

  return (
    <div className="flex flex-col h-full min-h-0 overflow-y-auto px-3 py-2.5 space-y-3">
      {/* Adherence Score Card */}
      <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Bilan Draft · {review.setCode}
            </div>
            <div className="text-xs font-bold text-white mt-0.5">
              Adhésion au modèle V2 ({review.totalPicks} picks)
            </div>
          </div>
          <div className={`px-2.5 py-1 rounded-xl border text-center ${scoreTone}`}>
            <div className="text-base font-black font-mono leading-none">{review.adherenceScore}</div>
            <div className="text-[8px] uppercase font-bold opacity-80">/ 100</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 px-2 py-1.5 text-center">
            <div className="text-slate-500 text-[9px]">Accord Top-1</div>
            <div className="font-mono font-black text-emerald-300">{review.top1AgreementPct}%</div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 px-2 py-1.5 text-center">
            <div className="text-slate-500 text-[9px]">Accord Top-3</div>
            <div className="font-mono font-black text-indigo-300">{review.top3AgreementPct}%</div>
          </div>
          <div className="rounded-lg bg-slate-950/75 border border-slate-800 px-2 py-1.5 text-center">
            <div className="text-slate-500 text-[9px]">Log-Prob</div>
            <div className="font-mono font-black text-slate-200">{review.meanLogProb.toFixed(2)}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          <span className="text-[10px] text-slate-500 font-semibold">Siège final :</span>
          {review.finalSeat.topPairs.slice(0, 2).map((p, idx) => (
            <PairBadge key={p.pair} pair={p.pair} weightPct={p.weight * 100} primary={idx === 0} />
          ))}
        </div>
      </div>

      {/* Top 5 Divergent Picks */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
          <GitCompare size={12} className="text-indigo-400" />
          Picks clés à débriefer ({review.divergentPicks.length})
        </div>

        {review.divergentPicks.length === 0 ? (
          <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 text-[11px] text-emerald-200 text-center font-semibold">
            Alignement parfait : aucun écart notable avec le modèle V2 !
          </div>
        ) : (
          review.divergentPicks.map((p) => (
            <div
              key={`${p.pack}-${p.pick}`}
              className="rounded-xl bg-slate-900/70 border border-slate-800 p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="px-1.5 py-0.5 rounded bg-slate-800 font-mono font-bold text-slate-200">
                  P{p.pack + 1}P{p.pick + 1}
                </span>
                <span className="text-slate-400">
                  Ton pick : <strong className="text-amber-300">#{p.playerRank}</strong> ({Math.round(p.playerProb * 100)}%)
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="text-slate-300 font-semibold truncate">{p.playerPick}</span>
                <ArrowRight size={11} className="text-slate-500 shrink-0" />
                <span className="text-emerald-300 font-bold truncate">{p.modelTop1}</span>
              </div>

              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span className="truncate pr-2">{p.topReason}</span>
                <span className="font-mono shrink-0 text-emerald-300">
                  V2 {Math.round(p.modelTop1Prob * 100)}%
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
