import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronRight, Compass, Layers, Sparkles, Sprout, Trophy } from 'lucide-react';
import type { Card } from '../../types';
import type { SetCardMeta } from '../../queries/useCardImages';
import { RARITY_STYLES } from '../../constants';
import { extractColors, normalizeRarity } from '../../utils/helpers';
import { ManaIcons } from '../Common/ManaIcons';

interface FormatBlueprintMechanicsProps {
  mechanics: MechanicSummary[];
  fixingGroups: FixingGroup[];
  totalFixers: number;
  globalMeanWR: number;
  isSealed: boolean;
  resetKey: string;
  onCardSelect?: (card: Card) => void;
}

const IGNORED_MECHANIC_TAGS = new Set(['fixer_only', 'land_search']);
const BASIC_LAND_NAMES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);

const isLand = (meta?: SetCardMeta) => !!meta && /\bLand\b/i.test(meta.cardType);
const isCU = (card: Card) => {
  const r = normalizeRarity(card.rarity);
  return r === 'C' || r === 'U';
};

const formatTagLabel = (tag: string): string => {
  if (tag === 'instant_sorcery') return 'Instants & Sorceries';
  if (tag === 'noncreature_spell') return 'Noncreature Spells';
  const mv = tag.match(/^mv_ge_(\d+)$/);
  if (mv) return `Mana Value ${mv[1]}+`;
  return tag
    .split('_')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
};

const cardEnablesTag = (card: Card, meta: SetCardMeta, tag: string): boolean => {
  if (meta.supportTags.includes(tag) || meta.tokenSupportTags.includes(tag)) return true;
  if (tag === 'instant_sorcery') return /\b(Instant|Sorcery)\b/i.test(meta.cardType);
  if (tag === 'noncreature_spell') return !isLand(meta) && !/\bCreature\b/i.test(meta.cardType);
  const mv = tag.match(/^mv_ge_(\d+)$/);
  if (mv) return meta.cmc != null && meta.cmc >= Number(mv[1]);
  // Tribal subtype fallback (creature subtype after em-dash / hyphen)
  if (/\bCreature\b/i.test(meta.cardType)) {
    const rhs = meta.cardType.split(/—|-/).slice(1).join(' ').toLowerCase();
    if (rhs.split(/\s+/).includes(tag)) return true;
  }
  return false;
};

const deltaColor = (d: number) =>
  d >= 2 ? 'text-emerald-400' : d >= 0.5 ? 'text-emerald-300/80' : d <= -2 ? 'text-rose-400' : d <= -0.5 ? 'text-rose-300/80' : 'text-slate-400';

const deltaBg = (d: number) =>
  d >= 2 ? 'bg-emerald-500/20' : d >= 0.5 ? 'bg-emerald-500/10' : d <= -2 ? 'bg-rose-500/20' : d <= -0.5 ? 'bg-rose-500/10' : 'bg-slate-500/10';

export interface MechanicSummary {
  tag: string;
  label: string;
  payoffs: Card[];
  cuEnablers: Card[];
  allEnablers: Card[];
  payoffAvgWr: number;
  payoffDelta: number;
  enablerAvgWr: number;
  enablerDelta: number;
  avgMinSupport: number | null;
  verdict: { label: string; cls: string };
}

export interface FixingGroup {
  key: string;
  label: string;
  dotClass: string;
  cards: Array<{ card: Card; meta: SetCardMeta; produced: string }>;
  cuCount: number;
  avgWr: number;
  delta: number;
  avgAlsa: number | null;
}

export function buildMechanicsAndFixing(
  cards: Card[],
  metaByName: Record<string, SetCardMeta>,
  globalMeanWR: number,
): { mechanics: MechanicSummary[]; fixingGroups: FixingGroup[]; totalFixers: number } {
  const validCards = cards.filter(c => c.gih_wr != null);

  // 1. Collect set mechanics from dependency_tags
  const tagPayoffs = new Map<string, Card[]>();
  const tagMinSupports = new Map<string, number[]>();

  for (const card of validCards) {
    const meta = metaByName[card.name];
    if (!meta) continue;
    for (const tag of meta.dependencyTags) {
      if (IGNORED_MECHANIC_TAGS.has(tag)) continue;
      const list = tagPayoffs.get(tag) ?? [];
      list.push(card);
      tagPayoffs.set(tag, list);
      if (meta.dependencyMinSupport != null) {
        const mins = tagMinSupports.get(tag) ?? [];
        mins.push(meta.dependencyMinSupport);
        tagMinSupports.set(tag, mins);
      }
    }
  }

  const mechanics: MechanicSummary[] = [];
  for (const [tag, payoffs] of tagPayoffs.entries()) {
    if (payoffs.length < 2) continue;
    const payoffNames = new Set(payoffs.map(p => p.name));
    const allEnablers = validCards
      .filter(c => {
        const m = metaByName[c.name];
        return m ? cardEnablesTag(c, m, tag) : false;
      })
      .sort((a, b) => (b.gih_wr ?? 0) - (a.gih_wr ?? 0));
    const cuEnablers = allEnablers.filter(isCU);

    const sortedPayoffs = [...payoffs].sort((a, b) => (b.gih_wr ?? 0) - (a.gih_wr ?? 0));
    const payoffAvgWr = sortedPayoffs.reduce((s, c) => s + (c.gih_wr ?? 0), 0) / sortedPayoffs.length;
    const payoffDelta = payoffAvgWr - globalMeanWR;

    const enablerPool = cuEnablers.length > 0 ? cuEnablers : allEnablers;
    const enablerAvgWr = enablerPool.length > 0
      ? enablerPool.reduce((s, c) => s + (c.gih_wr ?? 0), 0) / enablerPool.length
      : 0;
    const enablerDelta = enablerPool.length > 0 ? enablerAvgWr - globalMeanWR : 0;

    const mins = tagMinSupports.get(tag) ?? [];
    const avgMinSupport = mins.length > 0 ? mins.reduce((a, b) => a + b, 0) / mins.length : null;

    let verdict: { label: string; cls: string };
    if (payoffDelta >= 1.0 && cuEnablers.length >= 8) {
      verdict = { label: 'Strong Engine', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    } else if (payoffDelta <= -1.0 || (allEnablers.length > 0 && cuEnablers.length < 5 && payoffDelta < 0.5)) {
      verdict = { label: 'Niche / Trap', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    } else {
      verdict = { label: 'Playable', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' };
    }

    const nonPayoffCuEnablers = cuEnablers.filter(c => !payoffNames.has(c.name));
    mechanics.push({
      tag,
      label: formatTagLabel(tag),
      payoffs: sortedPayoffs,
      cuEnablers: (nonPayoffCuEnablers.length > 0 ? nonPayoffCuEnablers : cuEnablers).slice(0, 8),
      allEnablers,
      payoffAvgWr,
      payoffDelta,
      enablerAvgWr,
      enablerDelta,
      avgMinSupport,
      verdict,
    });
  }
  mechanics.sort((a, b) => b.payoffDelta - a.payoffDelta || b.payoffs.length - a.payoffs.length);

  // 2. Collect Mana Fixing Atlas
  const buckets: Record<string, { label: string; dotClass: string; items: Array<{ card: Card; meta: SetCardMeta; produced: string }> }> = {
    lands: { label: 'Fixing Lands', dotClass: 'bg-amber-400', items: [] },
    G: { label: 'Green Fixers', dotClass: 'bg-green-500', items: [] },
    C: { label: 'Artifacts & Colorless', dotClass: 'bg-slate-400', items: [] },
    other: { label: 'Other Colors / Multi', dotClass: 'bg-indigo-400', items: [] },
  };

  let totalFixers = 0;
  for (const card of validCards) {
    if (BASIC_LAND_NAMES.has(card.name)) continue;
    const meta = metaByName[card.name];
    if (!meta) continue;
    const isFixer = meta.isManaProducer || meta.supportTags.includes('land_search');
    if (!isFixer) continue;
    const produced = extractColors(meta.producedColours || '');
    // Skip single-color lands that don't search (not color fixing)
    if (isLand(meta) && !meta.supportTags.includes('land_search') && produced.length < 2) continue;

    totalFixers++;
    const item = { card, meta, produced: meta.supportTags.includes('land_search') && produced.length === 0 ? 'WUBRG' : produced };
    if (isLand(meta)) {
      buckets.lands.items.push(item);
    } else {
      const cols = extractColors(card.colors);
      if (cols === 'G') buckets.G.items.push(item);
      else if (cols.length === 0) buckets.C.items.push(item);
      else buckets.other.items.push(item);
    }
  }

  const fixingGroups: FixingGroup[] = Object.entries(buckets)
    .filter(([, b]) => b.items.length > 0)
    .map(([key, b]) => {
      const sorted = [...b.items].sort((a, c) => (c.card.gih_wr ?? 0) - (a.card.gih_wr ?? 0));
      const avgWr = sorted.reduce((s, i) => s + (i.card.gih_wr ?? 0), 0) / sorted.length;
      const alsas = sorted.map(i => i.card.alsa).filter((v): v is number => v != null);
      return {
        key,
        label: b.label,
        dotClass: b.dotClass,
        cards: sorted,
        cuCount: sorted.filter(i => isCU(i.card)).length,
        avgWr,
        delta: avgWr - globalMeanWR,
        avgAlsa: alsas.length > 0 ? alsas.reduce((a, c) => a + c, 0) / alsas.length : null,
      };
    });

  return { mechanics, fixingGroups, totalFixers };
}

export const FormatBlueprintMechanics: React.FC<FormatBlueprintMechanicsProps> = ({
  mechanics,
  fixingGroups,
  totalFixers,
  globalMeanWR,
  isSealed,
  resetKey,
  onCardSelect,
}) => {
  const [subMode, setSubMode] = useState<'mechanics' | 'fixing'>(() =>
    mechanics.length > 0 ? 'mechanics' : 'fixing',
  );
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  React.useEffect(() => {
    setExpandedKey(null);
  }, [resetKey]);

  const effectiveSubMode: 'mechanics' | 'fixing' =
    subMode === 'mechanics' && mechanics.length === 0
      ? 'fixing'
      : subMode === 'fixing' && fixingGroups.length === 0
        ? 'mechanics'
        : subMode;

  const toggle = (key: string) => setExpandedKey(prev => (prev === key ? null : key));

  return (
    <div className="space-y-3">
      {/* Sub-mode switcher: Set Mechanics vs Mana Fixing */}
      {mechanics.length > 0 && fixingGroups.length > 0 && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-800/60 border border-slate-700/40">
            <button
              onClick={() => { setSubMode('mechanics'); setExpandedKey(null); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold transition-all ${
                effectiveSubMode === 'mechanics'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles size={12} /> Set Mechanics ({mechanics.length})
            </button>
            <button
              onClick={() => { setSubMode('fixing'); setExpandedKey(null); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-bold transition-all ${
                effectiveSubMode === 'fixing'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass size={12} /> Mana Fixing ({totalFixers})
            </button>
          </div>
          <span className="text-[10px] text-slate-500">
            {effectiveSubMode === 'mechanics'
              ? 'Payoff win rate vs common/uncommon enabler depth'
              : 'Color fixers, mana producers & land searchers'}
          </span>
        </div>
      )}

      {/* SET MECHANICS VIABILITY */}
      {effectiveSubMode === 'mechanics' && (
        <div className="space-y-1.5">
          <div className="flex items-center text-[9px] md:text-[10px] text-slate-500 font-bold uppercase tracking-wider px-3 py-1">
            <span className="flex-1">Mechanic</span>
            <span className="w-24 text-right hidden sm:block">C/U Enablers</span>
            <span className="w-16 text-right">Payoffs</span>
            <span className="w-14 text-right">Delta</span>
            <span className="w-6" />
          </div>

          {mechanics.map((m, idx) => {
            const isOpen = expandedKey === `mech-${m.tag}`;
            return (
              <div key={m.tag} className="rounded-xl bg-slate-900/40 border border-slate-800/60 overflow-hidden">
                <motion.button
                  type="button"
                  aria-expanded={isOpen}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.04 }}
                  onClick={() => toggle(`mech-${m.tag}`)}
                  className={`w-full flex items-center py-3 px-3 transition-colors text-left ${
                    isOpen ? 'bg-slate-800/70' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-start gap-2 flex-1 min-w-0 pr-2">
                    <Layers size={14} className="text-indigo-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs sm:text-sm font-bold text-slate-100 leading-snug">{m.label}</span>
                        <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full border shrink-0 ${m.verdict.cls}`}>
                          {m.verdict.label}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                        <span>{m.payoffs.length} payoffs</span>
                        <span className="sm:hidden text-slate-400">{m.allEnablers.filter(isCU).length} C/U enablers</span>
                        {m.avgMinSupport != null && (
                          <span className="hidden md:inline">needs ~{Math.round(m.avgMinSupport)} support</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* C/U Enablers */}
                  <div className="w-24 text-right hidden sm:block">
                    <div className="text-xs font-bold text-slate-300 tabular-nums">
                      {m.allEnablers.filter(isCU).length} cards
                    </div>
                    {m.enablerAvgWr > 0 && (
                      <div className={`text-[10px] font-bold tabular-nums ${deltaColor(m.enablerDelta)}`}>
                        {m.enablerAvgWr.toFixed(1)}%
                      </div>
                    )}
                  </div>

                  {/* Payoff Avg WR */}
                  <div className="w-16 text-right">
                    <span className="text-xs sm:text-sm font-bold tabular-nums text-slate-200">
                      {m.payoffAvgWr.toFixed(1)}%
                    </span>
                  </div>

                  {/* Payoff Delta */}
                  <div className="w-14 text-right">
                    <span className={`inline-flex items-center justify-end px-1.5 py-0.5 rounded text-xs sm:text-sm font-black tabular-nums ${deltaColor(m.payoffDelta)} ${deltaBg(m.payoffDelta)}`}>
                      {m.payoffDelta >= 0 ? '+' : ''}{m.payoffDelta.toFixed(1)}
                    </span>
                  </div>

                  <div className="w-6 flex justify-end">
                    <motion.div animate={{ rotate: isOpen ? 90 : 0 }} transition={{ duration: 0.2 }}>
                      <ChevronRight size={14} className="text-slate-500" />
                    </motion.div>
                  </div>
                </motion.button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden border-t border-slate-800/70"
                    >
                      <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-950/40">
                        <div>
                          <div className="flex items-center gap-1.5 mb-2">
                            <Trophy size={12} className="text-amber-400" />
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                              Payoffs ({m.payoffs.length})
                            </span>
                          </div>
                          <div className="space-y-1">
                            {m.payoffs.map(c => {
                              const d = (c.gih_wr ?? 0) - globalMeanWR;
                              const r = normalizeRarity(c.rarity);
                              return (
                                <button
                                  key={c.name}
                                  onClick={() => onCardSelect?.(c)}
                                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg ${deltaBg(d)} hover:brightness-125 transition-all text-left`}
                                >
                                  <span className={`text-[9px] font-black px-1 rounded border ${RARITY_STYLES[r]}`}>{r}</span>
                                  <span className="flex-1 text-xs font-medium text-slate-200 truncate">{c.name}</span>
                                  <span className="text-[11px] font-bold tabular-nums text-slate-400">{c.gih_wr?.toFixed(1)}%</span>
                                  <span className={`text-[11px] font-black tabular-nums min-w-[2.75rem] text-right ${deltaColor(d)}`}>
                                    {d >= 0 ? '+' : ''}{d.toFixed(1)}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center gap-1.5 mb-2">
                            <Sprout size={12} className="text-emerald-400" />
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                              Top C/U Enablers ({m.allEnablers.filter(isCU).length} total)
                            </span>
                          </div>
                          {m.cuEnablers.length > 0 ? (
                            <div className="space-y-1">
                              {m.cuEnablers.slice(0, 8).map(c => {
                                const d = (c.gih_wr ?? 0) - globalMeanWR;
                                const r = normalizeRarity(c.rarity);
                                return (
                                  <button
                                    key={c.name}
                                    onClick={() => onCardSelect?.(c)}
                                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg ${deltaBg(d)} hover:brightness-125 transition-all text-left`}
                                  >
                                    <span className={`text-[9px] font-black px-1 rounded border ${RARITY_STYLES[r]}`}>{r}</span>
                                    <span className="flex-1 text-xs font-medium text-slate-200 truncate">{c.name}</span>
                                    {!isSealed && c.alsa != null && (
                                      <span className="text-[10px] font-mono text-slate-500 hidden sm:inline">A{c.alsa.toFixed(1)}</span>
                                    )}
                                    <span className="text-[11px] font-bold tabular-nums text-slate-400">{c.gih_wr?.toFixed(1)}%</span>
                                    <span className={`text-[11px] font-black tabular-nums min-w-[2.75rem] text-right ${deltaColor(d)}`}>
                                      {d >= 0 ? '+' : ''}{d.toFixed(1)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500 py-2">No separate C/U enablers tagged.</p>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      )}

      {/* MANA FIXING ATLAS */}
      {effectiveSubMode === 'fixing' && (
        <div className="space-y-1.5">
          <div className="flex items-center text-[9px] md:text-[10px] text-slate-500 font-bold uppercase tracking-wider px-3 py-1">
            <span className="flex-1">Fixing Category</span>
            {!isSealed && <span className="w-14 text-right hidden sm:block">ALSA</span>}
            <span className="w-14 text-right">GIH</span>
            <span className="w-14 text-right">Delta</span>
            <span className="w-6" />
          </div>

          {fixingGroups.map((g, idx) => {
            const isOpen = expandedKey === `fix-${g.key}`;
            return (
              <div key={g.key} className="rounded-xl bg-slate-900/40 border border-slate-800/60 overflow-hidden">
                <motion.button
                  type="button"
                  aria-expanded={isOpen}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.04 }}
                  onClick={() => toggle(`fix-${g.key}`)}
                  className={`w-full flex items-center py-3 px-3 transition-colors text-left ${
                    isOpen ? 'bg-slate-800/70' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 flex-1 min-w-0 pr-2">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${g.dotClass}`} />
                    <div className="min-w-0">
                      <span className="text-xs sm:text-sm font-bold text-slate-100 truncate block">{g.label}</span>
                      <span className="text-[10px] text-slate-500">
                        {g.cards.length} cards · {g.cuCount} C/U
                      </span>
                    </div>
                  </div>

                  {!isSealed && (
                    <div className="w-14 text-right hidden sm:block">
                      <span className="text-xs font-mono text-slate-400">
                        {g.avgAlsa != null ? g.avgAlsa.toFixed(1) : '—'}
                      </span>
                    </div>
                  )}

                  <div className="w-14 text-right">
                    <span className="text-xs sm:text-sm font-bold tabular-nums text-slate-200">{g.avgWr.toFixed(1)}%</span>
                  </div>

                  <div className="w-14 text-right">
                    <span className={`inline-flex items-center justify-end px-1.5 py-0.5 rounded text-xs sm:text-sm font-black tabular-nums ${deltaColor(g.delta)} ${deltaBg(g.delta)}`}>
                      {g.delta >= 0 ? '+' : ''}{g.delta.toFixed(1)}
                    </span>
                  </div>

                  <div className="w-6 flex justify-end">
                    <motion.div animate={{ rotate: isOpen ? 90 : 0 }} transition={{ duration: 0.2 }}>
                      <ChevronRight size={14} className="text-slate-500" />
                    </motion.div>
                  </div>
                </motion.button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className="overflow-hidden border-t border-slate-800/70"
                    >
                      <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-1.5 bg-slate-950/40">
                        {g.cards.map(({ card, meta, produced }) => {
                          const d = (card.gih_wr ?? 0) - globalMeanWR;
                          const r = normalizeRarity(card.rarity);
                          return (
                            <button
                              key={card.name}
                              onClick={() => onCardSelect?.(card)}
                              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg ${deltaBg(d)} hover:brightness-125 transition-all text-left`}
                            >
                              <span className={`text-[9px] font-black px-1 rounded border ${RARITY_STYLES[r]}`}>{r}</span>
                              <span className="flex-1 text-xs font-medium text-slate-200 truncate">{card.name}</span>
                              {produced && (
                                <span className="hidden sm:inline-flex shrink-0">
                                  <ManaIcons colors={produced} size="sm" />
                                </span>
                              )}
                              {meta.cmc != null && !isLand(meta) && (
                                <span className="text-[10px] font-mono text-slate-500">{meta.cmc}mv</span>
                              )}
                              {!isSealed && card.alsa != null && (
                                <span className="text-[10px] font-mono text-slate-500">A{card.alsa.toFixed(1)}</span>
                              )}
                              <span className={`text-[11px] font-black tabular-nums min-w-[2.75rem] text-right ${deltaColor(d)}`}>
                                {d >= 0 ? '+' : ''}{d.toFixed(1)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
