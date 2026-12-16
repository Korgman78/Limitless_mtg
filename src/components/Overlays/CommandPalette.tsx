import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  BookOpen,
  CornerDownLeft,
  FlaskConical,
  Layers,
  Newspaper,
  Repeat,
  Search,
  Swords,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type { Card, Deck } from '../../types';
import { RARITY_STYLES } from '../../constants';
import { getCardImage, getDeltaStyle, normalizeArchetypeName, normalizeRarity } from '../../utils/helpers';
import { haptics } from '../../utils/haptics';
import { CardImage, ManaIcons } from '../Common';

interface CommandPaletteProps {
  cards: Card[];
  decks: Deck[];
  globalMeanWR: number;
  activeSet: string;
  onSelectCard: (card: Card) => void;
  onSelectDeck: (deck: Deck) => void;
  onNavigateTab: (tab: string) => void;
  onOpenGuide: () => void;
  onClose: () => void;
}

type PaletteItem =
  | { kind: 'card'; id: string; card: Card }
  | { kind: 'deck'; id: string; deck: Deck }
  | { kind: 'nav'; id: string; tab: string; label: string; hint: string; Icon: React.ComponentType<{ size?: number; className?: string }> };

const NAV_ITEMS: Array<Extract<PaletteItem, { kind: 'nav' }>> = [
  { kind: 'nav', id: 'nav-decks', tab: 'decks', label: 'Metagame Breakdown', hint: 'Archetypes & format blueprint', Icon: Layers },
  { kind: 'nav', id: 'nav-cards', tab: 'cards', label: 'Cards Ratings', hint: 'GIH WR, ALSA, flex & niche', Icon: Zap },
  { kind: 'nav', id: 'nav-compare', tab: 'compare', label: 'Compare', hint: 'Format & skill-level shifts', Icon: Repeat },
  { kind: 'nav', id: 'nav-trophies', tab: 'trophies', label: 'Trophy Decks', hint: '7-win archetype skeletons', Icon: Trophy },
  { kind: 'nav', id: 'nav-lab', tab: 'lab', label: 'Deck & Sealed Lab', hint: 'Sealed optimizer & deck audit', Icon: FlaskConical },
  { kind: 'nav', id: 'nav-practice', tab: 'practice', label: 'Draft Stats & Practice', hint: '17Lands format blueprints, key pick drills & mythic pods', Icon: Swords },
  { kind: 'nav', id: 'nav-press', tab: 'press', label: 'Press Review', hint: 'Articles, videos & card links', Icon: Newspaper },
  { kind: 'nav', id: 'nav-guide', tab: '__guide', label: 'User Guide & Glossary', hint: 'How metrics & tools work', Icon: BookOpen },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  cards,
  decks,
  globalMeanWR,
  activeSet,
  onSelectCard,
  onSelectDeck,
  onNavigateTab,
  onOpenGuide,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const topCards = [...cards]
        .filter((c) => c.gih_wr != null)
        .sort((a, b) => (b.gih_wr ?? 0) - (a.gih_wr ?? 0))
        .slice(0, 3)
        .map((card): PaletteItem => ({ kind: 'card', id: `card-${card.id}`, card }));
      return [...NAV_ITEMS, ...topCards];
    }

    const matchedCards = cards
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return (b.gih_wr ?? 0) - (a.gih_wr ?? 0);
      })
      .slice(0, 6)
      .map((card): PaletteItem => ({ kind: 'card', id: `card-${card.id}`, card }));

    const matchedDecks = decks
      .filter(
        (d) =>
          d.games > 0 &&
          (d.name.toLowerCase().includes(q) ||
            d.colors.toLowerCase().includes(q) ||
            normalizeArchetypeName(d.name).toLowerCase().includes(q)),
      )
      .sort((a, b) => b.wr - a.wr)
      .slice(0, 4)
      .map((deck): PaletteItem => ({ kind: 'deck', id: `deck-${deck.id}`, deck }));

    const matchedNav = NAV_ITEMS.filter(
      (n) => n.label.toLowerCase().includes(q) || n.hint.toLowerCase().includes(q),
    );

    return [...matchedCards, ...matchedDecks, ...matchedNav];
  }, [query, cards, decks]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const executeItem = useCallback((item: PaletteItem) => {
    haptics.light();
    onClose();
    if (item.kind === 'card') {
      onSelectCard(item.card);
    } else if (item.kind === 'deck') {
      onSelectDeck(item.deck);
    } else if (item.tab === '__guide') {
      onOpenGuide();
    } else {
      onNavigateTab(item.tab);
    }
  }, [onClose, onSelectCard, onSelectDeck, onOpenGuide, onNavigateTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selectedIndex]) {
        e.preventDefault();
        executeItem(items[selectedIndex]);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [items, selectedIndex, onClose, executeItem]);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Quick search"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={onClose}
      className="fixed inset-0 z-[1200] bg-slate-950/75 backdrop-blur-sm flex items-start justify-center p-3 pt-[10vh] md:pt-[12vh]"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: -8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: -8 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
          <Search size={18} className="text-indigo-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${activeSet || 'set'} cards, archetypes or views…`}
            className="w-full bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="p-1 text-slate-500 hover:text-slate-200 transition-colors"
            >
              <X size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick search"
            className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-slate-700 bg-slate-800/80 text-[10px] font-mono text-slate-400 hover:text-white"
          >
            ESC
          </button>
        </div>

        {/* Results */}
        <div role="listbox" aria-label="Search results" className="max-h-[60vh] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No matching cards, archetypes, or views for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === selectedIndex;
              const prevKind = idx > 0 ? items[idx - 1].kind : null;
              const showGroupLabel = !query.trim() && item.kind !== prevKind;
              return (
                <React.Fragment key={item.id}>
                  {showGroupLabel && (
                    <div className="px-3 pt-2 pb-0.5 text-[10px] font-black uppercase tracking-widest text-slate-500">
                      {item.kind === 'nav' ? 'Jump to' : 'Top Cards'}
                    </div>
                  )}
                  <button
                    ref={(el) => { itemRefs.current[idx] = el; }}
                    role="option"
                    aria-selected={active}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      active ? 'bg-indigo-500/20 text-white' : 'text-slate-300 hover:bg-slate-800/70'
                    }`}
                  >
                    {item.kind === 'card' ? (
                      <>
                        <CardImage
                          src={getCardImage(item.card.name)}
                          alt=""
                          className="h-9 w-[26px] rounded-[3px] border border-slate-700 bg-black object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate text-slate-100">{item.card.name}</div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className={`text-[9px] px-1 rounded border font-black ${RARITY_STYLES[normalizeRarity(item.card.rarity)]}`}>
                              {normalizeRarity(item.card.rarity)}
                            </span>
                            <ManaIcons colors={item.card.colors} size="sm" />
                          </div>
                        </div>
                        <span className={`text-sm font-black tabular-nums shrink-0 ${getDeltaStyle(item.card.gih_wr, globalMeanWR)}`}>
                          {item.card.gih_wr != null ? `${item.card.gih_wr.toFixed(1)}%` : '--'}
                        </span>
                      </>
                    ) : item.kind === 'deck' ? (
                      <>
                        <div className="w-8 flex items-center justify-center shrink-0">
                          <ManaIcons colors={item.deck.colors.split(' +')[0]} size="sm" isSplash={item.deck.colors.includes('Splash')} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate text-slate-100">{normalizeArchetypeName(item.deck.name)}</div>
                          <div className="text-[11px] text-slate-400">{item.deck.type}</div>
                        </div>
                        <span className={`text-sm font-black tabular-nums shrink-0 ${getDeltaStyle(item.deck.wr, globalMeanWR)}`}>
                          {item.deck.wr > 0 ? `${item.deck.wr.toFixed(1)}%` : '--'}
                        </span>
                      </>
                    ) : (
                      <>
                        <div className="w-8 h-8 rounded-lg bg-slate-800/80 flex items-center justify-center text-indigo-300 shrink-0">
                          <item.Icon size={16} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold truncate text-slate-100">{item.label}</div>
                          <div className="text-[11px] text-slate-400 truncate">{item.hint}</div>
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 shrink-0">Jump</span>
                      </>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="hidden sm:flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-4 py-2 text-[10px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <CornerDownLeft size={11} /> Enter to open · ↑↓ to navigate
          </span>
          <span>Cards · Archetypes · Views</span>
        </div>
      </motion.div>
    </motion.div>
  );
};
