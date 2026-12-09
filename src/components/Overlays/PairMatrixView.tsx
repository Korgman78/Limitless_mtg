import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, Info, Loader2 } from 'lucide-react';
import type { Card } from '../../types';
import { loadFormatContexts, colorKey } from '../../queries/formatContexts';
import { queryKeys } from '../../queries/keys';
import { useCardImages } from '../../queries/useCardImages';
import { extractColors, getCardImage, normalizeRarity, sortColorsWUBRG } from '../../utils/helpers';
import { RARITY_STYLES } from '../../constants';
import CardImage from '../Common/CardImage';
import { ManaIcons } from '../Common/ManaIcons';
import { Tooltip } from '../Common/Tooltip';

interface PairMatrixViewProps {
  cards: Card[];
  activeSet: string;
  activeFormat: string;
  searchTerm: string;
  onCardSelect?: (card: Card) => void;
}

const MONO_COLORS = ['W', 'U', 'B', 'R', 'G'] as const;
const COLOR_TABS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;
type ColorTab = (typeof COLOR_TABS)[number];

const ALL_PAIRS = ['WU', 'WB', 'WR', 'WG', 'UB', 'UR', 'UG', 'BR', 'BG', 'RG'];
const BASIC_LAND_NAMES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']);

const pairsForColor = (tab: ColorTab): string[] => {
  if (tab === 'C') return ALL_PAIRS;
  return ALL_PAIRS.filter(p => p.includes(tab));
};

const cellStyle = (delta: number | null): string => {
  if (delta == null) return 'bg-slate-900/40 text-slate-700';
  if (delta >= 3.0) return 'bg-emerald-500/35 text-emerald-100 border-emerald-400/40';
  if (delta >= 1.5) return 'bg-emerald-500/20 text-emerald-200 border-emerald-500/25';
  if (delta >= 0.5) return 'bg-emerald-500/10 text-emerald-300/90 border-emerald-500/15';
  if (delta <= -3.0) return 'bg-rose-500/35 text-rose-100 border-rose-400/40';
  if (delta <= -1.5) return 'bg-rose-500/20 text-rose-200 border-rose-500/25';
  if (delta <= -0.5) return 'bg-rose-500/10 text-rose-300/90 border-rose-500/15';
  return 'bg-slate-800/40 text-slate-400 border-slate-800';
};

/** Sort helper that always keeps null/missing values at the bottom regardless of sortDir. */
const compareNullable = (a: number | null, b: number | null, dir: 'desc' | 'asc'): number => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return dir === 'desc' ? b - a : a - b;
};

export const PairMatrixView: React.FC<PairMatrixViewProps> = ({
  cards,
  activeSet,
  activeFormat,
  searchTerm,
  onCardSelect,
}) => {
  const [selectedColor, setSelectedColor] = useState<ColorTab>('W');
  const [rarityScope, setRarityScope] = useState<'cu' | 'all' | 'rm'>('cu');
  const [sortCol, setSortCol] = useState<string>('spread'); // 'global' | 'spread' | pair code
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const isSealed = activeFormat.toLowerCase().includes('sealed');
  const minGames = isSealed ? 100 : 500;

  const { data: catalog } = useCardImages(activeSet);
  const cmcByName = catalog?.cmcByName ?? {};

  const { data: ctxData, isLoading, isError } = useQuery({
    queryKey: queryKeys.formatContexts(activeSet, activeFormat),
    queryFn: () => loadFormatContexts(activeSet, activeFormat),
    enabled: !!activeSet,
    staleTime: 10 * 60_000,
  });

  const cardByName = useMemo(() => {
    const m = new Map<string, Card>();
    for (const c of cards) {
      m.set(c.name, c);
      if (c.name.includes(' // ')) {
        const front = c.name.split(' // ')[0].trim();
        if (!m.has(front)) m.set(front, c);
      }
    }
    return m;
  }, [cards]);

  const activePairs = useMemo(() => pairsForColor(selectedColor), [selectedColor]);

  // Reset pair-column sort if changing color tab removes that pair
  const effectiveSortCol =
    sortCol !== 'global' && sortCol !== 'spread' && !activePairs.includes(sortCol)
      ? 'spread'
      : sortCol;

  const { pairBaseWr, matrixRows } = useMemo(() => {
    const pairBase: Record<string, number> = {};
    if (!ctxData) return { pairBaseWr: pairBase, matrixRows: [] };

    for (const a of ctxData.archRows) {
      if (String(a.colors).includes('Splash') || a.win_rate == null) continue;
      const k = sortColorsWUBRG(colorKey(a.colors));
      if (k.length === 2) pairBase[k] = a.win_rate;
    }

    const perCard = new Map<string, {
      name: string;
      rarity: string;
      colors: string;
      globalWr: number | null;
      byPair: Record<string, { wr: number; delta: number; games: number }>;
    }>();

    for (const r of ctxData.rows) {
      if (!r.card_name) continue;
      let entry = perCard.get(r.card_name);
      if (!entry) {
        entry = {
          name: r.card_name,
          rarity: normalizeRarity(r.rarity || 'C'),
          colors: extractColors(r.colors || ''),
          globalWr: null,
          byPair: {},
        };
        perCard.set(r.card_name, entry);
      }
      if (r.filter_context === 'Global') {
        if (r.gih_wr != null) entry.globalWr = r.gih_wr;
      } else {
        const k = sortColorsWUBRG(colorKey(r.filter_context));
        if (k.length === 2 && r.gih_wr != null && r.img_count >= minGames && pairBase[k] != null) {
          entry.byPair[k] = {
            wr: r.gih_wr,
            delta: r.gih_wr - pairBase[k],
            games: r.img_count,
          };
        }
      }
    }

    const q = searchTerm.trim().toLowerCase();
    const out: Array<{
      name: string;
      rarity: string;
      colors: string;
      cmc: number | null;
      globalWr: number | null;
      byPair: Record<string, { wr: number; delta: number; games: number }>;
      spread: number | null;
    }> = [];

    for (const entry of perCard.values()) {
      if (BASIC_LAND_NAMES.has(entry.name)) continue;
      // Match selected color tab (mono-color cards for W/U/B/R/G, colorless non-lands for C)
      if (selectedColor === 'C') {
        if (entry.colors.length !== 0) continue;
        const meta = catalog?.metaByName[entry.name];
        if (meta && /\bLand\b/i.test(meta.cardType)) continue;
      } else {
        if (entry.colors !== selectedColor) continue;
      }

      if (rarityScope === 'cu' && entry.rarity !== 'C' && entry.rarity !== 'U') continue;
      if (rarityScope === 'rm' && entry.rarity !== 'R' && entry.rarity !== 'M') continue;
      if (q && !entry.name.toLowerCase().includes(q)) continue;

      const deltas = activePairs
        .map(p => entry.byPair[p]?.delta)
        .filter((d): d is number => d != null);
      // Skip cards with zero valid per-pair cells so the table never fills with empty dash rows
      if (deltas.length === 0) continue;

      const spread = deltas.length >= 2 ? Math.max(...deltas) - Math.min(...deltas) : null;
      out.push({
        name: entry.name,
        rarity: entry.rarity,
        colors: entry.colors,
        cmc: cmcByName[entry.name] ?? null,
        globalWr: entry.globalWr,
        byPair: entry.byPair,
        spread,
      });
    }

    out.sort((a, b) => {
      if (effectiveSortCol === 'global') {
        return compareNullable(a.globalWr, b.globalWr, sortDir);
      }
      if (effectiveSortCol === 'spread') {
        const cmp = compareNullable(a.spread, b.spread, sortDir);
        return cmp !== 0 ? cmp : compareNullable(a.globalWr, b.globalWr, 'desc');
      }
      const va = a.byPair[effectiveSortCol]?.delta ?? null;
      const vb = b.byPair[effectiveSortCol]?.delta ?? null;
      const cmp = compareNullable(va, vb, sortDir);
      return cmp !== 0 ? cmp : compareNullable(a.globalWr, b.globalWr, 'desc');
    });

    return { pairBaseWr: pairBase, matrixRows: out };
  }, [ctxData, selectedColor, rarityScope, searchTerm, activePairs, effectiveSortCol, sortDir, minGames, cmcByName, catalog]);

  const toggleSort = (col: string) => {
    if (effectiveSortCol === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else { setSortCol(col); setSortDir('desc'); }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Compact Color + Rarity + Sort Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-800 bg-slate-900/60">
        <div className="flex items-center gap-2 flex-wrap">
          {/* Single color selector — 4 pairs fit cleanly on 375px mobile */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800">
            {MONO_COLORS.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedColor(c)}
                className={`w-7 h-7 rounded-md flex items-center justify-center transition-all border ${
                  selectedColor === c
                    ? 'bg-indigo-600/30 border-indigo-400 scale-105 shadow-md'
                    : 'border-transparent opacity-50 hover:opacity-85 grayscale'
                }`}
                title={`Mono-${c} cards across ${pairsForColor(c).join(' / ')}`}
              >
                <img src={`https://svgs.scryfall.io/card-symbols/${c}.svg`} alt={c} className="w-5 h-5" />
              </button>
            ))}
            <div className="w-px h-4 bg-slate-800 mx-0.5" />
            <button
              type="button"
              onClick={() => setSelectedColor('C')}
              className={`px-2 h-7 rounded-md text-[10px] font-black transition-all border ${
                selectedColor === 'C'
                  ? 'bg-slate-600 border-slate-300 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              C
            </button>
          </div>

          {/* Rarity scope */}
          <div className="flex items-center gap-0.5 p-1 rounded-lg bg-slate-950 border border-slate-800">
            {([['cu', 'C/U'], ['rm', 'R/M'], ['all', 'All']] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRarityScope(id)}
                className={`px-2.5 py-1 rounded text-[10px] font-bold transition-all ${
                  rarityScope === id ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[10px] text-slate-400 flex-wrap">
          <button
            type="button"
            onClick={() => toggleSort('spread')}
            className={`px-2 py-1 rounded-md border text-[10px] font-bold transition-all ${
              effectiveSortCol === 'spread'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Sort: Spread {effectiveSortCol === 'spread' && (sortDir === 'desc' ? '↓' : '↑')}
          </button>
          <span className="text-slate-500">
            Cells = Card WR − Pair WR <span className="hidden sm:inline">(min {minGames} games)</span>
          </span>
        </div>
      </div>

      {isSealed && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-[10px] text-amber-300">
          <Info size={12} className="shrink-0" />
          <span>Sealed per-pair samples are smaller (threshold lowered to {minGames} games). Read wide deltas with care.</span>
        </div>
      )}

      {/* Heatmap Table */}
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-56 gap-2 text-xs text-slate-400">
            <Loader2 size={16} className="animate-spin text-indigo-400" /> Loading pair performance matrix…
          </div>
        ) : isError ? (
          <div className="flex items-center justify-center h-48 gap-2 text-xs text-rose-300 p-6">
            <AlertTriangle size={15} className="shrink-0" /> Could not load pair performance data. Please try again.
          </div>
        ) : matrixRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No cards with enough per-pair games match these filters.
          </div>
        ) : (
          <table className={`w-full border-collapse text-left ${selectedColor === 'C' ? 'min-w-[680px]' : ''}`}>
            <thead className="sticky top-0 z-20 bg-slate-950/95 backdrop-blur border-b border-slate-800">
              <tr>
                <th className="sticky left-0 z-30 bg-slate-950/95 py-2.5 pl-3 pr-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Card ({matrixRows.length})
                </th>
                <th className="py-2 px-1 text-center w-11 sm:w-16">
                  <button
                    type="button"
                    onClick={() => toggleSort('global')}
                    className={`inline-flex items-center justify-center gap-0.5 text-[10px] font-black uppercase tracking-wider ${
                      effectiveSortCol === 'global' ? 'text-indigo-300' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    GBL
                    {effectiveSortCol === 'global' && (sortDir === 'desc' ? <ArrowDown size={10} /> : <ArrowUp size={10} />)}
                  </button>
                </th>
                {activePairs.map(pair => (
                  <th key={pair} className="py-2 px-0.5 sm:px-1 text-center w-12 sm:w-16">
                    <button
                      type="button"
                      onClick={() => toggleSort(pair)}
                      className={`inline-flex flex-col items-center justify-center gap-0.5 px-1 py-0.5 rounded transition-colors ${
                        effectiveSortCol === pair ? 'bg-indigo-500/20 text-white' : 'hover:bg-slate-800/60 text-slate-300'
                      }`}
                    >
                      <ManaIcons colors={pair} size="sm" />
                      <span className="text-[8px] sm:text-[9px] font-mono text-slate-500">
                        {pairBaseWr[pair] != null ? `${pairBaseWr[pair].toFixed(1)}%` : pair}
                      </span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {matrixRows.map(row => {
                const fullCard = cardByName.get(row.name);
                return (
                  <tr
                    key={row.name}
                    onClick={() => fullCard && onCardSelect?.(fullCard)}
                    className={`group transition-colors ${fullCard ? 'cursor-pointer hover:bg-slate-800/50' : ''}`}
                  >
                    <td className="sticky left-0 z-10 bg-slate-950/95 group-hover:bg-slate-900 py-1.5 pl-3 pr-2 max-w-[138px] sm:max-w-[240px]">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <CardImage
                          src={getCardImage(row.name)}
                          alt={row.name}
                          className="hidden sm:block w-6 h-8 rounded object-cover bg-slate-900 border border-slate-800 shrink-0"
                        />
                        <span className={`text-[8px] font-black px-1 rounded border shrink-0 ${RARITY_STYLES[row.rarity]}`}>
                          {row.rarity}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] sm:text-xs font-bold text-slate-200 group-hover:text-white truncate">
                            {row.name}
                          </div>
                          {row.cmc != null && (
                            <span className="text-[9px] font-mono text-slate-500 hidden sm:inline">{row.cmc}mv</span>
                          )}
                        </div>
                      </div>
                    </td>

                    {/* Global WR */}
                    <td className="py-1.5 px-1 text-center">
                      <span className="text-[11px] font-bold tabular-nums text-slate-300">
                        {row.globalWr != null ? `${row.globalWr.toFixed(1)}` : '—'}
                      </span>
                    </td>

                    {/* Per-Pair Delta Heatmap Cells */}
                    {activePairs.map(pair => {
                      const cell = row.byPair[pair];
                      return (
                        <td key={pair} className="py-1 px-0.5 sm:px-1 text-center">
                          {cell ? (
                            <Tooltip content={
                              <div className="text-[10px] space-y-0.5">
                                <div className="font-bold text-white">{row.name} in {pair}</div>
                                <div>Card GIH: <strong className="text-slate-200">{cell.wr.toFixed(1)}%</strong></div>
                                <div>Pair avg: <strong className="text-slate-300">{pairBaseWr[pair]?.toFixed(1)}%</strong></div>
                                <div>Delta: <strong className={cell.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{cell.delta >= 0 ? '+' : ''}{cell.delta.toFixed(1)}pp</strong></div>
                                <div className="text-slate-400">{cell.games.toLocaleString()} games</div>
                              </div>
                            }>
                              <div className={`mx-auto py-1.5 px-1 rounded-md border text-[10px] sm:text-[11px] font-black tabular-nums ${cellStyle(cell.delta)}`}>
                                {cell.delta >= 0 ? '+' : ''}{cell.delta.toFixed(1)}
                              </div>
                            </Tooltip>
                          ) : (
                            <div className="mx-auto py-1.5 px-1 rounded-md text-[10px] text-slate-700 bg-slate-900/30">
                              —
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
