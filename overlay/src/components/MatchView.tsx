import React, { useState } from 'react'
import { Swords, Radar, ShieldAlert, Eye, Layers } from 'lucide-react'
import type { MatchSnapshot } from '../core/matchTracker'
import type { ThreatRadarCard } from '../core/setDataStore'
import { ManaPips } from './ManaPips'

interface MatchViewProps {
  match: MatchSnapshot | null
}

const CAT_BADGE: Record<ThreatRadarCard['category'], { label: string; cls: string }> = {
  removal: { label: 'Removal', cls: 'bg-rose-500/20 text-rose-200 border-rose-500/40' },
  trick: { label: 'Trick', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/40' },
  counter: { label: 'Counter', cls: 'bg-sky-500/20 text-sky-200 border-sky-500/40' },
  flash: { label: 'Flash', cls: 'bg-violet-500/20 text-violet-200 border-violet-500/40' },
}

export const MatchView: React.FC<MatchViewProps> = ({ match }) => {
  const [tab, setTab] = useState<'deck' | 'opponent'>('deck')

  if (!match) {
    return (
      <div className="p-4 text-center space-y-2">
        <div className="w-9 h-9 mx-auto rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-rose-400">
          <Swords size={18} />
        </div>
        <p className="text-xs font-bold text-slate-200">Aucune partie en cours</p>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Bascule automatiquement dès le lancement d’un match Arena : décompte de bibliothèque, probabilités de pioche et Radar Tricks adverses.
        </p>
      </div>
    )
  }

  const openColorChips = Object.entries(match.opponentOpenManaByColor).filter(([, v]) => v > 0)

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Match Header */}
      <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-900/70 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-[10px] font-black text-rose-200 font-mono">
              T{match.turnNumber} · G{match.gameNumber}
            </span>
            <span className="text-slate-300 font-semibold truncate">vs {match.oppName}</span>
          </div>
          <ManaPips colors={match.opponentColors} size="xs" />
        </div>

        {/* Sub-tab toggle */}
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-950/80 border border-slate-800 p-0.5 text-[10px] font-bold">
          <button
            type="button"
            onClick={() => setTab('deck')}
            className={`py-1 rounded-md inline-flex items-center justify-center gap-1 ${
              tab === 'deck' ? 'bg-slate-800 text-white' : 'text-slate-400'
            }`}
          >
            <Layers size={11} /> Mon Deck ({match.libraryRemaining})
          </button>
          <button
            type="button"
            onClick={() => setTab('opponent')}
            className={`py-1 rounded-md inline-flex items-center justify-center gap-1 ${
              tab === 'opponent' ? 'bg-slate-800 text-white' : 'text-slate-400'
            }`}
          >
            <Radar size={11} /> Tricks ({match.tricksRadar.length})
          </button>
        </div>

        {/* Quick Odds Strip (visible in Deck tab) */}
        {tab === 'deck' && (
          <div className="grid grid-cols-3 gap-1.5 text-[10px]">
            <div className="rounded-lg bg-slate-950/75 border border-slate-800/80 px-2 py-1">
              <div className="text-slate-500 text-[9px] uppercase font-bold">Lands</div>
              <div className="font-mono font-black text-cyan-300">
                {match.landsRemaining}{' '}
                <span className="text-slate-400 font-normal">({match.landDrawPct.toFixed(0)}%)</span>
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/75 border border-slate-800/80 px-2 py-1">
              <div className="text-slate-500 text-[9px] uppercase font-bold">Removals</div>
              <div className="font-mono font-black text-rose-300">
                {match.removalsRemaining}{' '}
                <span className="text-slate-400 font-normal">({match.removalDrawPct.toFixed(0)}%)</span>
              </div>
            </div>
            <div className="rounded-lg bg-slate-950/75 border border-slate-800/80 px-2 py-1">
              <div className="text-slate-500 text-[9px] uppercase font-bold">Bombes</div>
              <div className="font-mono font-black text-amber-300">
                {match.bombsRemaining}{' '}
                <span className="text-slate-400 font-normal">({match.bombDrawPct.toFixed(0)}%)</span>
              </div>
            </div>
          </div>
        )}

        {/* Opponent Open Mana Strip (visible in Opponent/Tricks tab) */}
        {tab === 'opponent' && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/80 border border-slate-800 px-2.5 py-1.5 text-[10px]">
            <span className="text-slate-400 font-semibold flex items-center gap-1">
              <ShieldAlert size={12} className="text-amber-400" />
              Mana ouvert adverse
            </span>
            <div className="flex items-center gap-1.5 font-mono font-black text-amber-200">
              <span>{match.opponentOpenManaTotal}</span>
              {openColorChips.length > 0 && (
                <ManaPips
                  colors={openColorChips.flatMap(([c, n]) => Array.from({ length: Math.min(n, 3) }, () => c))}
                  size="xs"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {tab === 'deck' ? (
          match.libraryRows.length === 0 ? (
            <p className="text-[11px] text-slate-400 text-center py-6">
              En attente de synchronisation de la decklist (`CourseDeck`).
            </p>
          ) : (
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 divide-y divide-slate-800/60 overflow-hidden">
              {match.libraryRows.map((row) => {
                const empty = row.remaining === 0
                return (
                  <div
                    key={row.name}
                    className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] ${
                      empty ? 'opacity-35 line-through' : ''
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-4 text-center font-mono text-[10px] text-slate-500 shrink-0">
                        {row.isLand ? 'L' : row.cmc}
                      </span>
                      <ManaPips colors={row.colors} size="xs" />
                      <span className={`truncate ${row.isBomb ? 'text-amber-200 font-bold' : 'text-slate-200'}`}>
                        {row.name}
                      </span>
                      {row.isRemoval && !empty && (
                        <span className="px-1 rounded bg-rose-500/20 text-rose-300 text-[8px] font-bold shrink-0">
                          REM
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                      <span className="text-slate-300 font-bold">
                        {row.remaining}/{row.qty}
                      </span>
                      <span
                        className="w-10 text-right text-indigo-300 font-bold"
                        title={`Prochain tour : ${row.drawPct1}% · Sur 3 pioches : ${row.drawPct3}%`}
                      >
                        {row.drawPct1.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        ) : (
          <div className="space-y-2.5">
            {/* Radar Threats */}
            <div className="space-y-1">
              <div className="text-[10px] font-black uppercase tracking-wider text-amber-300 flex items-center justify-between">
                <span>Éphémères & Tricks jouables ({match.tricksRadar.length})</span>
                <span className="font-mono text-slate-500 font-normal">≤ {match.opponentOpenManaTotal} mana</span>
              </div>
              {match.opponentOpenManaTotal === 0 ? (
                <div className="p-2.5 rounded-xl bg-emerald-950/25 border border-emerald-500/25 text-[11px] text-emerald-200 text-center font-semibold">
                  Adversaire entièrement engagé (0 mana ouvert).
                </div>
              ) : match.tricksRadar.length === 0 ? (
                <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 text-[11px] text-slate-400 text-center">
                  Aucun éphémère/flash majeur détecté dans ces couleurs pour {match.opponentOpenManaTotal} mana.
                </div>
              ) : (
                <div className="space-y-1">
                  {match.tricksRadar.map((t) => {
                    const b = CAT_BADGE[t.category]
                    return (
                      <div
                        key={t.card.name}
                        className="rounded-xl bg-slate-900/75 border border-slate-800 px-2.5 py-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ManaPips colors={t.card.colors} size="xs" />
                            <span className="text-[11px] font-bold text-slate-100 truncate">
                              {t.card.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {t.alreadySeenCount > 0 && (
                              <span className="px-1 py-0.2 rounded bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[9px] font-black">
                                Vu ×{t.alreadySeenCount}
                              </span>
                            )}
                            <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${b.cls}`}>
                              {b.label}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">{t.card.cardCost || t.card.cmc}</span>
                          </div>
                        </div>
                        {t.card.oracleText && (
                          <p className="text-[10px] text-slate-400 leading-snug line-clamp-2">
                            {t.card.oracleText}
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Opponent Revealed Cards */}
            <div className="space-y-1">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                <Eye size={11} /> Cartes révélées ({match.opponentSeenCards.reduce((a, c) => a + c.count, 0)})
              </div>
              <div className="rounded-xl border border-slate-800/80 bg-slate-900/45 divide-y divide-slate-800/60">
                {match.opponentSeenCards.map((c) => (
                  <div key={c.name} className="px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ManaPips colors={c.colors} size="xs" />
                      <span className="text-slate-200 truncate">{c.name}</span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">×{c.count}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
