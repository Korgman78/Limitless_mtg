import React, { useMemo, useState } from 'react'
import { Copy, Check, Sparkles, RefreshCw, Hammer, Plus, Minus } from 'lucide-react'
import type { DeckbuildingState } from '../core/arenaStateMachine'
import {
  buildToMtgaClipboard,
  computeDeckDiff,
  type OptimizedBuild,
} from '../core/deckOptimizerBridge'
import { ManaPips } from './ManaPips'

interface DeckbuildingViewProps {
  deckbuilding: DeckbuildingState | null
  builds: OptimizedBuild[]
  isOptimizing: boolean
  onReoptimizeServer?: () => void
  onCopyMtga: (text: string) => void
}

export const DeckbuildingView: React.FC<DeckbuildingViewProps> = ({
  deckbuilding,
  builds,
  isOptimizing,
  onReoptimizeServer,
  onCopyMtga,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [copied, setCopied] = useState(false)
  const [subTab, setSubTab] = useState<'build' | 'diff'>('build')

  const activeBuild = builds[Math.min(selectedIdx, Math.max(0, builds.length - 1))] ?? null

  const diff = useMemo(() => {
    if (!activeBuild || !deckbuilding) return null
    return computeDeckDiff(activeBuild, deckbuilding.currentArenaDeck)
  }, [activeBuild, deckbuilding])

  if (!deckbuilding) {
    return (
      <div className="p-4 text-center space-y-2">
        <div className="w-9 h-9 mx-auto rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-cyan-400">
          <Hammer size={18} />
        </div>
        <p className="text-xs font-bold text-slate-200">Aucun pool Draft / Sealed détecté</p>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          S’active automatiquement à la fin du P3P14 d’un Draft ou dès l’ouverture d’un pool Sealed dans MTG Arena.
        </p>
      </div>
    )
  }

  const handleCopy = () => {
    if (!activeBuild) return
    onCopyMtga(buildToMtgaClipboard(activeBuild))
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const maxCurve = activeBuild ? Math.max(1, ...activeBuild.stats.curve) : 1

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header & Build Selector */}
      <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-900/70 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-[10px] font-black text-cyan-200 uppercase">
              {deckbuilding.origin === 'sealed' ? 'Sealed' : 'Draft'} · {deckbuilding.setCode}
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {deckbuilding.wins}-{deckbuilding.losses}
            </span>
          </div>
          {onReoptimizeServer && (
            <button
              type="button"
              disabled={isOptimizing}
              onClick={onReoptimizeServer}
              className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-bold text-slate-200 inline-flex items-center gap-1 disabled:opacity-50"
            >
              <RefreshCw size={10} className={isOptimizing ? 'animate-spin' : ''} />
              {isOptimizing ? 'Calcul...' : 'Serveur'}
            </button>
          )}
        </div>

        {/* Top 2-3 Build Pills */}
        {builds.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5">
            {builds.map((b, idx) => {
              const active = idx === selectedIdx
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`px-2 py-1.5 rounded-lg border text-left transition-colors ${
                    active
                      ? 'bg-indigo-500/20 border-indigo-400/55 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <ManaPips colors={b.mainColors} size="xs" />
                    <span className="text-[10px] font-mono font-black text-emerald-300">
                      {b.score.toFixed(1)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] font-bold truncate">{b.label}</div>
                </button>
              )
            })}
          </div>
        )}

        {/* Build Stats & Mini Curve */}
        {activeBuild && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2 text-[10px] font-mono text-slate-300">
              <span>
                WR <strong className="text-emerald-300">{activeBuild.expectedWr.toFixed(1)}%</strong>
              </span>
              <span>· {activeBuild.stats.creatures} créa</span>
              <span>· {activeBuild.stats.removals} rem</span>
              <span>· CMC {activeBuild.stats.avgCmc.toFixed(2)}</span>
            </div>
            <div className="flex items-end gap-0.5 h-5" title="Courbe ≤2 / 3 / 4 / 5+">
              {activeBuild.stats.curve.map((cnt, i) => (
                <div key={i} className="w-2.5 h-5 bg-slate-800 rounded-t-sm flex items-end overflow-hidden">
                  <div
                    className="w-full bg-indigo-400 rounded-t-sm"
                    style={{ height: `${Math.max(18, (cnt / maxCurve) * 100)}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Sub-tabs + Copy MTGA */}
        {activeBuild && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="inline-flex rounded-lg bg-slate-950/80 border border-slate-800 p-0.5 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setSubTab('build')}
                className={`px-2.5 py-1 rounded-md ${
                  subTab === 'build' ? 'bg-slate-800 text-white' : 'text-slate-400'
                }`}
              >
                Deck (40)
              </button>
              <button
                type="button"
                onClick={() => setSubTab('diff')}
                className={`px-2.5 py-1 rounded-md ${
                  subTab === 'diff' ? 'bg-slate-800 text-white' : 'text-slate-400'
                }`}
              >
                Diff Arena{' '}
                {diff
                  ? `(+${diff.toAdd.reduce((a, c) => a + c.qty, 0)}/-${diff.toCut.reduce((a, c) => a + c.qty, 0)})`
                  : ''}
              </button>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-[10px] font-bold text-emerald-200 inline-flex items-center gap-1"
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? 'Copié !' : 'MTGA'}
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      {!activeBuild ? (
        <div className="p-4 text-center text-[11px] text-slate-400">
          Pool trop court pour calculer un build 40 cartes (minimum 15 sorts dans une paire).
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-3 text-xs">
          {subTab === 'build' ? (
            <>
              {/* Mana Base */}
              <div className="rounded-xl bg-slate-900/70 border border-slate-800/80 p-2.5 space-y-1.5">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Base de Mana ({activeBuild.lands.reduce((a, l) => a + l.qty, 0)} terrains)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeBuild.lands.map((l) => (
                    <span
                      key={l.name}
                      className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200"
                    >
                      <strong className="text-cyan-300">{l.qty}×</strong> {l.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Top Synergies */}
              {activeBuild.topSynergies.length > 0 && (
                <div className="rounded-xl bg-amber-950/20 border border-amber-500/25 p-2.5 space-y-1">
                  <div className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-300">
                    <Sparkles size={11} /> Synergies clés du build
                  </div>
                  {activeBuild.topSynergies.slice(0, 3).map((s) => (
                    <div key={`${s.a}-${s.b}`} className="flex items-center justify-between text-[10px] text-slate-300">
                      <span className="truncate pr-2">
                        {s.a} + {s.b}
                      </span>
                      <span className="font-mono font-bold text-amber-300 shrink-0">×{s.lift.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Spells list */}
              <div className="space-y-1">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Sorts recommandés ({activeBuild.stats.spells})
                </div>
                <div className="divide-y divide-slate-800/60 rounded-xl border border-slate-800/80 bg-slate-900/45 overflow-hidden">
                  {activeBuild.mainDeck.map((c) => (
                    <div key={c.name} className="px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                      <span className="text-slate-200 truncate pr-2">{c.name}</span>
                      <span className="font-mono font-bold text-indigo-300 shrink-0">{c.qty}×</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              {diff && diff.toAdd.length === 0 && diff.toCut.length === 0 ? (
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-center text-xs font-bold text-emerald-200">
                  Ton deck Arena correspond déjà à 100 % à ce build !
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1">
                      <Plus size={11} /> À ajouter ({diff?.toAdd.reduce((a, c) => a + c.qty, 0) ?? 0})
                    </div>
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 divide-y divide-emerald-500/15">
                      {(diff?.toAdd ?? []).map((c) => (
                        <div key={c.name} className="px-2.5 py-1.5 flex justify-between text-[11px] text-emerald-100">
                          <span className="truncate pr-2">{c.name}</span>
                          <span className="font-mono font-bold">+{c.qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-rose-300 flex items-center gap-1">
                      <Minus size={11} /> Cuts conseillés ({diff?.toCut.reduce((a, c) => a + c.qty, 0) ?? 0})
                    </div>
                    <div className="rounded-xl border border-rose-500/25 bg-rose-950/20 divide-y divide-rose-500/15">
                      {(diff?.toCut ?? []).map((c) => (
                        <div key={c.name} className="px-2.5 py-1.5 flex justify-between text-[11px] text-rose-100">
                          <span className="truncate pr-2">{c.name}</span>
                          <span className="font-mono font-bold">-{c.qty}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
