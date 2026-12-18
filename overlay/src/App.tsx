import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Layers,
  Hammer,
  Swords,
  Award,
  Minimize2,
  Maximize2,
  PanelLeft,
  PanelRight,
  FolderOpen,
  Play,
  X,
  Lock,
  Radio,
} from 'lucide-react'
import weightsJson from '@artifacts/draft_model_weights.json'
import type { DraftModelWeightsV2, RawSetContext, SetContextV2 } from './core/draftEngineV2'
import { SetDataStore, type SetCacheAdapter, type SupabaseConfig } from './core/setDataStore'
import { ArenaStateMachine, type OverlayMode, type OverlaySnapshot } from './core/arenaStateMachine'
import {
  optimizePoolForOverlay,
  optimizePoolLocally,
  type OptimizedBuild,
} from './core/deckOptimizerBridge'
import {
  DEMO_PACKS,
  buildDemoRawContext,
  launchFullDemoShowcase,
} from './demo/demoSimulator'
import { DraftView } from './components/DraftView'
import { DeckbuildingView } from './components/DeckbuildingView'
import { MatchView } from './components/MatchView'
import { PostDraftView } from './components/PostDraftView'

type UiTab = 'draft' | 'deck' | 'match' | 'review'

function modeToTab(mode: OverlayMode): UiTab {
  if (mode === 'DRAFTING') return 'draft'
  if (mode === 'DECKBUILDING') return 'deck'
  if (mode === 'IN_MATCH') return 'match'
  if (mode === 'POST_RUN') return 'review'
  return 'draft'
}

export default function App() {
  const weights = weightsJson as unknown as DraftModelWeightsV2
  const [supabaseCfg, setSupabaseCfg] = useState<SupabaseConfig | null>(null)
  const [logConnected, setLogConnected] = useState(false)
  const [clickThrough, setClickThrough] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [opacity, setOpacity] = useState(0.95)
  const [demoMode, setDemoMode] = useState(false)
  const [demoPackCursor, setDemoPackCursor] = useState(2)

  const [manualTab, setManualTab] = useState<UiTab | null>(null)
  const [snapshot, setSnapshot] = useState<OverlaySnapshot | null>(null)
  const [builds, setBuilds] = useState<OptimizedBuild[]>([])
  const [isOptimizing, setIsOptimizing] = useState(false)

  const storeRef = useRef<SetDataStore | null>(null)
  const smRef = useRef<ArenaStateMachine | null>(null)
  const demoCtxRef = useRef<SetContextV2 | null>(null)

  // Initialize SetDataStore + ArenaStateMachine once
  useEffect(() => {
    const api = window.limitlessOverlay
    const cacheAdapter: SetCacheAdapter | null = api
      ? {
          read: async (code) => (await api.readSetCache(code)) as RawSetContext | null,
          write: async (code, payload) => {
            await api.writeSetCache(code, payload)
          },
        }
      : null

    let unsubscribeSm: (() => void) | null = null
    let unsubscribeLines: (() => void) | null = null
    let unsubscribeReset: (() => void) | null = null
    let unsubscribeLock: (() => void) | null = null

    const init = async () => {
      let cfg: SupabaseConfig | null = null
      if (api) {
        const appCfg = await api.getConfig()
        if (appCfg.supabase.url && appCfg.supabase.anonKey) {
          cfg = appCfg.supabase
          setSupabaseCfg(cfg)
        }
        setLogConnected(appCfg.logExists)
      }

      const store = new SetDataStore(cfg, cacheAdapter)
      const sm = new ArenaStateMachine(store, weights)
      storeRef.current = store
      smRef.current = sm

      unsubscribeSm = sm.subscribe((snap) => {
        setSnapshot(snap)
      })

      if (api) {
        unsubscribeLines = api.onLogLines(async (lines) => {
          setLogConnected(true)
          for (const line of lines) {
            await sm.processLine(line)
          }
        })
        unsubscribeReset = api.onLogReset(() => {
          sm.reset()
        })
        unsubscribeLock = api.onClickThroughChanged((locked) => {
          setClickThrough(locked)
        })
      }
    }

    init()

    return () => {
      unsubscribeSm?.()
      unsubscribeLines?.()
      unsubscribeReset?.()
      unsubscribeLock?.()
    }
  }, [weights])

  // Auto-compute local builds instantaneously whenever deckbuilding pool changes
  useEffect(() => {
    const db = snapshot?.deckbuilding
    const store = storeRef.current
    if (!db || !store || db.pool.length === 0) return

    let cancelled = false
    store
      .getSetContext(db.setCode)
      .then((ctx) => {
        if (cancelled) return
        setBuilds(optimizePoolLocally(ctx, db.pool))
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [snapshot?.deckbuilding?.setCode, snapshot?.deckbuilding?.pool.length])

  // Reset manual tab override when Arena transitions into a brand-new live phase
  const prevModeRef = useRef<OverlayMode>('IDLE')
  useEffect(() => {
    if (snapshot && snapshot.mode !== prevModeRef.current) {
      prevModeRef.current = snapshot.mode
      setManualTab(null)
    }
  }, [snapshot?.mode])

  const activeTab: UiTab = useMemo(() => {
    if (manualTab) return manualTab
    return modeToTab(snapshot?.mode ?? 'IDLE')
  }, [manualTab, snapshot?.mode])

  const handleStartDemo = useCallback(async () => {
    const store = storeRef.current
    const sm = smRef.current
    if (!store || !sm) return
    const ctx = store.seedRaw(buildDemoRawContext())
    demoCtxRef.current = ctx
    setDemoMode(true)
    setDemoPackCursor(2)
    setManualTab(null)
    await launchFullDemoShowcase(sm, ctx)
  }, [])

  const handleSimulatePick = useCallback(
    (cardName: string) => {
      const sm = smRef.current
      if (!sm) return
      sm.recordPickByName(cardName)
      const nextCursor = demoPackCursor + 1
      if (nextCursor < DEMO_PACKS.length) {
        setDemoPackCursor(nextCursor)
        const nextPack = DEMO_PACKS[nextCursor]
        sm.openPackByNames(nextPack.options, nextPack.pack, nextPack.pick)
      } else {
        sm.finishDraft()
        setManualTab('review')
      }
    },
    [demoPackCursor],
  )

  const handleReplayFile = useCallback(async () => {
    const api = window.limitlessOverlay
    const sm = smRef.current
    if (!api || !sm) return
    const picked = await api.pickReplayFile()
    if (!picked) return
    setDemoMode(false)
    sm.reset()
    for (const line of picked.lines) {
      await sm.processLine(line)
    }
  }, [])

  const handleReoptimizeServer = useCallback(async () => {
    const db = snapshot?.deckbuilding
    const store = storeRef.current
    if (!db || !store) return
    setIsOptimizing(true)
    try {
      const ctx = await store.getSetContext(db.setCode)
      const next = await optimizePoolForOverlay(ctx, db.pool, supabaseCfg, db.format)
      setBuilds(next)
    } finally {
      setIsOptimizing(false)
    }
  }, [snapshot?.deckbuilding, supabaseCfg])

  const handleCopyMtga = useCallback((text: string) => {
    if (window.limitlessOverlay) {
      window.limitlessOverlay.copyText(text)
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {})
    }
  }, [])

  const handleToggleCollapse = () => {
    const next = !collapsed
    setCollapsed(next)
    window.limitlessOverlay?.setCollapsed(next)
  }

  const handleCycleOpacity = () => {
    const next = opacity > 0.9 ? 0.78 : opacity > 0.7 ? 0.62 : 0.96
    setOpacity(next)
    window.limitlessOverlay?.setOpacity(next)
  }

  // Collapsed compact mini-pill (46px height)
  if (collapsed) {
    return (
      <div className="h-full w-full flex items-center justify-between px-3 rounded-2xl bg-slate-950/95 border border-slate-700/80 shadow-2xl overlay-drag">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <span className="text-xs font-black tracking-tight text-white truncate">
            Limitless {snapshot?.activeSetCode ? `· ${snapshot.activeSetCode}` : 'V2'}
          </span>
        </div>
        <button
          type="button"
          onClick={handleToggleCollapse}
          className="overlay-no-drag p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
          title="Déplier l’overlay (Alt+L)"
        >
          <Maximize2 size={13} />
        </button>
      </div>
    )
  }

  const tabs: Array<{ id: UiTab; label: string; icon: React.ReactNode; badge?: boolean }> = [
    { id: 'draft', label: 'Draft', icon: <Layers size={12} />, badge: Boolean(snapshot?.draft?.currentRecommendation) },
    { id: 'deck', label: 'Deck', icon: <Hammer size={12} />, badge: Boolean(snapshot?.deckbuilding) },
    { id: 'match', label: 'Match', icon: <Swords size={12} />, badge: Boolean(snapshot?.match) },
    { id: 'review', label: 'Bilan', icon: <Award size={12} />, badge: Boolean(snapshot?.postDraft) },
  ]

  return (
    <div
      className="h-full w-full flex flex-col rounded-2xl bg-slate-950/95 border border-slate-700/80 shadow-2xl overflow-hidden text-slate-100"
      style={{ opacity }}
    >
      {/* ── Draggable Top Titlebar ── */}
      <div className="px-3 py-2 border-b border-slate-800/90 bg-slate-900/90 flex items-center justify-between gap-2 overlay-drag shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              demoMode ? 'bg-indigo-400' : logConnected ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span className="text-xs font-black tracking-tight text-white truncate">
            Limitless Overlay
          </span>
          <span className="px-1.5 py-0.2 rounded bg-indigo-500/20 border border-indigo-400/35 text-[9px] font-mono font-bold text-indigo-200 shrink-0">
            V2
          </span>
          {clickThrough && (
            <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold inline-flex items-center gap-0.5">
              <Lock size={8} /> Alt+T
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 overlay-no-drag shrink-0">
          <button
            type="button"
            onClick={handleStartDemo}
            className="px-1.5 py-0.5 rounded-md bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/40 text-[10px] font-bold text-indigo-200 inline-flex items-center gap-1"
            title="Lancer la démo interactive complète (Draft + Sealed + Match + Bilan)"
          >
            <Play size={10} /> Démo
          </button>
          {window.limitlessOverlay && (
            <button
              type="button"
              onClick={handleReplayFile}
              className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-100"
              title="Rejouer un Player.log MTGA"
            >
              <FolderOpen size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={handleCycleOpacity}
            className="px-1 py-0.5 rounded-md hover:bg-slate-800 text-[9px] font-mono text-slate-400 hover:text-slate-100"
            title="Changer l’opacité"
          >
            {Math.round(opacity * 100)}%
          </button>
          {window.limitlessOverlay && (
            <>
              <button
                type="button"
                onClick={() => window.limitlessOverlay?.dock('left')}
                className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-100"
                title="Ancrer à gauche"
              >
                <PanelLeft size={12} />
              </button>
              <button
                type="button"
                onClick={() => window.limitlessOverlay?.dock('right')}
                className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-100"
                title="Ancrer à droite"
              >
                <PanelRight size={12} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleToggleCollapse}
            className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-100"
            title="Replier en mini-barre (Alt+L)"
          >
            <Minimize2 size={12} />
          </button>
          {window.limitlessOverlay && (
            <button
              type="button"
              onClick={() => window.limitlessOverlay?.closeApp()}
              className="p-1 rounded-md hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
              title="Fermer l’overlay"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* ── Mode Navigation Bar ── */}
      <div className="px-2.5 py-1.5 border-b border-slate-800/80 bg-slate-950/70 grid grid-cols-4 gap-1 shrink-0">
        {tabs.map((t) => {
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setManualTab(t.id)}
              className={`relative py-1.5 rounded-lg text-[10px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                active
                  ? 'bg-indigo-500/20 text-indigo-100 border border-indigo-400/45'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/80 border border-transparent'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge && !active && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 absolute top-1 right-1" />
              )}
            </button>
          )
        })}
      </div>

      {/* ── Active Phase View ── */}
      <div className="flex-1 min-h-0 flex flex-col">
        {activeTab === 'draft' && (
          <DraftView
            draft={snapshot?.draft ?? null}
            demoMode={demoMode}
            onSimulatePick={handleSimulatePick}
          />
        )}
        {activeTab === 'deck' && (
          <DeckbuildingView
            deckbuilding={snapshot?.deckbuilding ?? null}
            builds={builds}
            isOptimizing={isOptimizing}
            onReoptimizeServer={supabaseCfg ? handleReoptimizeServer : undefined}
            onCopyMtga={handleCopyMtga}
          />
        )}
        {activeTab === 'match' && <MatchView match={snapshot?.match ?? null} />}
        {activeTab === 'review' && <PostDraftView review={snapshot?.postDraft ?? null} />}
      </div>

      {/* ── Footer Status Line ── */}
      <div className="px-3 py-1.5 border-t border-slate-800/80 bg-slate-900/90 flex items-center justify-between gap-2 text-[10px] text-slate-400 shrink-0">
        <span className="min-w-0 truncate flex items-center gap-1.5">
          <Radio size={10} className={`shrink-0 ${demoMode ? 'text-indigo-400' : 'text-emerald-400'}`} />
          <span className="truncate">{snapshot?.statusMessage ?? 'Initialisation...'}</span>
        </span>
        <span className="font-mono text-[9px] text-slate-500 shrink-0">Alt+L · Alt+T</span>
      </div>
    </div>
  )
}
