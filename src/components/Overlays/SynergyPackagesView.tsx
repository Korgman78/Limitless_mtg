import React, { useMemo } from 'react';
import { AlertTriangle, HelpCircle, Package, Sparkles } from 'lucide-react';
import type { Card } from '../../types';
import { RARITY_STYLES } from '../../constants';
import { extractColors, getCardImage, normalizeRarity, sortColorsWUBRG } from '../../utils/helpers';
import CardImage from '../Common/CardImage';
import { ManaIcons } from '../Common/ManaIcons';
import { Tooltip } from '../Common/Tooltip';
import { SynergyListSkeleton } from '../Common/Skeleton';

interface SynergyPackagesViewProps {
  pairMap: Record<string, Record<string, number>> | undefined;
  loading: boolean;
  isError?: boolean;
  cards: Card[];
  colorFilters: string[];
  isSealed: boolean;
  onSelectCard: (cardName: string) => void;
}

interface RawPackage {
  members: string[];
  avgLift: number;
  minLift: number;
  density: number;
}

export interface SynergyPackage {
  id: string;
  members: string[];
  avgLift: number;
  minLift: number;
  density: number;
  avgWr: number | null;
  avgAlsa: number | null;
  cuCount: number;
  colors: string;
}

const PACKAGE_MIN_LIFT = 1.35;
const MIN_DENSITY = 0.8;
const MAX_PACKAGE_SIZE = 5;
const MAX_NEIGHBORS_PER_NODE = 25;
const MAX_PACKAGES = 12;
const DEDUP_JACCARD = 0.55;

const edgeLift = (pairMap: Record<string, Record<string, number>>, a: string, b: string): number =>
  pairMap[a]?.[b] ?? pairMap[b]?.[a] ?? 0;

const jaccardSet = (a: string[], b: string[]): number => {
  const sb = new Set(b);
  let inter = 0;
  for (const x of a) if (sb.has(x)) inter++;
  const uni = a.length + b.length - inter;
  return uni > 0 ? inter / uni : 0;
};

/**
 * Extracts dense 3–5 card micro-engines from the archetype-adjusted `lift_score`
 * graph. Seeds from strong triangles (>= PACKAGE_MIN_LIFT), expands up to 5 cards
 * while maintaining total internal density >= 0.80 (allowing true 5/6 and 8-9/10
 * quasi-cliques), and deduplicates identical expanded sets immediately.
 */
function extractRawPackages(
  pairMap: Record<string, Record<string, number>> | undefined,
  cardByName: Map<string, Card>,
): RawPackage[] {
  if (!pairMap) return [];

  // Build strong adjacency list capped at top neighbors per node to keep worst-case fast
  const strongAdj = new Map<string, Map<string, number>>();
  for (const [a, partners] of Object.entries(pairMap)) {
    const strong = Object.entries(partners)
      .filter(([, lift]) => lift >= PACKAGE_MIN_LIFT)
      .sort((x, y) => y[1] - x[1])
      .slice(0, MAX_NEIGHBORS_PER_NODE);
    if (strong.length < 2) continue;
    strongAdj.set(a, new Map(strong));
  }

  // Symmetrize so neighbor lookup is mutual
  const nodes = [...strongAdj.keys()];
  if (nodes.length < 3) return [];

  const seenTri = new Set<string>();
  const seenExpanded = new Set<string>();
  const rawPackages: RawPackage[] = [];

  for (const a of nodes) {
    const neighA = strongAdj.get(a)!;
    const listA = [...neighA.keys()].filter(n => n > a && strongAdj.has(n));
    for (let i = 0; i < listA.length; i++) {
      const b = listA[i];
      const neighB = strongAdj.get(b);
      if (!neighB) continue;
      for (let j = i + 1; j < listA.length; j++) {
        const c = listA[j];
        if (!neighB.has(c) && edgeLift(pairMap, b, c) < PACKAGE_MIN_LIFT) continue;
        const triKey = `${a}|${b}|${c}`;
        if (seenTri.has(triKey)) continue;
        seenTri.add(triKey);

        // Expand triangle greedily up to MAX_PACKAGE_SIZE while total internal density >= 0.80
        const group = [a, b, c];
        const groupSet = new Set(group);
        let currentStrongEdges = 3;

        while (group.length < MAX_PACKAGE_SIZE) {
          const candidates = new Set<string>();
          for (const m of group) {
            for (const nb of strongAdj.get(m)?.keys() ?? []) {
              if (!groupSet.has(nb)) candidates.add(nb);
            }
          }
          const newSize = group.length + 1;
          const newTotalPairs = (newSize * (newSize - 1)) / 2;
          let bestCand: string | null = null;
          let bestScore = 0;
          let bestAddedEdges = 0;

          for (const cand of candidates) {
            let addedEdges = 0;
            let liftSum = 0;
            for (const m of group) {
              const l = edgeLift(pairMap, cand, m);
              if (l >= PACKAGE_MIN_LIFT) {
                addedEdges++;
                liftSum += l;
              }
            }
            if (addedEdges < 2) continue;
            const resultingDensity = (currentStrongEdges + addedEdges) / newTotalPairs;
            if (resultingDensity < MIN_DENSITY) continue;
            // Normalize by group.length so a missing edge never inflates average lift
            const normalizedLift = liftSum / group.length;
            if (normalizedLift > bestScore) {
              bestScore = normalizedLift;
              bestCand = cand;
              bestAddedEdges = addedEdges;
            }
          }
          if (!bestCand) break;
          group.push(bestCand);
          groupSet.add(bestCand);
          currentStrongEdges += bestAddedEdges;
        }

        const expandedKey = [...group].sort().join('|');
        if (seenExpanded.has(expandedKey)) continue;
        seenExpanded.add(expandedKey);

        let pairCount = 0;
        let strongCount = 0;
        let liftSum = 0;
        let minLift = Infinity;
        for (let x = 0; x < group.length; x++) {
          for (let y = x + 1; y < group.length; y++) {
            pairCount++;
            const l = edgeLift(pairMap, group[x], group[y]);
            if (l >= PACKAGE_MIN_LIFT) {
              strongCount++;
              liftSum += l;
              if (l < minLift) minLift = l;
            }
          }
        }
        const density = pairCount > 0 ? strongCount / pairCount : 0;
        const avgLift = strongCount > 0 ? liftSum / strongCount : 0;
        if (density >= MIN_DENSITY && avgLift >= PACKAGE_MIN_LIFT) {
          rawPackages.push({
            members: [...group].sort((x, y) => (cardByName.get(y)?.gih_wr ?? 0) - (cardByName.get(x)?.gih_wr ?? 0)),
            avgLift,
            minLift: Number.isFinite(minLift) ? minLift : avgLift,
            density,
          });
        }
      }
    }
  }

  return rawPackages.sort((a, b) => {
    const sa = a.avgLift * a.density * (1 + (a.members.length - 3) * 0.04);
    const sb = b.avgLift * b.density * (1 + (b.members.length - 3) * 0.04);
    return sb - sa;
  });
}

export const SynergyPackagesView: React.FC<SynergyPackagesViewProps> = ({
  pairMap,
  loading,
  isError = false,
  cards,
  colorFilters,
  isSealed,
  onSelectCard,
}) => {
  // Index both full card name and DFC front face so card metadata/colors always resolve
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

  // Step 1: expensive graph extraction memoized independently of colorFilters
  const rawPackages = useMemo(
    () => extractRawPackages(pairMap, cardByName),
    [pairMap, cardByName],
  );

  // Step 2: fast color filtering + Jaccard deduplication
  const packages = useMemo<SynergyPackage[]>(() => {
    const matchesFilter = (members: string[]) => {
      if (colorFilters.length === 0) return true;
      return members.some(name => {
        const card = cardByName.get(name);
        if (!card) return false;
        const cols = extractColors(card.colors || '');
        return colorFilters.some(target => (target === 'C' ? cols.length === 0 : cols.includes(target)));
      });
    };

    const kept: SynergyPackage[] = [];
    for (const cand of rawPackages) {
      if (kept.length >= MAX_PACKAGES) break;
      if (!matchesFilter(cand.members)) continue;
      if (kept.some(k => jaccardSet(k.members, cand.members) >= DEDUP_JACCARD)) continue;

      const memberCards = cand.members.map(n => cardByName.get(n)).filter((c): c is Card => !!c);
      const wrs = memberCards.map(c => c.gih_wr).filter((v): v is number => v != null);
      const alsas = memberCards.map(c => c.alsa).filter((v): v is number => v != null);
      const cuCount = memberCards.filter(c => {
        const r = normalizeRarity(c.rarity);
        return r === 'C' || r === 'U';
      }).length;
      const colorLetters = new Set<string>();
      for (const c of memberCards) {
        for (const ch of extractColors(c.colors)) colorLetters.add(ch);
      }

      kept.push({
        id: [...cand.members].sort().join('|'),
        members: cand.members,
        avgLift: cand.avgLift,
        minLift: cand.minLift,
        density: cand.density,
        avgWr: wrs.length ? wrs.reduce((s, v) => s + v, 0) / wrs.length : null,
        avgAlsa: alsas.length ? alsas.reduce((s, v) => s + v, 0) / alsas.length : null,
        cuCount,
        colors: sortColorsWUBRG([...colorLetters].join('')),
      });
    }
    return kept;
  }, [rawPackages, colorFilters, cardByName]);

  if (loading) {
    return <SynergyListSkeleton rows={4} thumbs={2} gallery={false} />;
  }

  if (isError) {
    return (
      <div className="flex items-center justify-center gap-2 p-6 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-300">
        <AlertTriangle size={14} className="shrink-0" /> Could not load synergy packages. Try again later.
      </div>
    );
  }

  if (packages.length === 0) {
    return (
      <div className="p-6 rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
        {colorFilters.length
          ? 'No 3+ card synergy package matches this colour filter.'
          : 'No dense synergy packages detected for this set and format yet.'}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Package size={13} className="text-emerald-400" />
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
            Top {packages.length} Micro-Engines (3–5 cards)
          </span>
          <Tooltip content={
            <div className="max-w-[260px] text-[10px] leading-relaxed">
              Dense groups of 3–5 cards where at least 80% of pairs share an archetype-adjusted lift ≥ x{PACKAGE_MIN_LIFT.toFixed(2)}. Highlights reproducible C/U trophy engines rather than isolated rare combos.
            </div>
          }>
            <HelpCircle size={12} className="text-slate-600 hover:text-slate-400 cursor-help" />
          </Tooltip>
        </div>
        <span className="text-[10px] text-slate-500 hidden sm:inline">
          Click any card to inspect its full synergy web
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {packages.map((pkg, idx) => (
          <div
            key={pkg.id}
            className="rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-slate-700 transition-colors p-3.5 space-y-3"
          >
            {/* Package header: rank + colors + KPI pills */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black font-mono text-slate-500">#{idx + 1}</span>
                {pkg.colors && <ManaIcons colors={pkg.colors} size="sm" />}
                <span className="text-[10px] font-bold text-slate-400 bg-slate-800/80 px-1.5 py-0.5 rounded">
                  {pkg.cuCount}/{pkg.members.length} C/U
                </span>
                {!isSealed && pkg.avgAlsa != null && (
                  <span className="text-[10px] font-mono text-slate-500">
                    ALSA {pkg.avgAlsa.toFixed(1)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {pkg.avgWr != null && (
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-[11px] font-black text-indigo-300 tabular-nums">
                    {pkg.avgWr.toFixed(1)}% GIH
                  </span>
                )}
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-black text-emerald-300 tabular-nums">
                  <Sparkles size={10} /> x{pkg.avgLift.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Cards strip */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {pkg.members.map(name => {
                const c = cardByName.get(name);
                const r = c ? normalizeRarity(c.rarity) : 'C';
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => onSelectCard(name)}
                    className="group flex flex-col items-center gap-1 text-center min-w-0"
                  >
                    <div className="relative w-full aspect-[488/680] rounded-lg overflow-hidden bg-slate-950 border border-slate-800 group-hover:border-indigo-400 transition-all group-hover:-translate-y-0.5 shadow-md">
                      <CardImage
                        src={getCardImage(name)}
                        alt={name}
                        className="w-full h-full object-cover"
                      />
                      <span className={`absolute top-1 right-1 text-[8px] font-black px-1 rounded border backdrop-blur-sm ${RARITY_STYLES[r]}`}>
                        {r}
                      </span>
                    </div>
                    <span className="text-[10px] font-bold text-slate-300 group-hover:text-white leading-tight line-clamp-2 w-full">
                      {name}
                    </span>
                    {c?.gih_wr != null && (
                      <span className="text-[9px] font-mono text-slate-500 tabular-nums">
                        {c.gih_wr.toFixed(1)}%
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
