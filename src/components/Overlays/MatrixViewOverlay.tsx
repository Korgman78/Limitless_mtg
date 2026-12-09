import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Grid3X3, Search, Palette, Diamond, Network, HelpCircle, Maximize2, TableProperties } from 'lucide-react';
import type { Card } from '../../types';
import { RARITY_STYLES } from '../../constants';
import { normalizeRarity, getDeltaStyle, extractColors, getCardImage } from '../../utils/helpers';
import CardImage from '../Common/CardImage';
import { Tooltip } from '../Common/Tooltip';
import { useDebounce } from '../../hooks/useDebounce';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useCardMap } from '../../queries/useCardMap';
import { PairMatrixView } from './PairMatrixView';

type ViewMode = 'wralsa' | 'umap' | 'pairs' | 'community';

// Palette des communautés Louvain (couleurs distinctes, cyclique). -1 = isolée.
const COMMUNITY_COLORS = [
  '#6366f1', '#ec4899', '#22c55e', '#f59e0b', '#06b6d4',
  '#a855f7', '#ef4444', '#14b8a6', '#eab308', '#3b82f6',
  '#f97316', '#84cc16',
];
const communityColor = (c: number): string =>
  c < 0 ? '#64748b' : COMMUNITY_COLORS[c % COMMUNITY_COLORS.length];

const MODES: { id: ViewMode; label: string; Icon: typeof Grid3X3 }[] = [
  { id: 'wralsa', label: 'WR / ALSA', Icon: Grid3X3 },
  { id: 'umap', label: 'Card Map', Icon: Network },
  { id: 'pairs', label: 'Pair Matrix', Icon: TableProperties },
];

interface Deck {
  id: string | number;
  name: string;
  colors: string;
  wr: number;
  games: number;
  type: string;
  history: number[];
}

interface MatrixViewOverlayProps {
  cards: Card[];
  globalCards?: Card[];
  decks: Deck[];
  activeSet: string;
  activeFormat: string;
  archetypeFilter: string;
  globalMeanWR: number;
  onClose: () => void;
  onCardSelect?: (card: Card) => void;
}

// Mapping des couleurs MTG vers des couleurs CSS
const getManaColor = (colors: string | string[] | null | undefined): string => {
  const colorStr = Array.isArray(colors) ? colors.join('') : colors;
  const colorArr = extractColors(colorStr);
  if (!colorArr || colorArr.length === 0) return 'bg-slate-400'; // Colorless
  if (colorArr.length > 1) return 'bg-amber-500'; // Multicolor (gold)
  const c = colorArr[0].toUpperCase();
  switch (c) {
    case 'W': return 'bg-yellow-100';
    case 'U': return 'bg-blue-500';
    case 'B': return 'bg-violet-900';
    case 'R': return 'bg-red-500';
    case 'G': return 'bg-green-500';
    default: return 'bg-slate-400';
  }
};

// Mapping des raretés vers des couleurs CSS
const getRarityColor = (rarity: string): string => {
  const r = normalizeRarity(rarity);
  switch (r) {
    case 'M': return 'bg-orange-500'; // Mythic
    case 'R': return 'bg-amber-400'; // Rare
    case 'U': return 'bg-slate-300'; // Uncommon
    case 'C': return 'bg-slate-500'; // Common
    default: return 'bg-slate-400';
  }
};

const MatrixViewOverlayComponent: React.FC<MatrixViewOverlayProps> = ({
  cards,
  globalCards,
  decks,
  activeSet,
  activeFormat,
  archetypeFilter,
  globalMeanWR,
  onClose,
  onCardSelect,
}) => {
  // View mode: WR/ALSA scatter (default), card UMAP map, or Card x Pair heatmap
  const [viewMode, setViewMode] = useState<ViewMode>('wralsa');
  const graphMode = viewMode === 'umap' || viewMode === 'community';
  const isPairMatrix = viewMode === 'pairs';
  const [activeCommunity, setActiveCommunity] = useState<number | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  // Card map (UMAP coords + Louvain community) — lazy: only fetched in graph modes
  const { data: cardMap, isLoading: cardMapLoading } = useCardMap(activeSet, activeFormat, graphMode);

  // Filters state
  const [rarityFilter, setRarityFilter] = useState<string[]>([]);
  const [colorFilters, setColorFilters] = useState<string[]>([]);

  // Color mode: 'mana' or 'rarity'
  const [colorMode, setColorMode] = useState<'mana' | 'rarity'>('mana');

  // Reset community highlight when leaving community mode
  React.useEffect(() => { if (viewMode !== 'community') setActiveCommunity(null); }, [viewMode]);

  // Search state
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebounce(searchTerm, 200);

  // Hovered card for desktop panel
  const [hoveredCard, setHoveredCard] = useState<{ card: Card; x: number; y: number } | null>(null);

  // Mobile detection
  const isMobile = useIsMobile(768);

  // Zoom & pan state
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const pinchRef = useRef<{ initialDistance: number; initialScale: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; initialX: number; initialY: number } | null>(null);
  const isDragging = useRef(false);

  // Suivi du geste tactile en cours sur un point (déplacement / multi-touch) pour
  // distinguer un vrai tap d'un pan/pinch et ne réagir que sur un tap franc.
  const touchInfoRef = useRef<{ x: number; y: number; moved: boolean; multi: boolean } | null>(null);
  // Tooltip mobile UNIQUE (un seul à la fois -> jamais d'empilement). Affiché au
  // tap sur un point, positionné aux coordonnées du doigt, auto-masqué ensuite.
  const [mobileTip, setMobileTip] = useState<{ card: Card; name: string; wr: number; alsa: number | null; clientX: number; clientY: number } | null>(null);
  const tipHideTimerRef = useRef<number | null>(null);

  // Nettoyage du timer du tooltip au démontage.
  React.useEffect(() => () => {
    if (tipHideTimerRef.current) clearTimeout(tipHideTimerRef.current);
  }, []);

  // Empêche le zoom natif de la PAGE pendant un pinch sur le graphe. `touch-action:
  // none` (CSS) suffit pour le pan, mais sur iOS Safari le pinch est piloté par les
  // évènements `gesture*` et un `touchmove` multi-doigts — qu'il faut preventDefault
  // via des listeners NON passifs (impossible avec les handlers React, passifs).
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => { if (e.touches.length >= 2) e.preventDefault(); };
    const onGesture = (e: Event) => e.preventDefault();
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('gesturestart', onGesture as EventListener, { passive: false });
    el.addEventListener('gesturechange', onGesture as EventListener, { passive: false });
    return () => {
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('gesturestart', onGesture as EventListener);
      el.removeEventListener('gesturechange', onGesture as EventListener);
    };
  }, [isPairMatrix]);

  // Detect if format has ALSA (Draft vs Sealed)
  const isDraft = !activeFormat.toLowerCase().includes('sealed');

  // Filter cards based on rarity and color
  const filteredCards = useMemo(() => {
    let result = [...cards].filter(c => c.gih_wr !== null && c.gih_wr !== undefined);

    if (rarityFilter.length > 0) {
      result = result.filter(c => rarityFilter.includes(normalizeRarity(c.rarity)));
    }

    if (colorFilters.length > 0) {
      result = result.filter(c => {
        const cColors = extractColors(c.colors);
        if (colorFilters.includes('M') && cColors.length > 1) return true;
        if (colorFilters.includes('C') && cColors.length === 0) return true;
        const monoFilters = colorFilters.filter(f => ['W', 'U', 'B', 'R', 'G'].includes(f));
        if (monoFilters.length > 0) {
          for (const f of monoFilters) {
            if (cColors.includes(f)) return true;
          }
        }
        return false;
      });
    }

    return result;
  }, [cards, rarityFilter, colorFilters]);

  // Compute format stats from ALL cards (not filtered) - these are fixed reference points
  const formatStats = useMemo(() => {
    const allValidCards = cards.filter(c => c.gih_wr !== null && c.gih_wr !== undefined);
    const validWRs = allValidCards.map(c => c.gih_wr!).sort((a, b) => a - b);
    const validALSAs = allValidCards.filter(c => c.alsa != null).map(c => c.alsa!).sort((a, b) => a - b);

    const minWR = validWRs[0] ?? 45;
    const maxWR = validWRs[validWRs.length - 1] ?? 70;

    // Si on est en mode archétype (pas Global), utiliser le WR de l'archétype comme centre
    // Sinon utiliser le globalMeanWR (moyenne du format)
    let avgWR = globalMeanWR;
    if (archetypeFilter && archetypeFilter !== 'Global') {
      // Normaliser les couleurs pour comparaison (trier les lettres alphabétiquement)
      const normalizeColors = (colors: string) => {
        const base = colors.replace(' + Splash', '');
        return base.split('').sort().join('');
      };
      const normalizedFilter = normalizeColors(archetypeFilter);
      const matchingDeck = decks.find(d => normalizeColors(d.colors) === normalizedFilter);
      if (matchingDeck) {
        avgWR = matchingDeck.wr;
      }
    }

    // ALSA average from ALL cards
    const avgALSA = validALSAs.length > 0
      ? validALSAs.reduce((sum, a) => sum + a, 0) / validALSAs.length
      : 4.5;

    return { avgWR, minWR, maxWR, avgALSA };
  }, [cards, decks, archetypeFilter, globalMeanWR]);

  // Pearson correlation WR / ALSA (Draft only)
  const correlation = useMemo(() => {
    if (!isDraft) return null;
    const valid = filteredCards.filter(c => c.alsa != null);
    const n = valid.length;
    if (n < 3) return null;

    const wrs = valid.map(c => c.gih_wr!);
    const alsas = valid.map(c => c.alsa!);
    const meanWR = wrs.reduce((s, v) => s + v, 0) / n;
    const meanALSA = alsas.reduce((s, v) => s + v, 0) / n;

    let num = 0, denWR = 0, denALSA = 0;
    for (let i = 0; i < n; i++) {
      const dw = wrs[i] - meanWR;
      const da = alsas[i] - meanALSA;
      num += dw * da;
      denWR += dw * dw;
      denALSA += da * da;
    }
    const den = Math.sqrt(denWR * denALSA);
    return den === 0 ? null : num / den;
  }, [filteredCards, isDraft]);

  // Matrix bounds
  const minALSA = 1.25;
  const maxALSA = 8.75;
  const displayMinWR = isDraft ? formatStats.minWR - 1 : formatStats.avgWR - 8;
  const displayMaxWR = isDraft ? formatStats.maxWR + 1 : formatStats.avgWR + 12;

  // Bounds des coords UMAP (modes graphe) sur les cartes filtrées qui ont une entrée card_map
  const graphBounds = useMemo(() => {
    if (!cardMap) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0;
    for (const c of filteredCards) {
      const m = cardMap.get(c.name);
      if (!m) continue;
      n++;
      if (m.x < minX) minX = m.x; if (m.x > maxX) maxX = m.x;
      if (m.y < minY) minY = m.y; if (m.y > maxY) maxY = m.y;
    }
    return n > 0 ? { minX, maxX, minY, maxY } : null;
  }, [cardMap, filteredCards]);

  // Compute dot positions
  const cardDots = useMemo(() => {
    const searchLower = debouncedSearch.toLowerCase().trim();

    // --- Modes graphe (UMAP des cartes) : position depuis card_map ---
    if (graphMode) {
      if (!cardMap || !graphBounds) return [];
      const spanX = (graphBounds.maxX - graphBounds.minX) || 1;
      const spanY = (graphBounds.maxY - graphBounds.minY) || 1;
      const out: Array<{ card: Card; name: string; wr: number; alsa: number | null; x: number; y: number; colorClass: string; dotColor: string | null; community: number; rarity: string; isMatch: boolean }> = [];
      for (const c of filteredCards) {
        const m = cardMap.get(c.name);
        if (!m) continue;
        const dotColor = viewMode === 'community' ? communityColor(m.community) : null;
        out.push({
          card: c,
          name: c.name,
          wr: c.gih_wr!,
          alsa: c.alsa ?? null,
          x: 4 + ((m.x - graphBounds.minX) / spanX) * 92,
          y: 4 + ((m.y - graphBounds.minY) / spanY) * 92,
          colorClass: dotColor ? '' : (colorMode === 'mana' ? getManaColor(c.colors) : getRarityColor(c.rarity)),
          dotColor,
          community: m.community,
          rarity: normalizeRarity(c.rarity),
          isMatch: searchLower ? c.name.toLowerCase().includes(searchLower) : false,
        });
      }
      return out;
    }

    // --- Mode WR/ALSA (défaut, inchangé) ---
    const getYPosition = (wr: number) => {
      const clampedWR = Math.max(displayMinWR, Math.min(displayMaxWR, wr));
      const y = 100 - ((clampedWR - displayMinWR) / (displayMaxWR - displayMinWR)) * 100;
      return Math.max(2, Math.min(98, y));
    };

    // Deterministic horizontal jitter for Sealed cards so dots stay stable across filter/search updates
    const stableHash01 = (str: string): number => {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      return (h >>> 0) / 4294967296;
    };

    return filteredCards.map(c => ({
      card: c,
      name: c.name,
      wr: c.gih_wr!,
      alsa: c.alsa ?? null,
      x: isDraft && c.alsa
        ? ((Math.max(minALSA, Math.min(maxALSA, c.alsa)) - minALSA) / (maxALSA - minALSA)) * 100
        : 10 + stableHash01(c.name) * 80, // Deterministic horizontal spread for Sealed
      y: getYPosition(c.gih_wr!),
      colorClass: colorMode === 'mana' ? getManaColor(c.colors) : getRarityColor(c.rarity),
      dotColor: null as string | null,
      community: -1,
      rarity: normalizeRarity(c.rarity),
      isMatch: searchLower ? c.name.toLowerCase().includes(searchLower) : false,
    }));
  }, [filteredCards, isDraft, displayMinWR, displayMaxWR, minALSA, maxALSA, colorMode, debouncedSearch, graphMode, cardMap, graphBounds, viewMode]);

  // Légende des communautés (mode community) : groupes triés par taille
  const communityLegend = useMemo(() => {
    if (viewMode !== 'community') return [] as Array<{ community: number; count: number; color: string }>;
    const groups = new Map<number, number>();
    for (const d of cardDots) groups.set(d.community, (groups.get(d.community) || 0) + 1);
    return Array.from(groups.entries())
      .filter(([c]) => c >= 0)
      .sort((a, b) => b[1] - a[1])
      .map(([community, count]) => ({ community, count, color: communityColor(community) }));
  }, [viewMode, cardDots]);

  // Count search matches
  const matchCount = useMemo(() => {
    if (!debouncedSearch.trim()) return 0;
    return cardDots.filter(d => d.isMatch).length;
  }, [cardDots, debouncedSearch]);

  // Zoom/pan handlers
  const limitPan = useCallback((x: number, y: number, currentScale: number) => {
    const maxPan = (currentScale - 1) * 50;
    return {
      x: Math.min(maxPan, Math.max(-maxPan, x)),
      y: Math.min(maxPan, Math.max(-maxPan, y)),
    };
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    setScale(prev => {
      const newScale = Math.min(4, Math.max(1, prev + delta));
      if (newScale === 1) setPosition({ x: 0, y: 0 });
      return newScale;
    });
  }, []);

  const getTouchDistance = (touches: React.TouchList) => {
    if (touches.length < 2) return 0;
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (scale <= 1) return;
    e.preventDefault();
    isDragging.current = true;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: position.x,
      initialY: position.y,
    };
  }, [scale, position]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isDragging.current || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const newPos = limitPan(dragRef.current.initialX + dx / 2, dragRef.current.initialY + dy / 2, scale);
    setPosition(newPos);
  }, [scale, limitPan]);

  const handleMouseUp = useCallback(() => {
    isDragging.current = false;
    dragRef.current = null;
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinchRef.current = {
        initialDistance: getTouchDistance(e.touches),
        initialScale: scale,
      };
      isDragging.current = false;
    } else if (e.touches.length === 1 && scale > 1) {
      isDragging.current = true;
      dragRef.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        initialX: position.x,
        initialY: position.y,
      };
    }
  }, [scale, position]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const currentDistance = getTouchDistance(e.touches);
      const scaleChange = currentDistance / pinchRef.current.initialDistance;
      const newScale = Math.min(4, Math.max(1, pinchRef.current.initialScale * scaleChange));
      setScale(newScale);
      if (newScale === 1) setPosition({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && isDragging.current && dragRef.current) {
      const dx = e.touches[0].clientX - dragRef.current.startX;
      const dy = e.touches[0].clientY - dragRef.current.startY;
      const newPos = limitPan(dragRef.current.initialX + dx / 2, dragRef.current.initialY + dy / 2, scale);
      setPosition(newPos);
    }
  }, [scale, limitPan]);

  const handleTouchEnd = useCallback(() => {
    pinchRef.current = null;
    isDragging.current = false;
    dragRef.current = null;
  }, []);

  const handleDoubleClick = useCallback(() => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, []);

  // Aide contextuelle : explique l'intérêt du mode actif (variante Sealed sans ALSA)
  const help = useMemo<{ title: string; body: string }>(() => {
    if (viewMode === 'umap') {
      return {
        title: 'Card Map — similarity',
        body: 'Each dot is a card. Distance = how often two cards share the same 7-win trophy decks: neighbours are cards that win together, so cards naturally cluster into archetype packages. The axes themselves mean nothing — only closeness matters. Use it to spot a card’s package and its interchangeable alternatives.',
      };
    }
    if (viewMode === 'pairs') {
      return {
        title: 'Pair Matrix — archetype fit heatmap',
        body: 'Shows how each mono-color or colorless card performs across its color pairs. Cells show Card GIH WR minus the pure Pair WR — green = over-performs in that archetype, red = drags it down. Sort by Spread to spot secret two-color niche cards vs consistent flex picks.',
      };
    }
    if (viewMode === 'community') {
      return {
        title: 'Communities — synergy packages',
        body: 'Same map, but cards are auto-grouped into packages (colours) by clustering the co-play graph. Each colour ≈ the core of an archetype. A card sitting between two colours is a flexible bridge that fits both. Click a group in the legend to isolate it.',
      };
    }
    // wralsa
    return isDraft
      ? {
          title: 'WR / ALSA — value scatter',
          body: 'Each dot is a card. Vertical = win rate (higher is better); horizontal = average pick position (ALSA): left = taken early, right = taken late. The sweet spot is top-right — cards that win a lot yet go late, i.e. your most undervalued picks.',
        }
      : {
          title: 'Win rate distribution',
          body: 'Each dot is a card, placed vertically by win rate (higher = better). Horizontal position is only spread to avoid overlap — Sealed has no pick-order (ALSA) data. The coloured bands rank cards from BOMB down to CHAFF versus the pool average.',
        };
  }, [viewMode, isDraft]);

  const yAvg = 100 - ((formatStats.avgWR - displayMinWR) / (displayMaxWR - displayMinWR)) * 100;
  const xAvg = ((formatStats.avgALSA - minALSA) / (maxALSA - minALSA)) * 100;

  // For Sealed: calculate Y positions for tier thresholds
  const sealedTiers = useMemo(() => {
    if (isDraft) return null;

    const wrRange = displayMaxWR - displayMinWR;
    const pctPerPoint = 100 / wrRange;

    // Calculate Y position for a given delta from average
    const getY = (delta: number) => Math.max(0, Math.min(100, yAvg - (delta * pctPerPoint)));

    return {
      y9: getY(9),   // BOMB threshold (+9)
      y7: getY(7),   // TOP TIER threshold (+7)
      y5: getY(5),   // VERY GOOD threshold (+5)
      y3: getY(3),   // GOOD threshold (+3)
      y1: getY(1),   // SOLID PLAYABLE top (+1)
      yM1: getY(-1), // PLAYABLE bottom (-1)
      yM3: getY(-3), // FILLER threshold (-3)
      yM5: getY(-5), // CHAFF threshold (-5)
    };
  }, [isDraft, displayMaxWR, displayMinWR, yAvg]);

  // Close overlay on Escape (unless user is clearing a focused search input)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && activeEl.tagName === 'INPUT') {
          if (searchTerm) {
            e.stopPropagation();
            setSearchTerm('');
            return;
          }
          activeEl.blur();
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, searchTerm]);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Card Graphs"
      className="fade-in-soft fixed inset-0 z-[1000] bg-slate-950/95 backdrop-blur-sm flex flex-col"
    >
      {/* Mobile mode selector — compact, above the title */}
      <div className="md:hidden flex items-center gap-1 p-1.5 border-b border-slate-800 bg-slate-900/70">
        {MODES.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setViewMode(id)}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-md text-[10px] font-bold border transition-all ${viewMode === id ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-800 text-slate-400'}`}
          >
            <Icon size={12} /> {label}
          </button>
        ))}
      </div>

      {/* Header */}
      <div className="flex items-center justify-between gap-3 p-4 border-b border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <Network className="text-indigo-400 shrink-0" size={24} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-lg font-black text-white">Card Graphs</h2>
              <button
                onClick={() => setShowHelp(s => !s)}
                title="What is this view?"
                className={`p-1 rounded-md transition-colors ${showHelp ? 'text-indigo-300 bg-indigo-500/20' : 'text-slate-500 hover:text-indigo-300'}`}
              >
                <HelpCircle size={16} />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <p className="text-xs text-slate-500 truncate">
                {isPairMatrix
                  ? `${activeFormat} • Pair Performance Heatmap`
                  : `${activeFormat} • ${archetypeFilter === 'Global' ? 'Global' : archetypeFilter} • ${graphMode ? `${cardDots.length} / ${filteredCards.length} mapped` : `${filteredCards.length} cards`}`}
              </p>
              {viewMode === 'wralsa' && correlation !== null && (
                <Tooltip content={
                  <div className="text-center max-w-[220px]">
                    <div className="text-[10px] font-bold text-white mb-1">WR / ALSA Correlation</div>
                    <div className="text-[9px] text-slate-300">
                      {correlation < -0.67
                        ? 'Cards are picked very consistently with their win rate'
                        : correlation < -0.63
                          ? 'Cards are picked fairly consistently with their win rate'
                          : correlation < -0.58
                            ? 'Pick order moderately reflects win rate'
                            : 'Pick order weakly reflects win rate'}
                    </div>
                    <div className="text-[8px] text-slate-500 mt-1">Calibrated on {filteredCards.filter(c => c.alsa != null).length} cards</div>
                  </div>
                }>
                  <span className={`text-[9px] font-mono font-bold whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded cursor-help ${
                    correlation < -0.67 ? 'bg-emerald-500/20 text-emerald-400'
                    : correlation < -0.63 ? 'bg-indigo-500/20 text-indigo-400'
                    : correlation < -0.58 ? 'bg-yellow-500/20 text-yellow-400'
                    : 'bg-orange-500/20 text-orange-400'
                  }`}>
                    r = {correlation.toFixed(2)}
                  </span>
                </Tooltip>
              )}
            </div>
          </div>
        </div>

        {/* Desktop mode selector — centré entre le titre et la fermeture */}
        <div className="hidden md:flex items-center gap-1 mx-auto bg-slate-900/70 border border-slate-800 rounded-xl p-1">
          {MODES.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setViewMode(id)}
              className={`flex items-center gap-1.5 px-5 py-2 rounded-lg text-xs font-black transition-all ${viewMode === id ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-lg shadow-indigo-500/25' : 'text-slate-400 hover:text-white hover:bg-slate-800/60'}`}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>

        <button
          onClick={onClose}
          className="p-2 rounded-lg bg-slate-800 text-slate-400 hover:text-white transition-colors shrink-0"
        >
          <X size={20} />
        </button>
      </div>

      {/* Help popover — explains the active view (pédagogie) */}
      <AnimatePresence>
        {showHelp && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-b border-indigo-500/30 bg-indigo-950/40"
          >
            <div className="flex items-start gap-2.5 px-4 py-3">
              <HelpCircle size={16} className="text-indigo-300 mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-black text-indigo-300 uppercase tracking-wide mb-0.5">{help.title}</p>
                <p className="text-[11px] md:text-xs text-slate-300 leading-relaxed max-w-3xl">{help.body}</p>
              </div>
              <button onClick={() => setShowHelp(false)} className="text-slate-500 hover:text-white shrink-0"><X size={14} /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pair Matrix Mode */}
      {isPairMatrix ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/50">
            <div className="relative max-w-xs">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Search card in matrix..."
                className="w-full pl-8 pr-7 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <PairMatrixView
            cards={globalCards && globalCards.length > 0 ? globalCards : cards}
            activeSet={activeSet}
            activeFormat={activeFormat}
            searchTerm={debouncedSearch}
            onCardSelect={onCardSelect}
          />
        </div>
      ) : (
      <>
      {/* Filters */}
      <div className="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2 p-3 border-b border-slate-800 bg-slate-900/50">
        {/* Line 1: Colors + Search (mobile) / All inline (desktop) */}
        <div className="flex items-center gap-2">
          {/* Colors */}
          <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-full border border-slate-800">
            {['W', 'U', 'B', 'R', 'G'].map(c => (
              <button
                key={c}
                onClick={() => setColorFilters(prev => prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c])}
                className={`w-6 h-6 rounded-full flex items-center justify-center border transition-all ${colorFilters.includes(c) ? 'scale-110 shadow-md z-10' : 'opacity-60 hover:opacity-100 grayscale'}`}
                style={{ borderColor: colorFilters.includes(c) ? 'white' : 'transparent' }}
              >
                <img src={`https://svgs.scryfall.io/card-symbols/${c}.svg`} className="w-full h-full" />
              </button>
            ))}
            <div className="w-[1px] h-4 bg-slate-700 mx-1" />
            <button
              onClick={() => setColorFilters(prev => prev.includes('M') ? prev.filter(x => x !== 'M') : [...prev, 'M'])}
              className={`w-6 h-6 rounded-full bg-gradient-to-br from-yellow-400 via-red-500 to-blue-600 border flex items-center justify-center text-[8px] font-black text-white shadow-sm transition-all ${colorFilters.includes('M') ? 'border-white scale-110' : 'border-transparent opacity-60 grayscale'}`}
            >M</button>
            <button
              onClick={() => setColorFilters(prev => prev.includes('C') ? prev.filter(x => x !== 'C') : [...prev, 'C'])}
              className={`w-6 h-6 rounded-full bg-slate-400 border flex items-center justify-center text-[8px] font-black text-slate-900 shadow-sm transition-all ${colorFilters.includes('C') ? 'border-white scale-110' : 'border-transparent opacity-60'}`}
            >C</button>
          </div>

          {/* Search - on same line on mobile, after separator on desktop */}
          <div className="md:hidden relative flex items-center flex-1">
            <Search size={12} className="absolute left-2 text-slate-500 pointer-events-none" />
            <input
              type="text"
              placeholder="Find..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 text-slate-300 text-xs py-1.5 pl-7 pr-7 rounded-lg focus:border-indigo-500 focus:outline-none placeholder:text-slate-600"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2 text-slate-500 hover:text-white transition-colors"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {matchCount > 0 && <span className="md:hidden text-[10px] text-indigo-400 font-bold">{matchCount}</span>}

          <div className="hidden md:block w-[1px] h-6 bg-slate-700" />

          {/* Rarities - desktop inline */}
          <div className="hidden md:flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800">
            {['M', 'R', 'U', 'C'].map(r => {
              const isActive = rarityFilter.includes(r);
              return (
                <button
                  key={r}
                  onClick={() => setRarityFilter(prev => prev.includes(r) ? prev.filter(item => item !== r) : [...prev, r])}
                  className={`w-7 h-7 rounded flex items-center justify-center text-[10px] font-black transition-all border ${isActive ? `${RARITY_STYLES[r]} border-white/40 scale-105 shadow-lg` : 'bg-slate-800 border-transparent text-slate-500 opacity-40 hover:opacity-60'}`}
                >
                  {r}
                </button>
              );
            })}
            {rarityFilter.length > 0 && (
              <button onClick={() => setRarityFilter([])} className="p-1 text-slate-500 hover:text-white transition-colors">
                <X size={14} />
              </button>
            )}
          </div>

          <div className="hidden md:block w-[1px] h-6 bg-slate-700" />

          {/* Color mode toggle - desktop inline (masqué en mode Communities) */}
          {viewMode !== 'community' && (
            <Tooltip content={<span className="text-[10px] text-slate-200">{colorMode === 'mana' ? 'Colored by mana' : 'Colored by rarity'}</span>}>
              <div className="hidden md:flex items-center bg-slate-900 rounded-lg border border-slate-800 p-0.5">
                <button
                  onClick={() => setColorMode('mana')}
                  className={`p-1.5 rounded transition-all ${colorMode === 'mana' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                >
                  <Palette size={14} />
                </button>
                <button
                  onClick={() => setColorMode('rarity')}
                  className={`p-1.5 rounded transition-all ${colorMode === 'rarity' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                >
                  <Diamond size={14} />
                </button>
              </div>
            </Tooltip>
          )}

          <div className="hidden md:block w-[1px] h-6 bg-slate-700" />

          {/* Search - desktop */}
          <div className="hidden md:flex relative items-center">
            <Search size={12} className="absolute left-2 text-slate-500 pointer-events-none" />
            <input
              type="text"
              placeholder="Find card..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-36 bg-slate-900 border border-slate-700 text-slate-300 text-xs py-1.5 pl-7 pr-7 rounded-lg focus:border-indigo-500 focus:outline-none placeholder:text-slate-600"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-2 text-slate-500 hover:text-white transition-colors"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {matchCount > 0 && <span className="hidden md:inline text-[10px] text-indigo-400 font-bold">{matchCount} found</span>}

          {/* Reset zoom - desktop */}
          {scale > 1 && (
            <button
              onClick={handleDoubleClick}
              className="hidden md:block ml-auto px-3 py-1.5 text-xs font-bold bg-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors"
            >
              Reset zoom ({scale.toFixed(1)}x)
            </button>
          )}
        </div>

        {/* Line 2: Rarities + Color mode + Reset zoom (mobile only) */}
        <div className="flex md:hidden items-center gap-2">
          {/* Rarities */}
          <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800">
            {['M', 'R', 'U', 'C'].map(r => {
              const isActive = rarityFilter.includes(r);
              return (
                <button
                  key={r}
                  onClick={() => setRarityFilter(prev => prev.includes(r) ? prev.filter(item => item !== r) : [...prev, r])}
                  className={`w-7 h-7 rounded flex items-center justify-center text-[10px] font-black transition-all border ${isActive ? `${RARITY_STYLES[r]} border-white/40 scale-105 shadow-lg` : 'bg-slate-800 border-transparent text-slate-500 opacity-40 hover:opacity-60'}`}
                >
                  {r}
                </button>
              );
            })}
            {rarityFilter.length > 0 && (
              <button onClick={() => setRarityFilter([])} className="p-1 text-slate-500 hover:text-white transition-colors">
                <X size={14} />
              </button>
            )}
          </div>

          {/* Color mode toggle (masqué en mode Communities) */}
          {viewMode !== 'community' && (
            <Tooltip content={<span className="text-[10px] text-slate-200">{colorMode === 'mana' ? 'Colored by mana' : 'Colored by rarity'}</span>}>
              <div className="flex items-center bg-slate-900 rounded-lg border border-slate-800 p-0.5">
                <button
                  onClick={() => setColorMode('mana')}
                  className={`p-1.5 rounded transition-all ${colorMode === 'mana' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                >
                  <Palette size={14} />
                </button>
                <button
                  onClick={() => setColorMode('rarity')}
                  className={`p-1.5 rounded transition-all ${colorMode === 'rarity' ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-300'}`}
                >
                  <Diamond size={14} />
                </button>
              </div>
            </Tooltip>
          )}

          {/* Reset zoom */}
          {scale > 1 && (
            <button
              onClick={handleDoubleClick}
              className="ml-auto px-2 py-1 text-[10px] font-bold bg-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors"
            >
              Reset ({scale.toFixed(1)}x)
            </button>
          )}
        </div>
      </div>

      {/* Matrix - Portrait by default on mobile, full screen on desktop or landscape */}
      <div className="flex-1 p-4 pb-20 md:pb-4 overflow-hidden flex items-center justify-center">
        <div
          ref={containerRef}
          className={`relative touch-none bg-slate-900 rounded-xl border border-slate-800 overflow-hidden ${scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'} md:w-full md:h-full portrait:max-md:aspect-[3/4] portrait:max-md:h-full portrait:max-md:w-auto landscape:w-full landscape:h-full`}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onDoubleClick={handleDoubleClick}
        >
          {/* Zoomable content */}
          <div
            className="absolute inset-0 origin-center transition-transform duration-100"
            style={{ transform: `translate(${position.x}%, ${position.y}%) scale(${scale})` }}
          >
            {/* Décor WR/ALSA uniquement (lignes moyennes, quadrants, tiers Sealed) */}
            {viewMode === 'wralsa' && (<>
            {/* Average lines */}
            <div className="absolute left-0 right-0 border-t border-dashed border-slate-600/50" style={{ top: `${yAvg}%` }} />
            {isDraft && (
              <div className="absolute top-0 bottom-0 border-l border-dashed border-slate-600/50" style={{ left: `${xAvg}%` }} />
            )}

            {/* Quadrant labels for Draft */}
            {isDraft && (
              <>
                <div className="absolute top-2 left-2 text-[10px] md:text-xs text-purple-500/60 font-black">TOP TIER</div>
                <div className="absolute top-2 right-2 text-[10px] md:text-xs text-emerald-500/60 font-black">GEM</div>
                <div className="absolute bottom-2 left-2 text-[10px] md:text-xs text-red-500/60 font-black">OVERRATED</div>
                <div className="absolute bottom-2 right-2 text-[10px] md:text-xs text-slate-600/60 font-black">CHAFF</div>
              </>
            )}

            {/* Sealed tier zones with colored bands */}
            {!isDraft && sealedTiers && (
              <>
                {/* BOMB zone (+9 and above) */}
                <div className="absolute left-0 right-0 bg-purple-500/20" style={{ top: 0, height: `${sealedTiers.y9}%` }} />
                {/* TOP TIER zone (+7 to +9) */}
                <div className="absolute left-0 right-0 bg-purple-500/10" style={{ top: `${sealedTiers.y9}%`, height: `${sealedTiers.y7 - sealedTiers.y9}%` }} />
                {/* VERY GOOD zone (+5 to +7) */}
                <div className="absolute left-0 right-0 bg-emerald-500/10" style={{ top: `${sealedTiers.y7}%`, height: `${sealedTiers.y5 - sealedTiers.y7}%` }} />
                {/* GOOD zone (+3 to +5) */}
                <div className="absolute left-0 right-0 bg-emerald-500/5" style={{ top: `${sealedTiers.y5}%`, height: `${sealedTiers.y3 - sealedTiers.y5}%` }} />
                {/* SOLID PLAYABLE zone (+1 to +3) */}
                <div className="absolute left-0 right-0 bg-slate-500/5" style={{ top: `${sealedTiers.y3}%`, height: `${sealedTiers.y1 - sealedTiers.y3}%` }} />
                {/* PLAYABLE zone (-1 to +1) - centered on average */}
                <div className="absolute left-0 right-0 bg-slate-400/10 border-y border-slate-500/20" style={{ top: `${sealedTiers.y1}%`, height: `${sealedTiers.yM1 - sealedTiers.y1}%` }} />
                {/* FILLER zone (-1 to -3) */}
                <div className="absolute left-0 right-0 bg-slate-600/5" style={{ top: `${sealedTiers.yM1}%`, height: `${sealedTiers.yM3 - sealedTiers.yM1}%` }} />
                {/* BAD zone (-3 to -5) */}
                <div className="absolute left-0 right-0 bg-amber-500/10" style={{ top: `${sealedTiers.yM3}%`, height: `${sealedTiers.yM5 - sealedTiers.yM3}%` }} />
                {/* CHAFF zone (-5 and below) */}
                <div className="absolute left-0 right-0 bg-red-500/15" style={{ top: `${sealedTiers.yM5}%`, bottom: 0 }} />

                {/* Tier labels */}
                <div className="absolute right-3 text-[9px] md:text-[10px] text-purple-400/90 font-black" style={{ top: `${sealedTiers.y9 / 2}%`, transform: 'translateY(-50%)' }}>BOMB</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-purple-400/70 font-black" style={{ top: `${(sealedTiers.y9 + sealedTiers.y7) / 2}%`, transform: 'translateY(-50%)' }}>TOP TIER</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-emerald-400/70 font-black" style={{ top: `${(sealedTiers.y7 + sealedTiers.y5) / 2}%`, transform: 'translateY(-50%)' }}>VERY GOOD</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-emerald-400/50 font-black" style={{ top: `${(sealedTiers.y5 + sealedTiers.y3) / 2}%`, transform: 'translateY(-50%)' }}>GOOD</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-slate-300/60 font-black" style={{ top: `${(sealedTiers.y3 + sealedTiers.y1) / 2}%`, transform: 'translateY(-50%)' }}>SOLID</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-slate-400/80 font-black" style={{ top: `${yAvg}%`, transform: 'translateY(-50%)' }}>PLAYABLE</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-slate-500/70 font-black" style={{ top: `${(sealedTiers.yM1 + sealedTiers.yM3) / 2}%`, transform: 'translateY(-50%)' }}>FILLER</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-amber-400/70 font-black" style={{ top: `${(sealedTiers.yM3 + sealedTiers.yM5) / 2}%`, transform: 'translateY(-50%)' }}>BAD</div>
                <div className="absolute right-3 text-[9px] md:text-[10px] text-red-400/90 font-black" style={{ top: `${(sealedTiers.yM5 + 100) / 2}%`, transform: 'translateY(-50%)' }}>CHAFF</div>
              </>
            )}
            </>)}

            {/* Card dots */}
            {cardDots.map((dot, idx) => {
              const hasSearch = debouncedSearch.trim().length > 0;
              const commDimmed = activeCommunity != null && dot.community !== activeCommunity;
              const isDimmed = (hasSearch && !dot.isMatch) || commDimmed;
              const isHighlighted = hasSearch && dot.isMatch;

              // Mobile : un tap franc sur un point affiche son tooltip (nom + stats).
              // Pas de navigation ni de reset de zoom. Un seul tooltip partagé
              // (state) -> jamais d'empilement ; gardes moved/multi/pinch -> un
              // pan ou un pinch ne déclenche rien.
              if (isMobile) {
                return (
                  <motion.div
                    key={`${dot.name}-${idx}`}
                    initial={{ scale: 0, opacity: 0 }}
                    animate={{
                      scale: isHighlighted ? 1.8 : 1,
                      opacity: isDimmed ? 0.15 : 1,
                    }}
                    transition={isHighlighted
                      ? { type: 'spring', stiffness: 300, damping: 15 }
                      : { type: 'spring', stiffness: 400, damping: 20, delay: Math.min(idx * 0.005, 0.5) }
                    }
                    onTouchStart={(e) => {
                      const t = e.touches[0];
                      touchInfoRef.current = { x: t.clientX, y: t.clientY, moved: false, multi: e.touches.length > 1 };
                    }}
                    onTouchMove={(e) => {
                      const info = touchInfoRef.current;
                      if (!info) return;
                      if (e.touches.length > 1) info.multi = true;
                      const t = e.touches[0];
                      if (t && (Math.abs(t.clientX - info.x) > 8 || Math.abs(t.clientY - info.y) > 8)) info.moved = true;
                    }}
                    onTouchEnd={() => {
                      const info = touchInfoRef.current;
                      touchInfoRef.current = null;
                      // Tap franc uniquement : 1 doigt, immobile, hors pinch.
                      if (!info || info.moved || info.multi || pinchRef.current) return;
                      const margin = 90;
                      const cx = Math.max(margin, Math.min(window.innerWidth - margin, info.x));
                      setMobileTip({ card: dot.card, name: dot.name, wr: dot.wr, alsa: dot.alsa, clientX: cx, clientY: info.y });
                      if (tipHideTimerRef.current) clearTimeout(tipHideTimerRef.current);
                      tipHideTimerRef.current = window.setTimeout(() => setMobileTip(null), 4000);
                    }}
                    className={`absolute w-2 h-2 ${dot.colorClass} rounded-full -translate-x-1/2 -translate-y-1/2 transition-all cursor-pointer border ${isHighlighted ? 'border-white ring-2 ring-white/50 z-30' : 'border-white/20'}`}
                    style={{ left: `${dot.x}%`, top: `${dot.y}%`, backgroundColor: dot.dotColor || undefined }}
                  />
                );
              }

              // Desktop: hover for fixed panel, click for navigation
              return (
                <motion.div
                  key={`${dot.name}-${idx}`}
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{
                    scale: isHighlighted ? 1.8 : 1,
                    opacity: isDimmed ? 0.15 : 1,
                  }}
                  transition={isHighlighted
                    ? { type: 'spring', stiffness: 300, damping: 15 }
                    : { type: 'spring', stiffness: 400, damping: 20, delay: Math.min(idx * 0.005, 0.5) }
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onCardSelect?.(dot.card);
                  }}
                  onMouseEnter={() => setHoveredCard({ card: dot.card, x: dot.x, y: dot.y })}
                  onMouseLeave={() => setHoveredCard(null)}
                  className={`absolute w-2.5 h-2.5 ${dot.colorClass} rounded-full -translate-x-1/2 -translate-y-1/2 transition-all cursor-pointer border ${isHighlighted ? 'border-white ring-2 ring-white/50 z-30' : 'border-white/20 hover:brightness-125 hover:scale-150 hover:z-20'}`}
                  style={{ left: `${dot.x}%`, top: `${dot.y}%`, backgroundColor: dot.dotColor || undefined }}
                />
              );
            })}
          </div>

          {/* Axis labels */}
          {viewMode === 'wralsa' ? (
            <>
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[9px] md:text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                {isDraft ? 'Pick Order (ALSA)' : 'Performance Distribution'}
              </div>
              <div className="absolute left-2 top-1/2 -translate-y-1/2 -rotate-90 text-[9px] md:text-[10px] text-slate-500 font-bold uppercase tracking-wider whitespace-nowrap">
                Win Rate
              </div>
              {/* Average WR tooltip zone */}
              <Tooltip content={<div className="text-center"><div className="text-[10px] text-slate-400">{archetypeFilter && archetypeFilter !== 'Global' ? 'Archetype' : 'Format'} Average WR</div><div className="text-sm font-black text-white">{formatStats.avgWR.toFixed(1)}%</div></div>}>
                <div className="absolute left-0 right-0 h-4 cursor-help" style={{ top: `${yAvg}%`, transform: 'translateY(-50%)' }} />
              </Tooltip>
            </>
          ) : (
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[9px] md:text-[10px] text-slate-500/80 font-bold uppercase tracking-wider text-center px-4">
              Distance = card similarity · axes have no meaning
            </div>
          )}

          {/* Community legend (mode Communities) — cliquable pour surligner un groupe */}
          {viewMode === 'community' && communityLegend.length > 0 && (
            <div className="absolute top-2 left-2 z-20 bg-slate-900/85 backdrop-blur-sm border border-slate-800 rounded-lg p-2 max-w-[150px] max-h-[55%] overflow-y-auto no-scrollbar shadow-xl">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[8px] font-black text-slate-500 uppercase tracking-widest">Communities</p>
                {activeCommunity != null && (
                  <button onClick={() => setActiveCommunity(null)} className="text-[8px] font-black text-indigo-400 uppercase">Clear</button>
                )}
              </div>
              <div className="space-y-0.5">
                {communityLegend.map((g) => {
                  const isActive = activeCommunity === g.community;
                  return (
                    <button
                      key={g.community}
                      onClick={() => setActiveCommunity(prev => prev === g.community ? null : g.community)}
                      className={`w-full flex items-center gap-1.5 px-1 py-0.5 rounded transition-colors ${isActive ? 'bg-indigo-600/30' : 'hover:bg-slate-800/70'}`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: g.color }} />
                      <span className="text-[10px] text-slate-300 font-bold flex-1 text-left">Group {g.community + 1}</span>
                      <span className="text-[9px] text-slate-600 font-mono">{g.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Graph loading / empty states */}
          {graphMode && cardMapLoading && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest animate-pulse">Projecting cards…</p>
            </div>
          )}
          {graphMode && !cardMapLoading && cardDots.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-500 px-6 text-center pointer-events-none">
              <Network size={32} className="text-slate-700" />
              <p className="text-xs font-bold">No graph data yet for this format.</p>
              <p className="text-[10px] text-slate-600 max-w-xs">Precomputed by the ETL (etl_umap_cardmap.py).</p>
            </div>
          )}

          {/* Zoom indicator */}
          {scale > 1 && (
            <div className="absolute bottom-2 right-2 text-[10px] text-slate-500 bg-slate-900/80 px-2 py-1 rounded z-20">
              {scale.toFixed(1)}x
            </div>
          )}
        </div>
      </div>

      {/* Desktop: Fixed card preview panel */}
      <AnimatePresence>
        {!isMobile && hoveredCard && (
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            transition={{ duration: 0.15 }}
            className="fixed top-24 right-4 z-50 w-48 bg-slate-900/95 backdrop-blur-md border border-slate-700/50 rounded-xl shadow-2xl overflow-hidden"
          >
            {/* Card image */}
            <CardImage
              src={getCardImage(hoveredCard.card.name)}
              alt={hoveredCard.card.name}
              className="w-full aspect-[488/680] object-cover bg-slate-950"
              loading="eager"
            />

            {/* Card info */}
            <div className="p-3 space-y-2">
              <div className="flex items-start gap-2">
                <div className="text-sm font-bold text-white leading-tight line-clamp-2 flex-1">
                  {hoveredCard.card.name}
                </div>
                <div className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-black flex-shrink-0 ${RARITY_STYLES[normalizeRarity(hoveredCard.card.rarity)]}`}>
                  {normalizeRarity(hoveredCard.card.rarity)}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[9px] text-slate-500 uppercase tracking-wider">Win Rate</div>
                  <div className={`text-lg font-black ${getDeltaStyle(hoveredCard.card.gih_wr!, formatStats.avgWR)}`}>
                    {hoveredCard.card.gih_wr?.toFixed(1)}%
                  </div>
                </div>
                {isDraft && hoveredCard.card.alsa && (
                  <div className="text-right">
                    <div className="text-[9px] text-slate-500 uppercase tracking-wider">ALSA</div>
                    <div className="text-lg font-black text-white">
                      {hoveredCard.card.alsa.toFixed(2)}
                    </div>
                  </div>
                )}
              </div>

              {/* Delta indicator */}
              <div className="pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-500">vs. {archetypeFilter && archetypeFilter !== 'Global' ? 'archetype' : 'format'} avg</span>
                  <span className={`font-bold ${getDeltaStyle(hoveredCard.card.gih_wr!, formatStats.avgWR)}`}>
                    {(hoveredCard.card.gih_wr! - formatStats.avgWR) >= 0 ? '+' : ''}
                    {(hoveredCard.card.gih_wr! - formatStats.avgWR).toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tooltip mobile unique (tap sur un point) — un seul à la fois.
          Bouton discret pour ouvrir l'analyse détaillée de la carte. */}
      <AnimatePresence>
        {isMobile && mobileTip && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.1 }}
            className="fixed z-[9999] pointer-events-none -translate-x-1/2 -translate-y-full"
            style={{ left: mobileTip.clientX, top: mobileTip.clientY - 14 }}
          >
            <div className="pointer-events-auto bg-slate-800/95 backdrop-blur-md border border-slate-700/50 rounded-lg px-3 py-2 shadow-xl shadow-black/40 text-center whitespace-nowrap">
              <div className="text-[10px] font-bold text-white mb-1">{mobileTip.name}</div>
              <div className="flex gap-3 text-[9px] justify-center mb-1.5">
                <span className="text-slate-400">WR: <span className={getDeltaStyle(mobileTip.wr, formatStats.avgWR)}>{mobileTip.wr.toFixed(1)}%</span></span>
                {mobileTip.alsa !== null && <span className="text-slate-400">ALSA: <span className="text-white">{mobileTip.alsa.toFixed(2)}</span></span>}
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const card = mobileTip.card;
                  if (tipHideTimerRef.current) { clearTimeout(tipHideTimerRef.current); tipHideTimerRef.current = null; }
                  setMobileTip(null);
                  onCardSelect?.(card);
                }}
                className="w-full flex items-center justify-center gap-1 px-2 py-1 rounded-md bg-indigo-600/90 hover:bg-indigo-500 active:bg-indigo-500 text-white text-[9px] font-bold uppercase tracking-wide transition-colors"
              >
                <Maximize2 size={10} /> Card analysis
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </>
      )}

    </motion.div>
  );
};

// Memoized export pour éviter les re-renders inutiles
export const MatrixViewOverlay = React.memo(MatrixViewOverlayComponent);
MatrixViewOverlay.displayName = 'MatrixViewOverlay';
