import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  FlaskConical,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { FORMAT_OPTIONS, SEALED_FORMAT_OPTIONS } from '../../../constants';
import { haptics } from '../../../utils/haptics';
import { parseMtgaDeck } from '../../../utils/deckAnalysisCore';
import { useDeckAnalysis } from '../../../hooks/useDeckAnalysis';
import { usePoolAnalysis } from '../../../hooks/usePoolAnalysis';
import { ManaIcons } from '../../Common';
import { DeckAnalysisModal } from '../DeckTestPanel/DeckAnalysisModal';
import { PoolAnalysisModal } from '../DeckTestPanel/PoolAnalysisModal';
import { DeckImportModal } from '../DeckTestPanel/DeckImportModal';
import { CardZoomOverlay } from '../DeckTestPanel/CardZoomOverlay';
import { parsePoolNames } from '../DeckTestPanel/poolExplain';

export type LabMode = 'sealed' | 'deck';

interface DeckLabProps {
  activeSet: string;
  activeFormat: string;
  initialMode?: LabMode;
  onInitialModeConsumed?: () => void;
  onFormatChange?: (format: string) => void;
  onScrollToTop?: () => void;
  onOpenArchetypeInTrophies: (
    archetypeName: string,
    format: string,
    isAlternative: boolean,
  ) => void;
}

const getFormatLabel = (value: string): string =>
  FORMAT_OPTIONS.find((f) => f.value === value)?.label || value;

export const DeckLab: React.FC<DeckLabProps> = ({
  activeSet,
  activeFormat,
  initialMode,
  onInitialModeConsumed,
  onFormatChange,
  onScrollToTop,
  onOpenArchetypeInTrophies,
}) => {
  const [mode, setMode] = useState<LabMode>(() => initialMode ?? 'sealed');
  // Explicit "show import studio" toggle so users can load a new pool/deck even when a cached result exists
  const [sealedComposerOpen, setSealedComposerOpen] = useState(false);
  const [deckComposerOpen, setDeckComposerOpen] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const pasteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode);
      onInitialModeConsumed?.();
    }
  }, [initialMode, onInitialModeConsumed]);

  useEffect(() => {
    return () => {
      if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
    };
  }, []);

  const deck = useDeckAnalysis({
    activeSet,
    activeFormat,
    onFormatChange,
    onMatchedArchetype: onOpenArchetypeInTrophies,
  });

  const pool = usePoolAnalysis({
    activeSet,
    activeFormat,
    onFormatChange,
  });

  // Reset transient composer state when switching sets
  useEffect(() => {
    setSealedComposerOpen(false);
    setDeckComposerOpen(false);
    setPasteNotice(null);
  }, [activeSet]);

  const zoomedCardName = deck.zoomedCardName || pool.zoomedCardName;

  // Close zoom or custom deck modal on Escape
  const stateRef = useRef({ deck, pool, zoomedCardName });
  stateRef.current = { deck, pool, zoomedCardName };

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const { deck: d, pool: p, zoomedCardName: z } = stateRef.current;
      if (z) {
        d.setZoomedCardName(null);
        p.setZoomedCardName(null);
        return;
      }
      if (p.showCustomDeckModal) {
        p.setShowCustomDeckModal(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, []);

  // Live parsed card counts for instant feedback while pasting
  const parsedPoolSummary = useMemo(() => {
    if (!pool.poolImportText.trim()) return null;
    const cards = parsePoolNames(pool.poolImportText);
    const total = cards.reduce((s, c) => s + c.qty, 0);
    return { total, distinct: cards.length };
  }, [pool.poolImportText]);

  const parsedDeckSummary = useMemo(() => {
    if (!deck.deckImportText.trim()) return null;
    const parsed = parseMtgaDeck(deck.deckImportText);
    const main = parsed.mainCards.reduce((s, c) => s + c.qty, 0);
    const side = parsed.sideboardCards.reduce((s, c) => s + c.qty, 0);
    return { main, side };
  }, [deck.deckImportText]);

  const showTempPasteNotice = (msg: string) => {
    if (pasteTimerRef.current !== null) window.clearTimeout(pasteTimerRef.current);
    setPasteNotice(msg);
    pasteTimerRef.current = window.setTimeout(() => setPasteNotice(null), 2600);
  };

  const handlePasteClipboard = async (target: LabMode) => {
    setPasteNotice(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text?.trim()) {
        showTempPasteNotice('Clipboard is empty.');
        return;
      }
      if (target === 'sealed') {
        pool.clearImportError();
        pool.setPoolImportText(text);
      } else {
        deck.clearImportError();
        deck.setDeckImportText(text);
      }
      haptics.light();
    } catch {
      showTempPasteNotice('Clipboard blocked — paste directly into the box.');
    }
  };

  const switchMode = (next: LabMode) => {
    if (next === mode) return;
    haptics.selection();
    setPasteNotice(null);
    setMode(next);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      switchMode(mode === 'sealed' ? 'deck' : 'sealed');
    }
  };

  const handleRunPool = async () => {
    if (!activeSet || !pool.poolImportText.trim()) {
      await pool.runPoolAnalysis();
      return;
    }
    setSealedComposerOpen(false);
    onScrollToTop?.();
    const ok = await pool.runPoolAnalysis();
    if (!ok) {
      setSealedComposerOpen(true);
    }
  };

  const handleRunDeck = async () => {
    if (!activeSet || !deck.deckImportText.trim()) {
      await deck.runDeckAnalysis();
      return;
    }
    const parsed = parseMtgaDeck(deck.deckImportText);
    if (parsed.mainCards.length === 0) {
      await deck.runDeckAnalysis();
      return;
    }
    setDeckComposerOpen(false);
    onScrollToTop?.();
    const ok = await deck.runDeckAnalysis();
    if (!ok) {
      setDeckComposerOpen(true);
    }
  };

  const showPoolResults =
    mode === 'sealed' &&
    !sealedComposerOpen &&
    (pool.isAnalyzingPool || !!pool.poolAnalysis);

  const showDeckResults =
    mode === 'deck' &&
    !deckComposerOpen &&
    (deck.isAnalyzingDeck || !!deck.deckAnalysis);

  const isViewingResults = showPoolResults || showDeckResults;

  return (
    <div className="space-y-4 md:space-y-5 p-3 md:p-0 pb-6 md:pb-10 max-w-[1360px] mx-auto">
      {/* Studio Hero Header */}
      <div
        className={`relative overflow-hidden rounded-3xl border border-slate-800/80 bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-indigo-950/40 shadow-2xl transition-all ${
          isViewingResults ? 'p-4 md:p-5' : 'p-4 md:p-6'
        }`}
      >
        <div className="pointer-events-none absolute -top-24 -right-20 h-64 w-64 rounded-full bg-indigo-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-300">
                <FlaskConical size={11} />
                Interactive Lab
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-800/90 border border-slate-700 text-[10px] font-black uppercase tracking-wider text-slate-200">
                {activeSet ? `Set ${activeSet}` : 'Loading set…'}
              </span>
            </div>
            <h2 className="text-xl md:text-2xl font-black tracking-tight text-white">
              Deck &amp; Sealed Lab
            </h2>
            {!isViewingResults && (
              <p className="text-xs md:text-sm text-slate-300 max-w-2xl leading-relaxed">
                {mode === 'sealed'
                  ? 'Paste your MTGA sealed pool to generate the top 3 optimized 40-card builds ranked by win rate, castability, curve & synergy.'
                  : 'Audit any Draft or Sealed decklist against 7-win trophy skeletons — curve fit, core pillars, cuts and sideboard adds.'}
              </p>
            )}
          </div>

          {/* Mode Segmented Control */}
          <div
            role="tablist"
            aria-label="Deck Lab mode"
            onKeyDown={handleTabKeyDown}
            className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-slate-950/80 border border-slate-800/90 w-full lg:w-auto lg:shrink-0"
          >
            <button
              id="lab-tab-sealed"
              role="tab"
              aria-selected={mode === 'sealed'}
              aria-controls="lab-panel-sealed"
              tabIndex={mode === 'sealed' ? 0 : -1}
              type="button"
              onClick={() => switchMode('sealed')}
              className={`relative flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold uppercase tracking-wider whitespace-nowrap transition-all ${
                mode === 'sealed'
                  ? 'bg-gradient-to-r from-fuchsia-600/90 to-indigo-600/90 text-white shadow-lg shadow-indigo-900/40'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
              }`}
            >
              {pool.isAnalyzingPool ? (
                <Loader2 size={13} className="animate-spin shrink-0" />
              ) : (
                <FlaskConical size={13} className="shrink-0" />
              )}
              <span>Sealed Optimizer</span>
              {!pool.isAnalyzingPool && pool.poolAnalysis && (
                <span
                  title="Saved pool analysis ready"
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                />
              )}
            </button>
            <button
              id="lab-tab-deck"
              role="tab"
              aria-selected={mode === 'deck'}
              aria-controls="lab-panel-deck"
              tabIndex={mode === 'deck' ? 0 : -1}
              type="button"
              onClick={() => switchMode('deck')}
              className={`relative flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl text-[11px] sm:text-xs font-extrabold uppercase tracking-wider whitespace-nowrap transition-all ${
                mode === 'deck'
                  ? 'bg-gradient-to-r from-indigo-600/90 to-cyan-600/90 text-white shadow-lg shadow-indigo-900/40'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
              }`}
            >
              {deck.isAnalyzingDeck ? (
                <Loader2 size={13} className="animate-spin shrink-0" />
              ) : (
                <Sparkles size={13} className="shrink-0" />
              )}
              <span>Deck Analyzer</span>
              {!deck.isAnalyzingDeck && deck.deckAnalysis && (
                <span
                  title="Saved deck analysis ready"
                  className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Studio Body */}
      <AnimatePresence mode="wait">
        {mode === 'sealed' ? (
          showPoolResults ? (
            <motion.div
              key="sealed-results"
              id="lab-panel-sealed"
              role="tabpanel"
              aria-labelledby="lab-tab-sealed"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-3"
            >
              {/* Inline format bar while viewing results */}
              {!pool.isAnalyzingPool && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 mr-1">
                      Format
                    </span>
                    {SEALED_FORMAT_OPTIONS.map((opt) => {
                      const active = pool.analysisFormat === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            haptics.selection();
                            pool.setAnalysisFormat(opt.value);
                          }}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                            active
                              ? 'border-fuchsia-400/60 bg-fuchsia-500/15 text-white'
                              : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <PoolAnalysisModal
                inline
                poolAnalysis={pool.poolAnalysis}
                isLoading={pool.isAnalyzingPool}
                loadingProgress={pool.poolOptimizationProgress}
                poolPreview={pool.poolPreview}
                selectedBuildIndex={pool.selectedBuildIndex}
                selectedTab={pool.selectedTab}
                userDeckBuild={pool.poolAnalysis?.userDeckBuild || null}
                onSelectBuild={pool.changeBuild}
                onSelectUserDeck={pool.selectUserDeckTab}
                onTestCustomDeck={(prefill) => pool.openCustomDeckModal(prefill)}
                onClose={() => {
                  setSealedComposerOpen(true);
                  onScrollToTop?.();
                }}
                onCancel={() => {
                  haptics.light();
                  pool.cancelPoolAnalysis();
                  setSealedComposerOpen(true);
                  onScrollToTop?.();
                }}
                onNewPool={() => {
                  haptics.light();
                  pool.clearImportError();
                  setSealedComposerOpen(true);
                  onScrollToTop?.();
                }}
                onOpenArchetype={() => {
                  pool.openBuildArchetype(onOpenArchetypeInTrophies);
                  haptics.success();
                }}
                onZoomCard={pool.setZoomedCardName}
              />
            </motion.div>
          ) : (
            <motion.div
              key="sealed-composer"
              id="lab-panel-sealed"
              role="tabpanel"
              aria-labelledby="lab-tab-sealed"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4 md:gap-5"
            >
              {/* Input Workspace */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3.5 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {pool.poolAnalysis && (
                      <button
                        type="button"
                        onClick={() => {
                          pool.clearImportError();
                          setSealedComposerOpen(false);
                          onScrollToTop?.();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors"
                      >
                        <ArrowLeft size={13} />
                        Back to results
                      </button>
                    )}
                    <label
                      htmlFor="lab-sealed-textarea"
                      className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-200"
                    >
                      MTGA Sealed Pool
                    </label>
                    {parsedPoolSummary && parsedPoolSummary.total > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold tabular-nums">
                        {parsedPoolSummary.total} cards · {parsedPoolSummary.distinct} unique
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handlePasteClipboard('sealed')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition-colors"
                    >
                      <ClipboardPaste size={13} />
                      Paste
                    </button>
                    {pool.poolImportText && (
                      <button
                        type="button"
                        onClick={() => {
                          pool.clearImportError();
                          pool.setPoolImportText('');
                        }}
                        aria-label="Clear pool text"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200 text-xs font-bold transition-colors"
                      >
                        <Trash2 size={13} />
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {pasteNotice && (
                  <p className="text-xs text-amber-300 font-medium">{pasteNotice}</p>
                )}

                <textarea
                  id="lab-sealed-textarea"
                  value={pool.poolImportText}
                  onChange={(e) => {
                    if (pool.importError) pool.clearImportError();
                    pool.setPoolImportText(e.target.value);
                  }}
                  placeholder={'Deck\n1 Card Name (SET) 123\n2 Another Card (SET) 045\n...\n\nSideboard\n1 Card Name (SET) 088\n...'}
                  className="w-full min-h-[195px] md:min-h-[225px] bg-slate-950/80 border border-slate-700/80 rounded-2xl p-3.5 md:p-4 text-xs md:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-fuchsia-500/40 focus:border-fuchsia-400/50 font-mono leading-relaxed"
                />

                {pool.importError && (
                  <div
                    role="alert"
                    className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs font-medium"
                  >
                    {pool.importError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                  <p className="text-xs text-slate-400">
                    Export directly from MTG Arena Sealed → paste full pool (main + sideboard).
                  </p>
                  <button
                    type="button"
                    onClick={handleRunPool}
                    disabled={!activeSet || pool.isAnalyzingPool || !pool.poolImportText.trim()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-widest shadow-lg shadow-indigo-900/40 transition-all"
                  >
                    {pool.isAnalyzingPool ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <FlaskConical size={14} />
                    )}
                    {pool.isAnalyzingPool ? 'Optimizing...' : 'Optimize Sealed Pool'}
                  </button>
                </div>
              </div>

              {/* Right Context Panel */}
              <div className="space-y-4">
                {/* Format Selector */}
                <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-300">
                    Sealed Format
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {SEALED_FORMAT_OPTIONS.map((opt) => {
                      const active = pool.analysisFormat === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            haptics.selection();
                            pool.setAnalysisFormat(opt.value);
                          }}
                          className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                            active
                              ? 'border-fuchsia-400/60 bg-fuchsia-500/15 text-white'
                              : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span className="text-[10px] font-black uppercase opacity-70">{opt.short}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Resume Last Saved Pool */}
                {pool.poolAnalysis && (
                  <div className="rounded-3xl border border-indigo-500/30 bg-indigo-500/10 p-4 md:p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-indigo-300">
                        Last Optimized Pool
                      </p>
                      <span className="text-[11px] font-bold text-slate-300">
                        {pool.poolAnalysis.result.poolSize} cards
                      </span>
                    </div>
                    {pool.poolAnalysis.result.builds[0] && (
                      <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-950/60 border border-slate-800 px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          <ManaIcons
                            colors={pool.poolAnalysis.result.builds[0].mainColors.join('')}
                            size="sm"
                            isSplash={!!pool.poolAnalysis.result.builds[0].splashColor}
                          />
                          <span className="text-sm font-black text-white">
                            {pool.poolAnalysis.result.builds[0].archetype}
                          </span>
                        </div>
                        <span className="text-base font-black text-emerald-300 tabular-nums">
                          {pool.poolAnalysis.result.builds[0].score.toFixed(1)}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        pool.clearImportError();
                        setSealedComposerOpen(false);
                        onScrollToTop?.();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      <RotateCcw size={13} />
                      Resume Analysis
                    </button>
                  </div>
                )}

                {/* Quick Checklist */}
                <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-300">
                    How It Works
                  </p>
                  <ul className="space-y-2 text-xs text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                      <span>Paste your entire MTGA sealed pool (all 80–90 cards, no cuts needed).</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                      <span>5 distinct strategies explore 2-color, splash &amp; 3-color builds using Karsten mana math.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                      <span>Compare the top 3 builds side by side, tweak a custom deck, and export to MTGA.</span>
                    </li>
                  </ul>
                </div>
              </div>
            </motion.div>
          )
        ) : showDeckResults ? (
          <motion.div
            key="deck-results"
            id="lab-panel-deck"
            role="tabpanel"
            aria-labelledby="lab-tab-deck"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="space-y-3"
          >
            {/* Inline format bar while viewing results */}
            {!deck.isAnalyzingDeck && (
              <div className="flex flex-wrap items-center gap-1.5 px-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 mr-1">
                  Format
                </span>
                {FORMAT_OPTIONS.map((opt) => {
                  const active = deck.analysisFormat === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        haptics.selection();
                        deck.setAnalysisFormat(opt.value);
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all ${
                        active
                          ? 'border-cyan-400/60 bg-cyan-500/15 text-white'
                          : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <DeckAnalysisModal
              inline
              deckAnalysis={deck.deckAnalysis}
              isLoading={deck.isAnalyzingDeck}
              creatureDelta={deck.creatureDelta}
              creatureTone={deck.creatureTone}
              creatureStatus={deck.creatureStatus}
              effectiveCoreCards={deck.effectiveCoreCards}
              corePresent={deck.corePresent}
              coreMissing={deck.coreMissing}
              criticalCurveInsights={deck.criticalCurveInsights}
              minorCurveInsights={deck.minorCurveInsights}
              curveMaxReference={deck.curveMaxReference}
              onClose={() => {
                setDeckComposerOpen(true);
                onScrollToTop?.();
              }}
              onNewAnalysis={() => {
                haptics.light();
                deck.clearImportError();
                setDeckComposerOpen(true);
                onScrollToTop?.();
              }}
              onOpenArchetype={() => {
                deck.openMatchedArchetype();
                haptics.success();
              }}
              onZoomCard={deck.setZoomedCardName}
            />
          </motion.div>
        ) : (
          <motion.div
            key="deck-composer"
            id="lab-panel-deck"
            role="tabpanel"
            aria-labelledby="lab-tab-deck"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4 md:gap-5"
          >
            {/* Deck Input Workspace */}
            <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3.5 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {deck.deckAnalysis && (
                    <button
                      type="button"
                      onClick={() => {
                        deck.clearImportError();
                        setDeckComposerOpen(false);
                        onScrollToTop?.();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors"
                    >
                      <ArrowLeft size={13} />
                      Back to results
                    </button>
                  )}
                  <label
                    htmlFor="lab-deck-textarea"
                    className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-200"
                  >
                    MTGA Decklist
                  </label>
                  {parsedDeckSummary && parsedDeckSummary.main > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-200 text-[11px] font-bold tabular-nums">
                      {parsedDeckSummary.main} main
                      {parsedDeckSummary.side > 0 ? ` · ${parsedDeckSummary.side} sideboard` : ''}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handlePasteClipboard('deck')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition-colors"
                  >
                    <ClipboardPaste size={13} />
                    Paste
                  </button>
                  {deck.deckImportText && (
                    <button
                      type="button"
                      onClick={() => {
                        deck.clearImportError();
                        deck.setDeckImportText('');
                      }}
                      aria-label="Clear decklist text"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200 text-xs font-bold transition-colors"
                    >
                      <Trash2 size={13} />
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {pasteNotice && (
                <p className="text-xs text-amber-300 font-medium">{pasteNotice}</p>
              )}

              <textarea
                id="lab-deck-textarea"
                value={deck.deckImportText}
                onChange={(e) => {
                  if (deck.importError) deck.clearImportError();
                  deck.setDeckImportText(e.target.value);
                }}
                placeholder={'Deck\n1 Card Name (SET) 123\n...\n8 Island\n9 Mountain\n\nSideboard\n1 Sideboard Card (SET) 045\n...'}
                className="w-full min-h-[195px] md:min-h-[225px] bg-slate-950/80 border border-slate-700/80 rounded-2xl p-3.5 md:p-4 text-xs md:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 focus:border-cyan-400/50 font-mono leading-relaxed"
              />

              {deck.importError && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs font-medium"
                >
                  {deck.importError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                <p className="text-xs text-slate-400">
                  Include your Sideboard section to unlock automatic Potential Adds suggestions.
                </p>
                <button
                  type="button"
                  onClick={handleRunDeck}
                  disabled={!activeSet || deck.isAnalyzingDeck || !deck.deckImportText.trim()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-widest shadow-lg shadow-indigo-900/40 transition-all"
                >
                  {deck.isAnalyzingDeck ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  {deck.isAnalyzingDeck ? 'Analyzing...' : 'Analyze My Deck'}
                </button>
              </div>
            </div>

            {/* Right Context Panel */}
            <div className="space-y-4">
              {/* Format Selector */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-300">
                  Target Format
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {FORMAT_OPTIONS.map((opt) => {
                    const active = deck.analysisFormat === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          haptics.selection();
                          deck.setAnalysisFormat(opt.value);
                        }}
                        className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                          active
                            ? 'border-cyan-400/60 bg-cyan-500/15 text-white'
                            : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span>{opt.label}</span>
                        <span className="text-[10px] font-black uppercase opacity-70">{opt.short}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resume Last Deck Audit */}
              {deck.deckAnalysis && (
                <div className="rounded-3xl border border-cyan-500/30 bg-cyan-500/10 p-4 md:p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-cyan-200">
                      Last Deck Audit
                    </p>
                    <span className="text-[11px] font-bold text-slate-300">
                      {getFormatLabel(deck.deckAnalysis.format)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-2xl bg-slate-950/60 border border-slate-800 px-3.5 py-2.5">
                    <div className="flex items-center gap-2">
                      <ManaIcons colors={deck.deckAnalysis.matchedArchetype} size="sm" />
                      <span className="text-sm font-black text-white">
                        {deck.deckAnalysis.matchedArchetype}
                      </span>
                    </div>
                    <span className="text-xs font-bold text-cyan-300">
                      {deck.deckAnalysis.creatureCount} creatures
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      deck.clearImportError();
                      setDeckComposerOpen(false);
                      onScrollToTop?.();
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold uppercase tracking-wider transition-colors"
                  >
                    <RotateCcw size={13} />
                    Resume Audit
                  </button>
                </div>
              )}

              {/* Quick Checklist */}
              <div className="rounded-3xl border border-slate-800/80 bg-slate-900/75 p-4 md:p-5 space-y-3">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-300">
                  What You Get
                </p>
                <ul className="space-y-2 text-xs text-slate-300">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={14} className="text-cyan-400 shrink-0 mt-0.5" />
                    <span>Closest 7-win trophy archetype &amp; variant match for your exact colors.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={14} className="text-cyan-400 shrink-0 mt-0.5" />
                    <span>Mana curve comparison, creature ratio check, and missing Core pillars.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 size={14} className="text-cyan-400 shrink-0 mt-0.5" />
                    <span>Data-backed Potential Cuts &amp; Sideboard Adds ranked by synergy + win rate.</span>
                  </li>
                </ul>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Custom Deck Scoring Modal (for Sealed Optimizer "Test / Tweak Custom Deck") */}
      <AnimatePresence>
        {pool.showCustomDeckModal && (
          <DeckImportModal
            analysisFormat={pool.analysisFormat}
            deckImportText={pool.customDeckText}
            importError={pool.customDeckError}
            isAnalyzingDeck={pool.isAnalyzingCustomDeck}
            onFormatChange={() => {
              // Custom deck score uses current pool format.
            }}
            onTextChange={pool.setCustomDeckText}
            onAnalyze={pool.runCustomDeckScore}
            onClose={() => pool.setShowCustomDeckModal(false)}
            title="Test Custom Deck"
            subtitle="Paste or edit a 40-card decklist and score it with the exact same sealed grading model."
            checklistItems={[
              '1. Main deck only (Sideboard ignored).',
              '2. Include lands or spells only.',
              '3. Scored with the same 4 axes as optimizer builds.',
              '4. Saved as "Your Deck" to compare side by side.',
            ]}
            inputLabel="Custom Decklist"
            placeholder={'Deck\n1 Card Name\n...'}
            analyzeLabel="Score Custom Deck"
            formatOptions={SEALED_FORMAT_OPTIONS.filter((o) => o.value === pool.analysisFormat)}
          />
        )}
      </AnimatePresence>

      {/* Fullscreen Card Zoom */}
      <CardZoomOverlay
        cardName={zoomedCardName}
        onClose={() => {
          deck.setZoomedCardName(null);
          pool.setZoomedCardName(null);
        }}
      />
    </div>
  );
};
