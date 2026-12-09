import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Search, Layers, Zap, ChevronRight, ArrowUpDown, SlidersHorizontal,
  X, Repeat, Newspaper, ArrowUp, RefreshCw, TrendingUp, TrendingDown, Network, Trophy, Activity, BookOpen, Anchor, Link2, Crosshair, FlaskConical, LayoutGrid, Swords
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import type { Deck, Card, SortConfig } from './types';

// Constants
import { FORMAT_OPTIONS, PAIRS, TRIOS, RARITY_STYLES } from './constants';

// React Query hooks
import { useSets } from './queries/useSets';
import { useDecks } from './queries/useDecks';
import { useCards } from './queries/useCards';
import { useCardImages } from './queries/useCardImages';
import { useFormatFlex } from './queries/useFormatFlex';
import { useFormatNiche, isNicheFormat } from './queries/useFormatNiche';
import { queryKeys } from './queries/keys';
import { supabase } from './supabase';

// Hooks
import { useDebounce } from './hooks/useDebounce';
import { useLocalStorage } from './hooks/useLocalStorage';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { useCoachMarks } from './hooks/useCoachMarks';
import { useUrlState } from './hooks/useUrlState';
import { readSharedDraftFromUrl, clearSharedDraftFromUrl, type SharedDraft } from './utils/draftChallenge';

// Utils
import { haptics } from './utils/haptics';

// Helpers
import { areColorsEqual, extractColors, normalizeRarity, getDeltaStyle, getCardImage, normalizeArchetypeName, sortColorsWUBRG } from './utils/helpers';

// Components
import { ManaIcons, ErrorBanner, Skeleton, CardSkeleton, DeckSkeleton, CoachMarkWrapper, CardImage, NicheBadge } from './components/Common';
import { TrendIndicator } from './components/Charts/TrendIndicator';
import { MetagamePieChart, PairBreakdownChart, Sparkline } from './components/Charts';
import { ArchetypeDashboard, CardDetailOverlay, MatrixViewOverlay, CardSynergiesOverlay, SwipeableOverlay, GuideOverlay, CommandPalette } from './components/Overlays';
import { DraftPracticeOverlay } from './components/Overlays/DraftPracticeOverlay';
import { FormatComparison, PressReview, FormatBlueprint, TrophyDecks, DeckLab, type LabMode } from './components/Features';
import { MetagamePulsePopup } from './components/Features/MetagamePulse/MetagamePulsePopup';
import { SearchAutocomplete } from './components/Common';

// Memoized Sidebar component to prevent unnecessary re-renders
interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  onPrefetch: (tab: string) => void;
  onOpenGuide: () => void;
}

const VALID_TABS = new Set(['decks', 'cards', 'compare', 'trophies', 'lab', 'practice', 'press']);

const Sidebar = React.memo<SidebarProps>(({ activeTab, onTabChange, onPrefetch, onOpenGuide }) => {
  type NavTheme = {
    activeCard: string;
    rail: string;
    iconActive: string;
    iconIdle: string;
  };

  const ANALYTICS_THEME: NavTheme = {
    activeCard: 'bg-gradient-to-r from-indigo-500/20 via-indigo-500/12 to-cyan-500/12 border-indigo-400/50 shadow-[0_8px_24px_-14px_rgba(99,102,241,0.75)]',
    rail: 'bg-gradient-to-b from-indigo-400 to-cyan-400',
    iconActive: 'text-indigo-300',
    iconIdle: 'text-indigo-400/85',
  };

  const NAV_THEMES: Record<string, NavTheme> = {
    decks: ANALYTICS_THEME,
    cards: ANALYTICS_THEME,
    compare: ANALYTICS_THEME,
    trophies: ANALYTICS_THEME,
    lab: {
      activeCard: 'bg-gradient-to-r from-indigo-500/20 via-indigo-500/12 to-emerald-500/15 border-indigo-400/50 shadow-[0_8px_24px_-14px_rgba(99,102,241,0.75)]',
      rail: 'bg-gradient-to-b from-emerald-400 to-indigo-400',
      iconActive: 'text-emerald-300',
      iconIdle: 'text-emerald-400/90',
    },
    practice: {
      activeCard: 'bg-gradient-to-r from-emerald-500/20 via-teal-500/12 to-indigo-500/12 border-emerald-400/50 shadow-[0_8px_24px_-14px_rgba(16,185,129,0.65)]',
      rail: 'bg-gradient-to-b from-emerald-400 to-teal-400',
      iconActive: 'text-teal-300',
      iconIdle: 'text-teal-400/90',
    },
    press: {
      activeCard: 'bg-gradient-to-r from-sky-500/20 via-indigo-500/12 to-indigo-500/10 border-sky-400/50 shadow-[0_8px_24px_-14px_rgba(56,189,248,0.6)]',
      rail: 'bg-gradient-to-b from-sky-400 to-indigo-400',
      iconActive: 'text-sky-300',
      iconIdle: 'text-sky-400/85',
    },
  };

  const navBtn = (tab: string, label: string, Icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>) => {
    const isActive = activeTab === tab;
    const theme = NAV_THEMES[tab] || NAV_THEMES.decks;
    return (
      <button
        key={tab}
        type="button"
        aria-current={isActive ? 'page' : undefined}
        onMouseEnter={() => onPrefetch(tab)}
        onClick={() => onTabChange(tab)}
        className={`relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 ${
          isActive
            ? `${theme.activeCard} text-white font-bold`
            : 'text-slate-200 border-slate-800/90 bg-slate-800/35 hover:bg-indigo-500/10 hover:border-indigo-400/40 hover:text-white font-semibold'
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className={`absolute left-0 top-2 bottom-2 w-1 rounded-r-full ${theme.rail}`}
          />
        )}
        <Icon
          size={19}
          strokeWidth={isActive ? 2.5 : 2.1}
          className={`${isActive ? theme.iconActive : theme.iconIdle} shrink-0`}
        />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  return (
    <nav aria-label="Primary navigation" className="hidden md:flex flex-col w-64 bg-slate-900/95 border-r border-slate-800/90 p-4 flex-shrink-0">
      <div className="mb-7 px-2">
        <h1 className="text-2xl font-black tracking-tighter bg-gradient-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">LIMITLESS</h1>
        <p className="text-xs text-slate-500 font-medium tracking-wide">MTG LIMITED ANALYTICS</p>
      </div>

      <div className="space-y-5">
        <div>
          <p className="px-3 mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Analytics</p>
          <div className="space-y-1.5">
            {navBtn('decks', 'Metagame Breakdown', Layers)}
            {navBtn('cards', 'Cards Ratings', Zap)}
            {navBtn('compare', 'Compare', Repeat)}
            {navBtn('trophies', 'Trophy Decks', Trophy)}
          </div>
        </div>

        <div>
          <p className="px-3 mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Workbench</p>
          <div className="space-y-1.5">
            {navBtn('lab', 'Deck & Sealed Lab', FlaskConical)}
            {navBtn('practice', 'Draft Practice', Swords)}
          </div>
        </div>

        <div>
          <p className="px-3 mb-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Community</p>
          <div className="space-y-1.5">
            {navBtn('press', 'Press Review', Newspaper)}
          </div>
        </div>
      </div>

      <div className="mt-auto pt-6 space-y-4">
        {/* App guide — opens the feature walkthrough popup */}
        <button
          type="button"
          onClick={onOpenGuide}
          className="group flex w-full items-center gap-2.5 rounded-xl border border-slate-800/90 bg-slate-800/35 px-3 py-2.5 text-slate-200 transition-all hover:border-indigo-400/40 hover:bg-indigo-500/10 hover:text-white"
        >
          <BookOpen size={18} strokeWidth={2.5} className="text-violet-400 transition-transform group-hover:scale-110" />
          <span className="text-sm font-bold">Guide</span>
          <span className="ml-auto text-[10px] font-medium text-slate-500 group-hover:text-slate-300">How it works</span>
        </button>

        <div className="border-t border-slate-800 pt-4 text-[10px] text-slate-500 leading-relaxed px-2">
          <p className="mb-2">
            <span className="font-bold text-slate-400 uppercase">Credits:</span> Data sourced from <a href="https://www.17lands.com" target="_blank" rel="noopener noreferrer" className="text-indigo-400 hover:underline">17lands.com</a>. Don't forget to play with <a href="https://www.17lands.com/getting_started" target="_blank" rel="noopener noreferrer" className="text-indigo-400 hover:underline">their tracker</a> on!
          </p>
          <p>
            Limitless is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
          </p>
        </div>
        <div className="flex gap-4 px-2 opacity-75 hover:opacity-100 transition-opacity">
          <span className="text-[10px] text-slate-400">v1.5.0</span>
          <span className="text-[10px] text-slate-400 font-mono uppercase tracking-tighter">Updated Daily</span>
        </div>
      </div>
    </nav>
  );
});
Sidebar.displayName = 'Sidebar';

const DecksTabSkeleton: React.FC = () => (
  <motion.div
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    transition={{ duration: 0.22 }}
    className="relative space-y-4 md:space-y-6"
  >
    <div className="pointer-events-none absolute inset-0 opacity-40">
      <div className="h-full w-full bg-[radial-gradient(circle_at_10%_20%,rgba(99,102,241,0.14),transparent_45%),radial-gradient(circle_at_90%_10%,rgba(34,211,238,0.1),transparent_40%)]" />
    </div>

    <motion.div
      initial={{ y: 6, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.25, delay: 0.02 }}
      className="relative flex justify-end"
    >
      <Skeleton className="h-10 w-full md:w-64 rounded-xl" />
    </motion.div>

    <div className="relative grid grid-cols-1 lg:grid-cols-2 gap-4">
      {[0, 1].map((i) => (
        <motion.div
          key={i}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.26, delay: 0.05 + i * 0.04 }}
        >
          <Skeleton className="h-64 rounded-2xl" />
        </motion.div>
      ))}
    </div>

    <motion.div
      initial={{ y: 6, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.22, delay: 0.1 }}
      className="relative pt-2"
    >
      <div className="absolute left-0 right-0 top-0 h-px bg-gradient-to-r from-transparent via-slate-700 to-transparent" />
      <div className="flex items-center gap-3 mb-4">
        <Skeleton className="w-1 h-6 rounded-full" />
        <Skeleton className="h-7 w-56 rounded-lg" />
        <div className="flex-1 h-px bg-gradient-to-r from-slate-700/50 to-transparent" />
      </div>
    </motion.div>

    <div className="relative space-y-2 md:space-y-0 md:grid md:grid-cols-2 xl:grid-cols-3 gap-4">
      {[...Array(10)].map((_, idx) => (
        <motion.div
          key={idx}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.25, delay: 0.12 + idx * 0.025 }}
        >
          <DeckSkeleton />
        </motion.div>
      ))}
    </div>

    <motion.div
      initial={{ y: 8, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.28, delay: 0.28 }}
      className="relative"
    >
      <Skeleton className="h-72 rounded-3xl" />
    </motion.div>
  </motion.div>
);

const ARCHETYPE_TINTS: Record<string, string> = {
  W: '248, 250, 252',
  U: '96, 165, 250',
  B: '192, 132, 252',
  R: '251, 113, 133',
  G: '74, 222, 128',
};

const getArchetypeSurface = (colors: string) => {
  const symbols = sortColorsWUBRG(extractColors(colors)).split('').filter(Boolean);
  const palette = (symbols.length > 0 ? symbols : ['U']).map((symbol) => ARCHETYPE_TINTS[symbol] || ARCHETYPE_TINTS.U);
  const [primary, secondary = primary, tertiary = secondary] = palette;

  return {
    border: `rgba(${primary}, 0.22)`,
    glow: `radial-gradient(circle at 0% 50%, rgba(${primary}, 0.1), transparent 52%), radial-gradient(circle at 100% 0%, rgba(${secondary}, 0.08), transparent 34%)`,
    panel: `linear-gradient(135deg, rgba(${primary}, 0.08), rgba(15, 23, 42, 0) 30%), linear-gradient(120deg, rgba(${secondary}, 0.05), rgba(15, 23, 42, 0) 54%), linear-gradient(180deg, rgba(15, 23, 42, 0.96), rgba(2, 6, 23, 0.98))`,
    rail: `linear-gradient(180deg, rgba(${primary}, 0.72), rgba(${secondary}, 0.3), rgba(${tertiary}, 0.08))`,
    pillBg: `rgba(${primary}, 0.07)`,
    pillBorder: `rgba(${primary}, 0.18)`,
    cardShadow: `0 20px 40px -36px rgba(${primary}, 0.22)`,
    statShadow: `0 16px 28px -26px rgba(${primary}, 0.28)`,
    sparkBg: `rgba(${secondary}, 0.04)`,
  };
};

const getMobileArchetypeLabel = (name: string) =>
  normalizeArchetypeName(name).replace(/\s*\([WUBRG]+\)/g, '').replace(/\s+/g, ' ').trim();

export default function MTGLimitedApp(): React.ReactElement {
  // --- Coach Marks for Onboarding ---
  const { isUnseen, markAsSeen, getMessage } = useCoachMarks();

  // --- Persisted State (Smart Defaults) ---
  const [activeTab, setActiveTab] = useLocalStorage<string>('limitless-tab', 'decks');
  const [activeFormat, setActiveFormat] = useLocalStorage<string>('limitless-format', 'PremierDraft');
  // Pas de set par defaut : un nouveau visiteur recoit le set actif le plus
  // recent (start_date) via l'effet de realignement plus bas.
  const [activeSet, setActiveSet] = useLocalStorage<string>('limitless-set', '');
  const [deckTypeFilter, setDeckTypeFilter] = useLocalStorage<string>('limitless-deckType', 'Two colors');
  const [archetypeFilter, setArchetypeFilter] = useLocalStorage<string>('limitless-archetype', 'Global');
  const [sortConfig, setSortConfig] = useLocalStorage<SortConfig>('limitless-sort', { key: 'gih_wr', dir: 'desc' });

  // --- React Query Data ---
  const { data: availableSets = [], error: setsError } = useSets();
  const { data: decksData, isLoading: decksLoading, error: decksError, refetch: refetchDecks } = useDecks(activeSet, activeFormat);
  const { data: cardsData, isLoading: cardsLoading, error: cardsError, refetch: refetchCards } = useCards(activeSet, activeFormat, archetypeFilter);
  // Données globales pour FormatBlueprint (indépendantes du filtre d'archétype sélectionné dans l'onglet Cards)
  const { data: globalCardsData, isLoading: globalCardsLoading } = useCards(activeSet, activeFormat, 'Global');

  // Registre des URLs d'images CDN directes + CMC pour le set actif (alimente getCardImage + filtre CMC).
  // Le re-render au chargement bascule les <img> du fallback API vers le CDN direct.
  const { data: setCardCatalog } = useCardImages(activeSet);
  const cmcByName = setCardCatalog?.cmcByName;

  const decks = decksData?.decks || [];
  const totalGames = decksData?.totalGames || 1;
  const cards = cardsData?.cards || [];
  const globalMeanWR = cardsData?.globalMeanWR || 55.0;
  // Données globales pour FormatBlueprint
  const globalCards = globalCardsData?.cards || [];
  const globalMeanWRForBlueprint = globalCardsData?.globalMeanWR || 55.0;
  const loading = cardsLoading;

  // Le set actif est persisté en localStorage : quand un set passe inactif côté
  // Supabase (rotation de format), les visiteurs de retour gardent un code absent
  // de la liste. Le <select> retombe alors visuellement sur la 1re option pendant
  // que les requêtes continuent d'interroger l'ancien set — on réaligne sur le
  // set le plus récent. Couvre aussi le premier passage (activeSet vide) :
  // useSets trie par start_date décroissante.
  useEffect(() => {
    if (!availableSets.length) return;
    if (availableSets.some(s => s.code === activeSet)) return;
    setActiveSet(availableSets[0].code);
  }, [availableSets, activeSet, setActiveSet]);

  // Combine errors from all queries
  const queryError = setsError || decksError || cardsError;

  // --- Non-persisted State ---
  const [chartMode, setChartMode] = useState<string>('meta');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const debouncedSearchTerm = useDebounce<string>(searchTerm, 300);

  const [rarityFilter, setRarityFilter] = useState<string[]>([]);
  const [colorFilters, setColorFilters] = useState<string[]>([]);
  const [cmcFilters, setCmcFilters] = useState<number[]>([]);
  const [showMobileCardFilters, setShowMobileCardFilters] = useState<boolean>(false);

  // --- Flex cards filter (Cards tab) ---
  // Lazy: the cross-archetype query only runs after the first activation.
  const [flexActive, setFlexActive] = useState<boolean>(false);
  const [flexQueryEnabled, setFlexQueryEnabled] = useState<boolean>(false);
  const { data: flexData, isLoading: flexLoading } = useFormatFlex(activeSet, activeFormat, flexQueryEnabled);
  const flexNames = flexData?.flexNames;
  const flexScores = flexData?.flexScoreByName;

  const toggleFlex = useCallback(() => {
    haptics.light();
    setFlexQueryEnabled(true);
    setNicheActive(false);
    setFlexActive(prev => !prev);
  }, []);

  // --- Niche cards filter (Cards tab) — the opposite of FLEX ---
  // Mono-colour C/U that shine in one pair of their colour only. Same lazy
  // loading; FLEX and NICHE are mutually exclusive. Draft formats only.
  const [nicheActive, setNicheActive] = useState<boolean>(false);
  const [nicheQueryEnabled, setNicheQueryEnabled] = useState<boolean>(false);
  const nicheAvailable = isNicheFormat(activeFormat);
  const { data: nicheData, isLoading: nicheLoading } = useFormatNiche(activeSet, activeFormat, nicheQueryEnabled);
  const nicheByName = nicheActive && nicheAvailable ? nicheData?.nicheByName : undefined;

  const toggleNiche = useCallback(() => {
    haptics.light();
    setNicheQueryEnabled(true);
    setFlexActive(false);
    setNicheActive(prev => !prev);
  }, []);

  useEffect(() => {
    if (!nicheAvailable) setNicheActive(false);
  }, [nicheAvailable]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);
  const [selectedCard, setSelectedCard] = useState<Card | null>(null);
  const [showMatrixView, setShowMatrixView] = useState<boolean>(false);
  const [showSynergies, setShowSynergies] = useState<boolean>(false);
  const [showPulse, setShowPulse] = useState<boolean>(false);
  const [showGuide, setShowGuide] = useState<boolean>(false);
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);
  const [showMoreSheet, setShowMoreSheet] = useState<boolean>(false);
  const [requestedLabMode, setRequestedLabMode] = useState<LabMode | undefined>(undefined);
  const [pendingTrophyArchetype, setPendingTrophyArchetype] = useState<{ name: string; isAlternative: boolean } | null>(null);
  const [pendingCardView, setPendingCardView] = useState<{ cardName: string; format: string } | null>(null);
  const [pendingArchetypeView, setPendingArchetypeView] = useState<{ colors: string; format: string } | null>(null);
  const [pendingDeckName, setPendingDeckName] = useState<string | null>(null);

  // Global Ctrl+K / Cmd+K quick search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Reset CMC filter when switching sets
  useEffect(() => {
    setCmcFilters([]);
  }, [activeSet]);

  // Guard against stale or malformed tab names from localStorage/URL
  useEffect(() => {
    if (!VALID_TABS.has(activeTab)) {
      setActiveTab('decks');
    }
  }, [activeTab, setActiveTab]);

  // Close mobile "More" drawer on Escape
  useEffect(() => {
    if (!showMoreSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMoreSheet(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMoreSheet]);

  // --- Error State ---
  const [error, setError] = useState<string | null>(null);

  // --- Lazy Loading States ---
  const [visibleCardsCount, setVisibleCardsCount] = useState<number>(40);
  const cardsObserverRef = React.useRef<IntersectionObserver | null>(null);
  const cardsSentinelRef = useCallback((node: HTMLDivElement | null) => {
    if (cardsObserverRef.current) {
      cardsObserverRef.current.disconnect();
      cardsObserverRef.current = null;
    }
    if (!node) return;
    const rootEl = mainRef.current;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setVisibleCardsCount(prev => prev + 40);
        }
      },
      { root: rootEl || null, threshold: 0.01, rootMargin: '600px 0px' }
    );
    observer.observe(node);
    cardsObserverRef.current = observer;
  }, []);

  // --- Scroll to Top FAB ---
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);
  const mainRef = React.useRef<HTMLElement | null>(null);

  // --- URL State Sync (for shareable links) ---
  useUrlState(
    {
      set: activeSet,
      format: activeFormat,
      tab: activeTab,
      card: selectedCard?.name,
      deck: selectedDeck?.name,
    },
    (urlState) => {
      // Apply URL state on mount (URL takes priority over localStorage)
      if (urlState.set) setActiveSet(urlState.set);
      if (urlState.format) setActiveFormat(urlState.format);
      if (urlState.tab && VALID_TABS.has(urlState.tab)) setActiveTab(urlState.tab);
      if (urlState.card) {
        // Defer card selection until cards are loaded
        setPendingCardView({ cardName: urlState.card, format: urlState.format || activeFormat });
      }
      if (urlState.deck) {
        setPendingDeckName(urlState.deck);
      }
    }
  );

  // --- Draft Practice reçu par lien : défi (#dp=…) ou résultat (#dr=…) ---
  // Lu une seule fois au chargement (le token est déjà capturé par le module,
  // avant que useUrlState ne réécrive l'URL), puis retiré du fragment.
  const [sharedDraft, setSharedDraft] = useState<SharedDraft | null>(() => readSharedDraftFromUrl());
  useEffect(() => {
    if (!sharedDraft) return;
    if (sharedDraft.challenge.set) setActiveSet(sharedDraft.challenge.set);
    setActiveTab('practice');
    clearSharedDraftFromUrl();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync query errors to local error state for auto-dismiss
  useEffect(() => {
    if (queryError) {
      setError('Failed to load data');
    }
  }, [queryError]);

  // Auto-dismiss error after 5 seconds
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  // Handle pending deck deep-link (?deck=...) once decks finish loading
  useEffect(() => {
    if (pendingDeckName && decks.length > 0 && !decksLoading) {
      const deck = decks.find(d => d.name === pendingDeckName);
      if (deck) setSelectedDeck(deck);
      setPendingDeckName(null);
    }
  }, [pendingDeckName, decks, decksLoading]);

  // Handle pending card view from PressReview or Compare (search globalCards first so archetypeFilter never breaks lookup)
  useEffect(() => {
    const pool = globalCards.length > 0 ? globalCards : cards;
    const isBusy = globalCards.length > 0 ? globalCardsLoading : cardsLoading;
    if (pendingCardView && pool.length > 0 && !isBusy && activeFormat === pendingCardView.format) {
      const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
      const searchName = normalize(pendingCardView.cardName);

      let card = pool.find((c: Card) => normalize(c.name) === searchName);
      if (!card) {
        card = pool.find((c: Card) => normalize(c.name).includes(searchName) || searchName.includes(normalize(c.name)));
      }
      if (card) {
        setSelectedCard(card);
      }
      setPendingCardView(null);
    }
  }, [pendingCardView, globalCards, globalCardsLoading, cards, activeFormat, cardsLoading]);

  // Handle pending archetype view from Compare in the exact compared format
  useEffect(() => {
    if (pendingArchetypeView && decks.length > 0 && !decksLoading && activeFormat === pendingArchetypeView.format) {
      const targetColors = extractColors(pendingArchetypeView.colors);
      const targetSplash = /splash/i.test(pendingArchetypeView.colors);
      const deck =
        decks.find((d) => d.colors === pendingArchetypeView.colors) ||
        decks.find(
          (d) =>
            areColorsEqual(extractColors(d.colors), targetColors) &&
            /splash/i.test(d.colors) === targetSplash,
        );
      if (deck) setSelectedDeck(deck);
      setPendingArchetypeView(null);
    }
  }, [pendingArchetypeView, decks, decksLoading, activeFormat]);

  // Handler for viewing a card in a specific format from PressReview or Compare
  const handleViewCardInFormat = (cardName: string, format: string) => {
    // Change format first if needed
    if (format !== activeFormat) {
      setActiveFormat(format);
    }
    // Set pending after a tick to ensure format change is processed
    setTimeout(() => {
      setPendingCardView({ cardName, format });
    }, 0);
  };

  const handleViewArchetypeInFormat = (colors: string, format?: string) => {
    const targetFormat = format || activeFormat;
    if (targetFormat !== activeFormat) {
      setActiveFormat(targetFormat);
      setTimeout(() => {
        setPendingArchetypeView({ colors, format: targetFormat });
      }, 0);
      return;
    }
    const targetColors = extractColors(colors);
    const targetSplash = /splash/i.test(colors);
    const deck =
      decks.find((d) => d.colors === colors) ||
      decks.find(
        (d) =>
          areColorsEqual(extractColors(d.colors), targetColors) &&
          /splash/i.test(d.colors) === targetSplash,
      );
    if (deck) setSelectedDeck(deck);
  };

  const filteredDecks = useMemo((): Deck[] => {
    if (!decks || decks.length === 0) return [];
    let targetList = [] as typeof PAIRS;
    if (deckTypeFilter === 'Two colors' || deckTypeFilter === 'Two colors + splash') targetList = PAIRS;
    else if (deckTypeFilter === 'Three colors') targetList = TRIOS;
    else return decks.filter((d: Deck) => d.type === deckTypeFilter).sort((a: Deck, b: Deck) => b.wr - a.wr);
    return targetList.map((template) => {
      const found = decks.find((d: Deck) => {
        const isTypeMatch = d.type === deckTypeFilter;
        const deckColors = extractColors(d.colors);
        return isTypeMatch && areColorsEqual(deckColors, template.code);
      });
      return found || { id: `placeholder-${template.code}`, name: template.name, colors: deckTypeFilter.includes('splash') ? `${template.code} + Splash` : template.code, wr: 0, games: 0, type: deckTypeFilter, history: [0, 0, 0] };
    }).sort((a: Deck, b: Deck) => b.wr - a.wr);
  }, [decks, deckTypeFilter]);

  const filteredCards = useMemo((): Card[] => {
    let res: Card[] = [...cards];

    if (debouncedSearchTerm) res = res.filter((c: Card) => c.name.toLowerCase().includes(debouncedSearchTerm.toLowerCase()));

    if (flexActive) {
      if (!flexNames) return [];   // cross-archetype data still loading — avoid flashing all cards
      res = res.filter((c: Card) => flexNames.has(c.name));
    }

    if (nicheActive) {
      if (!nicheByName) return [];   // same as FLEX: wait for the data
      res = res.filter((c: Card) => nicheByName[c.name] != null);
    }

    if (rarityFilter.length > 0) {
      res = res.filter((c: Card) => rarityFilter.includes(normalizeRarity(c.rarity)));
    }

    if (colorFilters.length > 0) {
      const wantsMulti = colorFilters.includes('M');
      const wantsColorless = colorFilters.includes('C');
      const monoFilters = colorFilters.filter((f: string) => 'WUBRG'.includes(f));
      res = res.filter((c: Card) => {
        const cColors = extractColors(c.colors);
        if (wantsMulti && cColors.length > 1) return true;
        if (wantsColorless && cColors.length === 0) return true;
        for (const f of monoFilters) {
          if (cColors.includes(f)) return true;
        }
        return false;
      });
    }

    if (cmcFilters.length > 0 && cmcByName) {
      res = res.filter((c: Card) => {
        const cmc = cmcByName[c.name];
        if (cmc == null) return false;
        return cmcFilters.some((f) => (f === 1 ? cmc <= 1 : f === 5 ? cmc >= 5 : cmc === f));
      });
    }

    // Filtre FLEX actif : tri fixe de la meilleure carte flex (score de Borda le
    // plus bas = meilleur combiné régularité + couverture) au moins bonne, quel
    // que soit le tri de colonne.
    if (flexActive && flexScores) {
      res.sort((a: Card, b: Card) => {
        const sa = flexScores[a.name] ?? Infinity;
        const sb = flexScores[b.name] ?? Infinity;
        if (sa !== sb) return sa - sb;
        return (b.gih_wr ?? 0) - (a.gih_wr ?? 0);
      });
      return res;
    }

    // Filtre NICHE actif : tri fixe par écart décroissant entre la paire
    // maison et les autres paires de la couleur.
    if (nicheByName) {
      res.sort((a: Card, b: Card) => (nicheByName[b.name]?.gap ?? 0) - (nicheByName[a.name]?.gap ?? 0));
      return res;
    }

    res.sort((a: Card, b: Card) => {
      // TRI PAR NOM
      if (sortConfig.key === 'name') return sortConfig.dir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);

      // TRI PAR TENDANCE (TREND)
      if (sortConfig.key === 'trend') {
        const getTrend = (c: Card) => {
          if (!c.win_rate_history || c.win_rate_history.length < 2) return 0;
          return c.win_rate_history[c.win_rate_history.length - 1] - c.win_rate_history[0];
        };
        const trendA = getTrend(a);
        const trendB = getTrend(b);
        return sortConfig.dir === 'asc' ? trendA - trendB : trendB - trendA;
      }

      // TRI PAR DEFAUT (GIH ou ALSA)
      const valA = sortConfig.key === 'alsa' ? a.alsa : a.gih_wr;
      const valB = sortConfig.key === 'alsa' ? b.alsa : b.gih_wr;

      if (valA === null && valB === null) return 0;
      if (valA === null) return 1;
      if (valB === null) return -1;

      return sortConfig.dir === 'asc' ? valA - valB : valB - valA;
    });
    return res;
  }, [cards, debouncedSearchTerm, rarityFilter, colorFilters, cmcFilters, cmcByName, sortConfig, flexActive, flexNames, flexScores, nicheActive, nicheByName]);

  // Reset lazy load when filters change
  useEffect(() => {
    setVisibleCardsCount(40);
  }, [debouncedSearchTerm, rarityFilter, colorFilters, cmcFilters, sortConfig, archetypeFilter, activeSet, activeFormat, flexActive, flexNames, nicheActive, nicheByName]);

  const activeMobileCardFilterCount =
    (archetypeFilter !== 'Global' ? 1 : 0) +
    colorFilters.length +
    rarityFilter.length +
    cmcFilters.length;


  // Scroll to top FAB visibility
  useEffect(() => {
    const mainEl = mainRef.current;
    if (!mainEl) return;

    const handleScroll = () => {
      setShowScrollTop(mainEl.scrollTop > window.innerHeight * 2);
    };

    mainEl.addEventListener('scroll', handleScroll);
    return () => mainEl.removeEventListener('scroll', handleScroll);
  }, []);

  const scrollToTop = useCallback(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenGuide = useCallback(() => {
    haptics.light();
    setShowGuide(true);
  }, []);

  // Refresh data function for pull-to-refresh
  const refreshData = async () => {
    if (activeTab === 'cards') {
      await refetchCards();
    } else if (activeTab === 'decks') {
      await refetchDecks();
    }
  };

  // Pull-to-refresh hook
  const { pullDistance, isRefreshing, handlers: pullHandlers } = usePullToRefresh({
    onRefresh: refreshData,
    threshold: 80
  });

  // Query client for prefetching
  const queryClient = useQueryClient();

  // Prefetch data on tab hover (reduces perceived latency)
  const prefetchTabData = useCallback((tab: string) => {
    if (tab === 'press') {
      // Prefetch articles (must use prefetchInfiniteQuery to match useInfiniteQuery)
      queryClient.prefetchInfiniteQuery({
        queryKey: queryKeys.articles('All'),
        queryFn: async () => {
          const dateLimit = new Date();
          dateLimit.setDate(dateLimit.getDate() - 15);
          const { data } = await supabase
            .from('press_articles')
            .select('*')
            .order('published_at', { ascending: false })
            .gte('published_at', dateLimit.toISOString());
          return data || [];
        },
        initialPageParam: null,
        staleTime: 5 * 60 * 1000,
      });
    }
  }, [queryClient]);

  // Tab change with haptic feedback (memoized for Sidebar)
  const handleTabChange = useCallback((tab: string) => {
    haptics.light();
    setShowMoreSheet(false);
    setActiveTab(tab);
    mainRef.current?.scrollTo({ top: 0 });
  }, [setActiveTab]);

  const handleOpenDeckLab = useCallback((mode: LabMode) => {
    setRequestedLabMode(mode);
    handleTabChange('lab');
  }, [handleTabChange]);

  const handleLabModeConsumed = useCallback(() => {
    setRequestedLabMode(undefined);
  }, []);

  const handleOpenArchetypeInTrophies = useCallback((archetypeName: string, format: string, isAlternative: boolean) => {
    if (format && format !== activeFormat) {
      setActiveFormat(format);
    }
    setPendingTrophyArchetype({ name: archetypeName, isAlternative });
    handleTabChange('trophies');
  }, [activeFormat, setActiveFormat, handleTabChange]);

  const handleTrophyArchetypeConsumed = useCallback(() => {
    setPendingTrophyArchetype(null);
  }, []);


  const handleSort = (key: string) => {
    setSortConfig(current => {
      if (current.key === key) {
        return { key, dir: current.dir === 'desc' ? 'asc' : 'desc' };
      }
      return { key, dir: 'desc' };
    });
  };

  // Memoized callbacks for overlays to prevent unnecessary re-renders
  const handleCloseError = useCallback(() => setError(null), []);
  const handleCloseDeck = useCallback(() => setSelectedDeck(null), []);
  const handleCloseMatrix = useCallback(() => setShowMatrixView(false), []);
  const handleCloseSynergies = useCallback(() => setShowSynergies(false), []);
  const handleCloseCard = useCallback(() => setSelectedCard(null), []);
  // Enhanced handleCardSelect to handle both full Card objects and partial objects (from TrophyDecks)
  const handleCardSelect = useCallback((card: any) => {
    if (card.gih_wr !== undefined && card.colors !== undefined) {
      setSelectedCard(card);
    } else {
      // Look up full card data by name - first in filtered cards, then in globalCards
      const fullCard = cards.find(c => c.name === card.name)
        || globalCards.find(c => c.name === card.name);
      if (fullCard) {
        setSelectedCard(fullCard);
      } else {
        // Last resort: normalized match for split cards or differently named cards
        const normalize = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
        const searchName = normalize(card.name);
        const matched = cards.find(c => normalize(c.name) === searchName)
          || globalCards.find(c => normalize(c.name) === searchName);
        if (matched) setSelectedCard(matched);
        else {
          // Create a minimal valid Card object to prevent crashes
          const safeCard: Card = {
            id: `temp-${card.name}`,
            name: card.name,
            rarity: card.rarity || 'common',
            colors: card.colors || '',
            gih_wr: null,
            alsa: null,
            img_count: 0,
          };
          setSelectedCard(safeCard);
        }
      }
    }
  }, [cards, globalCards]);

  return (
    <div className="flex flex-col md:flex-row h-screen bg-slate-950 text-slate-100 font-sans w-full overflow-hidden relative selection:bg-indigo-500/30">

      <AnimatePresence>
        {error && <ErrorBanner key="error-banner" message={error} onDismiss={handleCloseError} />}
        {selectedDeck && <ArchetypeDashboard key="deck-overlay" deck={selectedDeck} activeFormat={activeFormat} activeSet={activeSet} globalMeanWR={globalMeanWR} totalGames={totalGames} onClose={handleCloseDeck} onCardClick={handleCardSelect} />}
        {showMatrixView && <MatrixViewOverlay key="matrix-overlay" cards={cards} decks={decks} activeSet={activeSet} activeFormat={activeFormat} archetypeFilter={archetypeFilter} globalMeanWR={globalMeanWR} onClose={handleCloseMatrix} onCardSelect={handleCardSelect} />}
        {showSynergies && <CardSynergiesOverlay key="synergies-overlay" cards={globalCards.length ? globalCards : cards} activeSet={activeSet} activeFormat={activeFormat} onClose={handleCloseSynergies} onCardSelect={handleCardSelect} />}
        {selectedCard && <CardDetailOverlay key="card-overlay" card={selectedCard} activeFormat={activeFormat} activeSet={activeSet} decks={decks} cards={activeTab === 'cards' ? cards : (globalCards.length ? globalCards : cards)} globalMeanWR={globalMeanWR} onClose={handleCloseCard} onCardSelect={handleCardSelect} />}
        {showGuide && (
          <GuideOverlay
            key="guide-overlay"
            onClose={() => setShowGuide(false)}
            onNavigate={handleTabChange}
          />
        )}
        {showCommandPalette && (
          <CommandPalette
            key="command-palette"
            cards={globalCards.length ? globalCards : cards}
            decks={decks}
            globalMeanWR={globalMeanWRForBlueprint}
            activeSet={activeSet}
            onSelectCard={(card) => {
              setSelectedDeck(null);
              setShowPulse(false);
              setShowMatrixView(false);
              setShowSynergies(false);
              handleCardSelect(card);
            }}
            onSelectDeck={(deck) => {
              setSelectedCard(null);
              setShowPulse(false);
              setShowMatrixView(false);
              setShowSynergies(false);
              setSelectedDeck(deck);
            }}
            onNavigateTab={(tab) => {
              setSelectedCard(null);
              setSelectedDeck(null);
              setShowPulse(false);
              setShowMatrixView(false);
              setShowSynergies(false);
              handleTabChange(tab);
            }}
            onOpenGuide={() => {
              setSelectedCard(null);
              setSelectedDeck(null);
              setShowPulse(false);
              handleOpenGuide();
            }}
            onClose={() => setShowCommandPalette(false)}
          />
        )}
        {showPulse && (
          <SwipeableOverlay key="pulse-overlay" onClose={() => setShowPulse(false)} zIndex={900}>
            <MetagamePulsePopup
              activeSet={activeSet}
              activeFormat={activeFormat}
              onArchetypeClick={(colors) => {
                const deck = decks.find(d => d.colors === colors);
                if (deck) setSelectedDeck(deck);
              }}
              onCardClick={(cardName) => {
                handleCardSelect({ name: cardName });
              }}
            />
          </SwipeableOverlay>
        )}
      </AnimatePresence>

      <Sidebar activeTab={activeTab} onTabChange={handleTabChange} onPrefetch={prefetchTabData} onOpenGuide={handleOpenGuide} />

      <div className="flex-1 flex flex-col h-full min-w-0 bg-slate-950 md:bg-[#0B0F19]">
        <header className="px-4 py-3 bg-slate-900 md:bg-slate-950/80 md:backdrop-blur-md sticky top-0 z-30 border-b border-slate-800 flex justify-between items-center gap-2 shadow-md">
          <h1 className="md:hidden text-xl font-black tracking-tighter bg-gradient-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent italic shrink-0">LIMITLESS</h1>

          <div className="flex items-center gap-2 ml-auto md:ml-0 md:w-full">
            <div className="relative">
              <select value={activeSet} onChange={(e) => setActiveSet(e.target.value)} className="appearance-none bg-indigo-600 hover:bg-indigo-500 transition-colors text-white border border-indigo-500 py-1.5 pl-3 pr-8 rounded-lg text-xs font-bold focus:outline-none uppercase cursor-pointer">
                {availableSets.map(s => <option key={s.code} value={s.code}>{s.code}</option>)}
                {availableSets.length === 0 && <option value={activeSet}>{activeSet || '…'}</option>}
              </select>
              <ChevronRight size={12} className="absolute right-2 top-2.5 text-white rotate-90 pointer-events-none" />
            </div>

            {activeTab !== 'compare' && activeTab !== 'press' && activeTab !== 'lab' && activeTab !== 'practice' && (
              <div className="relative">
                <select value={activeFormat} onChange={(e) => setActiveFormat(e.target.value)} className="appearance-none bg-slate-800 hover:bg-slate-700 transition-colors text-slate-300 border border-slate-700 py-1.5 pl-3 pr-8 rounded-lg text-xs font-bold focus:outline-none cursor-pointer">
                  {FORMAT_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
                <ChevronRight size={12} className="absolute right-2 top-2.5 text-slate-500 rotate-90 pointer-events-none" />
              </div>
            )}

            {/* Global Quick Search trigger (Desktop Ctrl+K / Cmd+K — keeps mobile header spacious) */}
            <button
              type="button"
              onClick={() => { haptics.light(); setShowCommandPalette(true); }}
              aria-label="Quick search"
              className="hidden md:inline-flex md:ml-auto items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 hover:border-indigo-400/50 hover:bg-slate-800 text-slate-400 hover:text-slate-200 text-xs transition-colors"
            >
              <Search size={14} className="text-indigo-400 shrink-0" />
              <span className="font-medium">Search cards, archetypes…</span>
              <kbd className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-400">
                {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'}
              </kbd>
            </button>
          </div>
        </header>

        <main
          ref={mainRef}
          {...(activeTab === 'decks' || activeTab === 'cards' ? pullHandlers : {})}
          className={
            activeTab === 'practice'
              ? 'flex-1 overflow-hidden p-0 pb-[calc(4.25rem+env(safe-area-inset-bottom))] md:p-4 relative flex flex-col'
              : 'flex-1 overflow-y-auto pb-24 md:pb-8 md:px-6 md:pt-6 scroll-smooth relative'
          }
        >
          {/* Pull-to-refresh indicator */}
          <AnimatePresence>
            {(pullDistance > 0 || isRefreshing) && (
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="absolute top-0 left-0 right-0 flex justify-center py-3 z-10 pointer-events-none"
              >
                <motion.div
                  animate={{ rotate: isRefreshing ? 360 : 0 }}
                  transition={{ repeat: isRefreshing ? Infinity : 0, duration: 1, ease: "linear" }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center ${pullDistance >= 80 || isRefreshing ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400'} shadow-lg`}
                >
                  <RefreshCw size={16} strokeWidth={2.5} />
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Tab content with transitions */}
          <AnimatePresence mode="wait">
            {/* 1. DECKS / ARCHETYPES TAB */}
            {activeTab === 'decks' && (
              <motion.div
                key="decks-tab"
                className="fade-in-soft p-4 md:p-0 space-y-4 md:space-y-6">
                {(decksLoading || globalCardsLoading) ? (
                  <DecksTabSkeleton />
                ) : (
                  <>
                {/* Top action bar — compact Metagame Pulse button (charts already display total games & baseline WR) */}
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => { haptics.light(); setShowPulse(true); }}
                    className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500/15 via-purple-500/10 to-indigo-500/15 border border-indigo-500/35 text-indigo-300 font-bold text-sm hover:border-indigo-400/60 hover:from-indigo-500/25 hover:via-purple-500/15 hover:to-indigo-500/25 transition-all shadow-[0_0_20px_rgba(99,102,241,0.1)] group"
                  >
                    <Activity size={16} className="text-indigo-400 group-hover:animate-pulse" />
                    <span>Metagame Pulse</span>
                    <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/25 text-[10px] font-black text-indigo-200 uppercase tracking-wider">Live</span>
                  </button>
                </div>

                {/* Mobile segmented chart toggle (labels match exact chart titles) */}
                <div className="lg:hidden flex justify-center">
                  <div role="tablist" aria-label="Metagame charts" className="inline-flex rounded-xl border border-slate-800 bg-slate-900/80 p-1 w-full max-w-xs">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={chartMode === 'meta'}
                      onClick={() => { haptics.selection(); setChartMode('meta'); }}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-bold transition-colors ${
                        chartMode === 'meta' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Colors Breakdown
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={chartMode === 'pairs'}
                      onClick={() => { haptics.selection(); setChartMode('pairs'); }}
                      className={`flex-1 rounded-lg py-1.5 text-[11px] font-bold transition-colors ${
                        chartMode === 'pairs' ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Meta Share
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className={`${chartMode === 'meta' ? 'block' : 'hidden'} lg:block h-64`}>
                    <MetagamePieChart decks={decks} totalGames={totalGames} globalMeanWR={globalMeanWRForBlueprint} />
                  </div>
                  <div className={`${chartMode === 'pairs' ? 'block' : 'hidden'} lg:block h-64`}>
                    <PairBreakdownChart decks={decks} />
                  </div>
                </div>

                {/* Section Header: Archetype Breakdown + contextual deckType selector */}
                <div className="relative pt-3">
                  <div className="pointer-events-none absolute left-0 top-0 h-14 w-56 bg-gradient-to-r from-indigo-500/8 via-cyan-400/4 to-transparent blur-xl" />
                  <div className="absolute left-0 right-0 top-0 h-px bg-gradient-to-r from-transparent via-indigo-400/30 to-transparent" />

                  <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="flex items-center gap-2 rounded-full border border-slate-800/80 bg-slate-900/60 px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_14px_32px_-30px_rgba(99,102,241,0.42)] backdrop-blur-sm shrink-0">
                        <div className="w-1 h-6 rounded-full bg-gradient-to-b from-indigo-500 to-purple-500" />
                        <h2 className="text-lg md:text-xl font-black text-white tracking-tight drop-shadow-[0_1px_6px_rgba(99,102,241,0.14)]">Archetypes Breakdown</h2>
                      </div>
                      <div className="hidden sm:block flex-1 h-px bg-gradient-to-r from-indigo-400/20 via-slate-700/50 to-transparent" />
                    </div>
                    <div className="relative w-full sm:w-56 shrink-0">
                      <select
                        aria-label="Archetype color grouping"
                        value={deckTypeFilter}
                        onChange={(e) => setDeckTypeFilter(e.target.value)}
                        className="appearance-none bg-slate-900 border border-slate-700 text-slate-200 py-2 pl-3.5 pr-9 rounded-xl text-xs font-bold focus:border-indigo-500 focus:outline-none shadow-sm w-full cursor-pointer hover:border-slate-500 transition-colors"
                      >
                        <option>Two colors</option>
                        <option>Two colors + splash</option>
                        <option>Three colors</option>
                        <option>More than 3 colors</option>
                      </select>
                      <ChevronRight size={13} className="absolute right-3 top-2.5 text-slate-400 rotate-90 pointer-events-none" />
                    </div>
                  </div>
                </div>

                    <div className="space-y-2 md:space-y-0 md:grid md:grid-cols-2 xl:grid-cols-3 gap-4">
                      {filteredDecks.map((deck, idx) => {
                        const accent = getArchetypeSurface(deck.colors);
                        const metaShare = totalGames > 0 ? (deck.games / totalGames * 100).toFixed(1) : '0.0';
                        const desktopLabel = normalizeArchetypeName(deck.name);
                        const mobileLabel = getMobileArchetypeLabel(deck.name);

                        return (
                        <motion.button
                          whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}
                          key={deck.id || idx} onClick={() => setSelectedDeck(deck)}
                          className="group relative isolate w-full overflow-hidden rounded-xl border bg-slate-900/95 p-3 md:p-4 transition-all hover:bg-slate-800/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_20px_40px_-32px_rgba(15,23,42,0.95)] md:shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_24px_48px_-34px_rgba(15,23,42,1)]"
                          style={{ borderColor: accent.border, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.04), ${accent.cardShadow}` }}
                        >
                          <div className="absolute inset-0 opacity-95 transition-opacity duration-300 group-hover:opacity-100" style={{ backgroundImage: accent.panel }} />
                          <div className="absolute inset-0 opacity-0 blur-xl transition-opacity duration-300 group-hover:opacity-70" style={{ backgroundImage: accent.glow }} />
                          <div className="absolute inset-x-6 top-0 h-px opacity-70" style={{ backgroundImage: 'linear-gradient(90deg, rgba(255,255,255,0.18), rgba(255,255,255,0))' }} />
                          <div className="absolute bottom-3 left-0 top-3 w-[3px] rounded-r-full opacity-80 transition-opacity duration-300 group-hover:opacity-100" style={{ backgroundImage: accent.rail }} />

                          <div className="relative z-10 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 md:flex md:items-center md:justify-between">
                            <div className="flex min-w-0 items-center gap-2.5 md:gap-3">
                              <div className="scale-90 md:scale-100 origin-left shrink-0">
                                <ManaIcons colors={deck.colors.split(' +')[0]} size="lg" isSplash={deck.colors.includes('Splash')} />
                              </div>
                              <div className="min-w-0 text-left">
                                <h3 className="hidden md:block font-bold text-sm text-slate-200 transition-colors group-hover:text-white">
                                  {desktopLabel}
                                </h3>
                                <h3 className="block md:hidden font-bold text-[15px] leading-[1.15] text-slate-100 transition-colors group-hover:text-white break-words">
                                  {mobileLabel}
                                </h3>
                              </div>
                            </div>

                            <div className="flex min-w-[4.75rem] flex-col items-end justify-center gap-1 md:min-w-[5.5rem] md:gap-0">
                              <div className="flex items-center gap-1.5 md:gap-2">
                                <div
                                  className="rounded-md md:rounded-lg border border-white/5 px-1 py-0.5 md:px-1.5 md:py-1 backdrop-blur-sm transition-colors group-hover:border-white/10"
                                  style={{ backgroundColor: accent.sparkBg, borderColor: accent.pillBorder }}
                                >
                                  {idx === 0 ? (
                                    <CoachMarkWrapper
                                      id="sparkline-longpress"
                                      message={getMessage('sparkline-longpress')}
                                      isUnseen={isUnseen('sparkline-longpress')}
                                      onMarkSeen={() => markAsSeen('sparkline-longpress')}
                                      position="left"
                                      delay={1500}
                                    >
                                      <Sparkline data={deck.history} />
                                    </CoachMarkWrapper>
                                  ) : (
                                    <Sparkline data={deck.history} />
                                  )}
                                </div>
                                <div
                                  className="rounded-lg md:rounded-xl border px-2 py-1 md:px-2.5 md:py-1.5 bg-slate-950/70 backdrop-blur-sm"
                                  style={{ borderColor: accent.pillBorder, boxShadow: `inset 0 1px 0 rgba(255,255,255,0.04), ${accent.statShadow}` }}
                                >
                                  <span className={`block w-[4rem] text-right text-xl md:w-[4.5rem] md:text-2xl font-black leading-none tracking-tight tabular-nums ${getDeltaStyle(deck.wr, globalMeanWRForBlueprint)}`}>
                                    {deck.wr > 0 ? deck.wr.toFixed(1) + '%' : '-'}
                                  </span>
                                </div>
                              </div>
                              <span
                                className="mt-1 inline-flex items-center self-end rounded-full px-2 py-0.5 text-[9px] md:mt-1.5 md:text-[10px] font-semibold text-slate-300 tabular-nums"
                                style={{ backgroundColor: accent.pillBg, border: `1px solid ${accent.pillBorder}` }}
                              >
                                {metaShare}% Meta
                              </span>
                            </div>
                          </div>
                        </motion.button>
                      )})}
                </div>

                {/* Format Blueprint - utilise les données globales, pas le filtre d'archétype de l'onglet Cards */}
                <FormatBlueprint cards={globalCards} decks={decks} globalMeanWR={globalMeanWRForBlueprint} activeSet={activeSet} activeFormat={activeFormat} onCardSelect={(card) => setSelectedCard(card)} />
                  </>
                )}
              </motion.div>
            )}

            {/* 2. CARD RATINGS TAB */}
            {activeTab === 'cards' && (
              <motion.div
                key="cards-tab"
                className="fade-in-soft flex flex-col min-h-full">
                <div className="bg-slate-950 md:bg-slate-950/90 md:backdrop-blur sticky top-0 md:top-[-1px] z-20 border-b border-slate-800 p-2.5 md:p-4 space-y-2.5 md:space-y-3 shadow-lg">
                  {/* Row 1: Search + Mobile Filters toggle (+ Desktop Synergies/Graphs & Archetype) */}
                  <div className="flex items-center gap-2">
                    <div className="hidden md:block relative w-52 shrink-0">
                      <select
                        aria-label="Filter by archetype"
                        value={archetypeFilter}
                        onChange={(e) => setArchetypeFilter(e.target.value)}
                        className="w-full appearance-none bg-slate-900 border border-slate-700 text-slate-300 py-2 pl-3 pr-8 rounded-lg text-xs font-bold cursor-pointer hover:border-slate-500 focus:outline-none focus:border-indigo-500"
                      >
                        <option value="Global">Global Stats</option>
                        <option disabled className="bg-slate-950 text-slate-500 font-black">--- Two Colors ---</option>
                        {PAIRS.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                        <option disabled className="bg-slate-950 text-slate-500 font-black">--- Three Colors ---</option>
                        {TRIOS.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
                      </select>
                      <ChevronRight size={12} className="absolute right-3 top-3 text-slate-500 rotate-90 pointer-events-none" />
                    </div>
                    <SearchAutocomplete
                      value={searchTerm}
                      onChange={setSearchTerm}
                      cards={cards}
                      onSelectCard={(card) => setSelectedCard(card)}
                      placeholder="Search card..."
                    />
                    <button
                      type="button"
                      aria-expanded={showMobileCardFilters}
                      onClick={() => { haptics.light(); setShowMobileCardFilters((v) => !v); }}
                      className={`md:hidden relative inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold shrink-0 transition-colors ${
                        showMobileCardFilters || activeMobileCardFilterCount > 0
                          ? 'bg-indigo-600/20 border-indigo-400/50 text-indigo-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      <SlidersHorizontal size={14} />
                      <span>Filters</span>
                      {activeMobileCardFilterCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-indigo-500 text-white text-[10px] font-black leading-4">
                          {activeMobileCardFilterCount}
                        </span>
                      )}
                    </button>
                    <div className="hidden md:flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => { haptics.light(); setShowSynergies(true); }}
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-[10px] font-bold bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white border border-white/10 shadow-lg shadow-teal-500/20 hover:shadow-teal-500/40 transition-all"
                      >
                        <Link2 size={12} />
                        SYNERGIES
                      </button>
                      <button
                        type="button"
                        onClick={() => { haptics.light(); setShowMatrixView(true); }}
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-[10px] font-bold bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 text-white border border-white/10 shadow-lg shadow-purple-500/20 hover:shadow-purple-500/40 transition-all"
                      >
                        <Network size={12} />
                        GRAPHS
                      </button>
                    </div>
                  </div>

                  {/* Mobile Collapsible Filters Panel */}
                  {showMobileCardFilters && (
                    <div className="md:hidden rounded-xl border border-slate-800 bg-slate-900/90 p-3 space-y-3">
                      <div className="relative">
                        <select
                          aria-label="Filter by archetype"
                          value={archetypeFilter}
                          onChange={(e) => setArchetypeFilter(e.target.value)}
                          className="w-full appearance-none bg-slate-950 border border-slate-700 text-slate-200 py-2 pl-3 pr-8 rounded-lg text-xs font-bold focus:outline-none focus:border-indigo-500"
                        >
                          <option value="Global">Global Stats</option>
                          <option disabled className="bg-slate-950 text-slate-500 font-black">--- Two Colors ---</option>
                          {PAIRS.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                          <option disabled className="bg-slate-950 text-slate-500 font-black">--- Three Colors ---</option>
                          {TRIOS.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}
                        </select>
                        <ChevronRight size={12} className="absolute right-3 top-3 text-slate-500 rotate-90 pointer-events-none" />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-full border border-slate-800">
                          {['W', 'U', 'B', 'R', 'G'].map(c => (
                            <button type="button" key={c} onClick={() => setColorFilters(prev => prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c])}
                              className={`w-6 h-6 rounded-full flex items-center justify-center border transition-all relative ${colorFilters.includes(c) ? 'scale-110 shadow-md z-10' : 'opacity-60 grayscale'}`}
                              style={{ borderColor: colorFilters.includes(c) ? 'white' : 'transparent' }}>
                              <img src={`https://svgs.scryfall.io/card-symbols/${c}.svg`} alt={c} className="w-full h-full" />
                            </button>
                          ))}
                          <div className="w-[1px] h-4 bg-slate-700 mx-0.5"></div>
                          <button type="button" onClick={() => setColorFilters(prev => prev.includes('M') ? prev.filter(x => x !== 'M') : [...prev, 'M'])}
                            className={`w-6 h-6 rounded-full bg-gradient-to-br from-yellow-400 via-red-500 to-blue-600 border flex items-center justify-center text-[8px] font-black text-white transition-all ${colorFilters.includes('M') ? 'border-white scale-110' : 'border-transparent opacity-60 grayscale'}`}>M</button>
                          <button type="button" onClick={() => setColorFilters(prev => prev.includes('C') ? prev.filter(x => x !== 'C') : [...prev, 'C'])}
                            className={`w-6 h-6 rounded-full bg-slate-400 border flex items-center justify-center text-[8px] font-black text-slate-900 transition-all ${colorFilters.includes('C') ? 'border-white scale-110' : 'border-transparent opacity-60'}`}>C</button>
                        </div>

                        <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
                          {['M', 'R', 'U', 'C'].map((r) => {
                            const isActive = rarityFilter.includes(r);
                            return (
                              <button type="button" key={r} onClick={() => setRarityFilter(prev => prev.includes(r) ? prev.filter(item => item !== r) : [...prev, r])}
                                className={`w-6 h-6 rounded flex items-center justify-center text-[10px] font-black transition-all border ${isActive ? `${RARITY_STYLES[r]} border-white/40 scale-105` : 'bg-slate-800 border-transparent text-slate-500 opacity-50'}`}>
                                {r}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {cmcByName && Object.keys(cmcByName).length > 0 ? (
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 mr-1">CMC</span>
                            {[1, 2, 3, 4, 5].map((mv) => {
                              const on = cmcFilters.includes(mv);
                              return (
                                <button
                                  type="button"
                                  key={mv}
                                  aria-pressed={on}
                                  onClick={() => setCmcFilters((prev) => prev.includes(mv) ? prev.filter((x) => x !== mv) : [...prev, mv])}
                                  className={`h-6 min-w-[26px] px-1.5 rounded-md text-[10px] font-black border transition-colors ${
                                    on ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-950 border-slate-800 text-slate-400'
                                  }`}
                                >
                                  {mv === 1 ? '≤1' : mv === 5 ? '5+' : mv}
                                </button>
                              );
                            })}
                          </div>
                        ) : <span />}
                        {activeMobileCardFilterCount > 0 && (
                          <button
                            type="button"
                            onClick={() => { setArchetypeFilter('Global'); setColorFilters([]); setRarityFilter([]); setCmcFilters([]); }}
                            className="text-[11px] font-bold text-indigo-300 hover:text-white ml-auto"
                          >
                            Reset all
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Row 2: Desktop Colors + Rarities + CMC + Sort/Modes (Mobile shows only Sort/Modes!) */}
                  <div className="flex flex-col md:flex-row md:items-center gap-2">
                    {/* Colors, Rarities & CMC — Desktop inline */}
                    <div className="hidden md:flex items-center gap-2 flex-wrap">
                      {/* Colors */}
                      <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-full border border-slate-800">
                        {['W', 'U', 'B', 'R', 'G'].map(c => (
                          <button type="button" key={c} onClick={() => setColorFilters(prev => prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c])}
                            className={`w-6 h-6 rounded-full flex items-center justify-center border transition-all relative ${colorFilters.includes(c) ? 'scale-110 shadow-md z-10' : 'opacity-60 hover:opacity-100 grayscale'}`}
                            style={{ borderColor: colorFilters.includes(c) ? 'white' : 'transparent' }}>
                            <img src={`https://svgs.scryfall.io/card-symbols/${c}.svg`} alt={c} className="w-full h-full" />
                          </button>
                        ))}
                        <div className="w-[1px] h-4 bg-slate-700 mx-1"></div>
                        <button type="button" onClick={() => setColorFilters(prev => prev.includes('M') ? prev.filter(x => x !== 'M') : [...prev, 'M'])}
                          className={`w-6 h-6 rounded-full bg-gradient-to-br from-yellow-400 via-red-500 to-blue-600 border flex items-center justify-center text-[8px] font-black text-white shadow-sm transition-all ${colorFilters.includes('M') ? 'border-white scale-110' : 'border-transparent opacity-60 grayscale'}`}>M</button>
                        <button type="button" onClick={() => setColorFilters(prev => prev.includes('C') ? prev.filter(x => x !== 'C') : [...prev, 'C'])}
                          className={`w-6 h-6 rounded-full bg-slate-400 border flex items-center justify-center text-[8px] font-black text-slate-900 shadow-sm transition-all ${colorFilters.includes('C') ? 'border-white scale-110' : 'border-transparent opacity-60'}`}>C</button>
                      </div>

                      {/* Rarities */}
                      <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800">
                        {['M', 'R', 'U', 'C'].map((r) => {
                          const isActive = rarityFilter.includes(r);
                          return (
                            <button type="button" key={r} onClick={() => setRarityFilter(prev => prev.includes(r) ? prev.filter(item => item !== r) : [...prev, r])}
                              className={`w-7 h-7 rounded flex items-center justify-center text-[10px] font-black transition-all border ${isActive ? `${RARITY_STYLES[r]} border-white/40 scale-105 shadow-lg` : 'bg-slate-800 border-transparent text-slate-500 opacity-40 hover:opacity-60'}`}>
                              {r}
                            </button>
                          );
                        })}
                        {rarityFilter.length > 0 && <button type="button" onClick={() => setRarityFilter([])} aria-label="Clear rarities" className="p-1 text-slate-500 hover:text-white transition-colors"><X size={12} /></button>}
                      </div>

                      {/* CMC Filter */}
                      {cmcByName && Object.keys(cmcByName).length > 0 && (
                        <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800" role="group" aria-label="Filter by mana value">
                          <span className="px-1 text-[9px] font-black uppercase tracking-wider text-slate-500">CMC</span>
                          {[1, 2, 3, 4, 5].map((mv) => {
                            const on = cmcFilters.includes(mv);
                            return (
                              <button
                                type="button"
                                key={mv}
                                aria-pressed={on}
                                onClick={() => setCmcFilters((prev) => prev.includes(mv) ? prev.filter((x) => x !== mv) : [...prev, mv])}
                                className={`h-7 min-w-[26px] px-1.5 rounded text-[10px] font-black transition-all border ${
                                  on
                                    ? 'bg-indigo-600 border-indigo-400 text-white shadow'
                                    : 'bg-slate-800/70 border-transparent text-slate-400 hover:text-white'
                                }`}
                              >
                                {mv === 1 ? '≤1' : mv === 5 ? '5+' : mv}
                              </button>
                            );
                          })}
                          {cmcFilters.length > 0 && (
                            <button type="button" onClick={() => setCmcFilters([])} aria-label="Clear mana value filter" className="p-1 text-slate-500 hover:text-white transition-colors">
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="hidden md:block w-[1px] h-6 bg-slate-800 mx-1"></div>

                    {/* STATS FILTERS */}
                    <div className="flex gap-1 md:gap-1.5 w-full md:w-auto md:flex-1 min-w-0">
                      <button onClick={() => handleSort('gih_wr')} className={`flex-1 min-w-0 flex items-center justify-center gap-1 px-1 md:px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${sortConfig.key === 'gih_wr' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'}`}>
                        GIH
                        {sortConfig.key === 'gih_wr' ? (
                          <ArrowUp size={10} className={`transition-transform duration-200 ${sortConfig.dir === 'desc' ? 'rotate-180' : ''}`} />
                        ) : (
                          <ArrowUpDown size={10} />
                        )}
                      </button>

                      <button onClick={() => handleSort('alsa')} className={`flex-1 min-w-0 flex items-center justify-center gap-1 px-1 md:px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${sortConfig.key === 'alsa' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'}`}>
                        ALSA
                        {sortConfig.key === 'alsa' ? (
                          <ArrowUp size={10} className={`transition-transform duration-200 ${sortConfig.dir === 'desc' ? 'rotate-180' : ''}`} />
                        ) : (
                          <ArrowUpDown size={10} />
                        )}
                      </button>

                      <button onClick={() => handleSort('trend')} className={`flex-1 min-w-0 flex items-center justify-center gap-1 px-1 md:px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${sortConfig.key === 'trend' ? 'bg-indigo-600 border-indigo-500 text-white' : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'}`}>
                        TREND
                        {sortConfig.key === 'trend' ? (
                          sortConfig.dir === 'asc' ? <TrendingDown size={10} /> : <TrendingUp size={10} />
                        ) : (
                          <TrendingUp size={10} />
                        )}
                      </button>

                      {/* FLEX — format flex cards (consistent across archetypes) */}
                      <button
                        onClick={toggleFlex}
                        title="Format flex cards — commons & uncommons with above-average win rate and the most consistent performance across archetypes"
                        className={`flex-1 min-w-0 flex items-center justify-center gap-1 px-1 md:px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${flexActive ? 'bg-amber-500 border-amber-400 text-slate-950 shadow-lg shadow-amber-500/20' : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-amber-500/60 hover:text-amber-300'}`}
                      >
                        {flexActive && flexLoading ? (
                          <RefreshCw size={10} className="animate-spin" />
                        ) : (
                          <Anchor size={10} className={flexActive ? '' : 'text-amber-400/80'} />
                        )}
                        FLEX
                      </button>

                      {/* NICHE — mono-colour cards that shine in one pair only (opposite of FLEX) */}
                      <button
                        onClick={toggleNiche}
                        disabled={!nicheAvailable}
                        title={nicheAvailable
                          ? 'Niche cards — commons & uncommons that over-perform alongside one specific colour and are ordinary without it (hidden gold cards)'
                          : 'Niche cards — draft formats only (Sealed samples per archetype are too small)'}
                        className={`flex-1 min-w-0 flex items-center justify-center gap-1 px-1 md:px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-colors ${nicheActive ? 'bg-teal-500 border-teal-400 text-slate-950 shadow-lg shadow-teal-500/20' : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-teal-500/60 hover:text-teal-300'} disabled:opacity-40 disabled:pointer-events-none`}
                      >
                        {nicheActive && nicheLoading ? (
                          <RefreshCw size={10} className="animate-spin" />
                        ) : (
                          <Crosshair size={10} className={nicheActive ? '' : 'text-teal-400/80'} />
                        )}
                        NICHE
                      </button>
                    </div>
                  </div>
                </div>

                {/* Mobile Synergies & Graphs action strip (scrolls with cards so sticky bar stays ultra-compact) */}
                <div className="md:hidden flex items-center gap-2 px-2.5 pt-2.5">
                  <button
                    type="button"
                    onClick={() => { haptics.light(); setShowSynergies(true); }}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[10px] font-bold bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white border border-white/10 shadow-sm"
                  >
                    <Link2 size={12} /> CARD SYNERGIES
                  </button>
                  <button
                    type="button"
                    onClick={() => { haptics.light(); setShowMatrixView(true); }}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[10px] font-bold bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 text-white border border-white/10 shadow-sm"
                  >
                    <Network size={12} /> CARD GRAPHS
                  </button>
                </div>

                {/* Niche cards info bar */}
                {nicheActive && (
                  <div className="px-2 md:px-0 pt-3">
                    <div className="flex items-center gap-2 rounded-xl border border-teal-500/30 bg-teal-500/[0.07] px-3 py-2 text-[11px] text-teal-200/90">
                      <Crosshair size={13} className="text-teal-400 flex-shrink-0" />
                      {nicheLoading || !nicheByName ? (
                        <span>Finding the format&rsquo;s niche cards&hellip;</span>
                      ) : filteredCards.length === 0 ? (
                        <span>No niche cards match the current filters.</span>
                      ) : (
                        <span>
                          <strong className="font-bold text-teal-300">Niche cards</strong> &mdash; commons &amp; uncommons that over-perform alongside one specific colour (2- and 3-colour decks); colourless cards are compared pair by pair.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Flex cards info bar */}
                {flexActive && (
                  <div className="px-2 md:px-0 pt-3">
                    <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
                      <Anchor size={13} className="text-amber-400 flex-shrink-0" />
                      {flexLoading || !flexNames ? (
                        <span>Finding the format&rsquo;s flex cards&hellip;</span>
                      ) : filteredCards.length === 0 ? (
                        <span>No flex cards match the current filters.</span>
                      ) : (
                        <span>
                          <strong className="font-bold text-amber-300">Format flex cards</strong> &mdash; commons &amp; uncommons with above-average win rate that perform the most consistently across archetypes.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Squelette à la place de la grille, SOUS les filtres : placé au-dessus de
                    l'onglet, il poussait la barre de filtres vers le bas puis la faisait
                    remonter d'un coup à l'arrivée des cartes. */}
                {loading && (
                  <div className="p-2 md:p-0 pt-2">
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex items-center justify-center gap-2 py-3 mb-2"
                    >
                      <motion.div
                        animate={{ rotate: 360 }}
                        transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                        className="w-4 h-4 border-2 border-indigo-500 border-t-transparent rounded-full"
                      />
                      <span className="text-xs text-slate-400">Loading {activeFormat} cards...</span>
                    </motion.div>
                    <div className="space-y-1 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 md:gap-4">
                      {[...Array(12)].map((_, i) => (
                        <div key={i}>
                          <CardSkeleton />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-2 md:p-0 pt-2 space-y-1 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 md:gap-4 md:mt-4">
                  {!loading && filteredCards.slice(0, visibleCardsCount).map((card, idx) => (
                    <motion.button
                      // Pas de fondu par carte : l'onglet a déjà le sien, et 40 fondus
                      // WAAPI simultanés retombaient à opacity 0 une frame en fin
                      // d'animation (tressautement au chargement).
                      layoutId={`card-${card.id}`}
                      whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }}
                      key={card.id} onClick={() => setSelectedCard(card)}
                      className="w-full flex md:flex-row items-center gap-3 bg-slate-900/40 p-2 md:p-3 rounded-lg border border-slate-800/50 hover:bg-slate-800 hover:border-slate-600 transition-all group md:shadow-md relative"
                    >
                      {/* TrendIndicator - top right corner */}
                      <div className="absolute top-1.5 right-1.5 md:top-2 md:right-2">
                        <TrendIndicator history={card.win_rate_history} />
                      </div>

                      <CardImage layoutId={`img-${card.id}`} src={getCardImage(card.name)} className="w-11 h-16 md:w-16 md:h-24 rounded-[4px] md:rounded-md object-cover bg-slate-950 border border-slate-800 shadow-sm" />
                      <div className="flex-1 min-w-0 text-left flex flex-col justify-center h-full">
                        <div className="flex justify-between items-start mb-1">
                          <motion.span layoutId={`title-${card.id}`} className="text-sm font-bold truncate text-slate-200 group-hover:text-white md:text-base pr-8">{card.name}</motion.span>
                        </div>
                        <div className="flex justify-between items-end mt-auto">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span className={`text-[9px] px-1.5 rounded border font-black ${RARITY_STYLES[normalizeRarity(card.rarity)]}`}>{normalizeRarity(card.rarity)}</span>
                              <ManaIcons colors={card.colors} size="sm" />
                              {nicheByName?.[card.name] && <NicheBadge info={nicheByName[card.name]} />}
                            </div>
                            <span className="text-[10px] text-slate-500 font-mono hidden md:block">ALSA {card.alsa ? card.alsa.toFixed(2) : '-'}</span>
                          </div>
                          <div className="flex flex-col items-end">
                            <span className={`text-sm md:text-xl font-black tabular-nums leading-none ${getDeltaStyle(card.gih_wr, globalMeanWR)}`}>{card.gih_wr != null ? card.gih_wr.toFixed(1) : '--'}%</span>
                            {card.gih_wr != null && (() => {
                              const rawDelta = Math.round((card.gih_wr - globalMeanWR) * 10) / 10;
                              const delta = Object.is(rawDelta, -0) ? 0 : rawDelta;
                              return (
                                <span className={`hidden md:inline text-[10px] font-bold tabular-nums mt-0.5 ${delta > 0 ? 'text-emerald-400/80' : delta < 0 ? 'text-rose-400/80' : 'text-slate-400'}`}>
                                  {delta > 0 ? '+' : ''}{delta.toFixed(1)}
                                </span>
                              );
                            })()}
                            <span className="text-[10px] text-slate-500 font-mono md:hidden">ALSA {card.alsa ? card.alsa.toFixed(2) : '-'}</span>
                          </div>
                        </div>
                      </div>
                    </motion.button>
                  ))}
                  {/* Empty state when filters return 0 cards */}
                  {!loading && filteredCards.length === 0 && (
                    <div className="col-span-full py-12 px-4 text-center rounded-2xl border border-slate-800/70 bg-slate-900/40 space-y-3">
                      <p className="text-sm font-semibold text-slate-300">No cards match your current filters.</p>
                      {(searchTerm || archetypeFilter !== 'Global' || rarityFilter.length > 0 || colorFilters.length > 0 || cmcFilters.length > 0 || flexActive || nicheActive) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm('');
                            setArchetypeFilter('Global');
                            setRarityFilter([]);
                            setColorFilters([]);
                            setCmcFilters([]);
                            setFlexActive(false);
                            setNicheActive(false);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 border border-indigo-500/40 text-indigo-300 hover:bg-indigo-600/30 text-xs font-bold transition-colors"
                        >
                          <X size={12} />
                          Reset filters
                        </button>
                      )}
                    </div>
                  )}
                  {/* Scroll sentinel */}
                  {!loading && visibleCardsCount < filteredCards.length && (
                    <div key={visibleCardsCount} ref={cardsSentinelRef} className="col-span-full h-10 w-full flex items-center justify-center opacity-50">
                      <span className="text-[10px] animate-pulse">Loading more cards...</span>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {/* 3. FORMAT COMPARISON TAB */}
            {activeTab === 'compare' && (
              <motion.div key="compare-tab" className="fade-in-soft">
                <FormatComparison
                  activeSet={activeSet}
                  onCardClick={(cardName, format) =>
                    format ? handleViewCardInFormat(cardName, format) : handleCardSelect({ name: cardName })
                  }
                  onArchetypeClick={handleViewArchetypeInFormat}
                />
              </motion.div>
            )}

            {/* 4. PRESS REVIEW TAB */}
            {activeTab === 'press' && (
              <motion.div key="press-tab" className="fade-in-soft">
                <PressReview activeSet={activeSet} onViewCardInFormat={handleViewCardInFormat} />
              </motion.div>
            )}

            {/* 5. TROPHY DECKS TAB */}
            {activeTab === 'trophies' && (
              <motion.div key="trophies-tab" className="fade-in-soft">
                <TrophyDecks
                  activeSet={activeSet}
                  activeFormat={activeFormat}
                  onCardSelect={handleCardSelect}
                  initialArchetype={pendingTrophyArchetype}
                  onInitialArchetypeConsumed={handleTrophyArchetypeConsumed}
                  onOpenDeckLab={handleOpenDeckLab}
                />
              </motion.div>
            )}

            {/* 6. DECK & SEALED LAB TAB */}
            {activeTab === 'lab' && (
              <motion.div key="lab-tab" className="fade-in-soft">
                <DeckLab
                  activeSet={activeSet}
                  activeFormat={activeFormat}
                  initialMode={requestedLabMode}
                  onInitialModeConsumed={handleLabModeConsumed}
                  onFormatChange={setActiveFormat}
                  onScrollToTop={scrollToTop}
                  onOpenArchetypeInTrophies={handleOpenArchetypeInTrophies}
                />
              </motion.div>
            )}

            {/* 7. DRAFT PRACTICE TAB (Workbench) */}
            {activeTab === 'practice' && (
              <motion.div key="practice-tab" className="fade-in-soft flex-1 flex flex-col min-h-0 h-full">
                <DraftPracticeOverlay
                  inline
                  activeSet={activeSet}
                  challenge={sharedDraft?.kind === 'challenge' ? sharedDraft.challenge : null}
                  result={sharedDraft?.kind === 'result' ? sharedDraft.challenge : null}
                  onClose={() => setSharedDraft(null)}
                />
              </motion.div>
            )}
          </AnimatePresence>

        </main>
      </div>

      {/* FAB Scroll to Top - Mobile only */}
      <AnimatePresence>
        {showScrollTop && (
          <motion.button
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            whileTap={{ scale: 0.9 }}
            onClick={scrollToTop}
            className="md:hidden fixed right-4 bottom-20 z-40 w-12 h-12 bg-indigo-600 hover:bg-indigo-500 text-white rounded-full shadow-lg shadow-indigo-500/30 flex items-center justify-center border border-indigo-400/30"
          >
            <ArrowUp size={20} strokeWidth={2.5} />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Mobile "More" slide-up sheet (Compare, Press Review, Guide) */}
      <AnimatePresence>
        {showMoreSheet && (
          <motion.div
            key="mobile-more-sheet"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowMoreSheet(false)}
            className="md:hidden fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm flex items-end"
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="More navigation"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-slate-900 border-t border-slate-700/80 px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-[0_-20px_60px_rgba(0,0,0,0.75)] space-y-3"
            >
              <div className="w-10 h-1 rounded-full bg-slate-700 mx-auto" aria-hidden="true" />

              <div className="flex items-center justify-between px-1">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">More Views</p>
                  <p className="text-xs text-slate-500">Additional analytics &amp; resources</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMoreSheet(false)}
                  aria-label="Close menu"
                  className="p-2 rounded-xl bg-slate-800/80 border border-slate-700/80 text-slate-400 hover:text-white transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  aria-current={activeTab === 'practice' ? 'page' : undefined}
                  onClick={() => handleTabChange('practice')}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl border text-left transition-all ${
                    activeTab === 'practice'
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-200 active:scale-[0.99]'
                  }`}
                >
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    activeTab === 'practice' ? 'bg-emerald-500/25 text-emerald-300' : 'bg-slate-800/90 text-teal-400'
                  }`}>
                    <Swords size={19} strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold leading-tight">Draft Practice</div>
                    <div className="text-[11px] text-slate-400 truncate">Replay Mythic trophy pods &amp; challenge friends</div>
                  </div>
                  {activeTab === 'practice' ? (
                    <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-200 border border-emerald-400/40">Active</span>
                  ) : (
                    <ChevronRight size={16} className="text-slate-600 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  aria-current={activeTab === 'compare' ? 'page' : undefined}
                  onClick={() => handleTabChange('compare')}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl border text-left transition-all ${
                    activeTab === 'compare'
                      ? 'bg-purple-500/15 border-purple-400/45 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-200 active:scale-[0.99]'
                  }`}
                >
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    activeTab === 'compare' ? 'bg-purple-500/25 text-purple-300' : 'bg-slate-800/90 text-purple-400'
                  }`}>
                    <Repeat size={19} strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold leading-tight">Format Comparison</div>
                    <div className="text-[11px] text-slate-400 truncate">Draft vs Sealed &amp; Top vs Global shifts</div>
                  </div>
                  {activeTab === 'compare' ? (
                    <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-purple-500/25 text-purple-200 border border-purple-400/40">Active</span>
                  ) : (
                    <ChevronRight size={16} className="text-slate-600 shrink-0" />
                  )}
                </button>

                <button
                  type="button"
                  aria-current={activeTab === 'press' ? 'page' : undefined}
                  onClick={() => handleTabChange('press')}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-2xl border text-left transition-all ${
                    activeTab === 'press'
                      ? 'bg-sky-500/15 border-sky-400/45 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-200 active:scale-[0.99]'
                  }`}
                >
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    activeTab === 'press' ? 'bg-sky-500/25 text-sky-300' : 'bg-slate-800/90 text-sky-400'
                  }`}>
                    <Newspaper size={19} strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold leading-tight">Press Review</div>
                    <div className="text-[11px] text-slate-400 truncate">Curated articles, videos &amp; card links</div>
                  </div>
                  {activeTab === 'press' ? (
                    <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-sky-500/25 text-sky-200 border border-sky-400/40">Active</span>
                  ) : (
                    <ChevronRight size={16} className="text-slate-600 shrink-0" />
                  )}
                </button>

                <div className="pt-1 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      haptics.light();
                      setShowMoreSheet(false);
                      setShowGuide(true);
                    }}
                    className="w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl bg-slate-950/60 border border-slate-800 text-slate-200 active:scale-[0.99] transition-all text-left"
                  >
                    <div className="w-9 h-9 rounded-xl bg-slate-800/90 text-violet-400 flex items-center justify-center shrink-0">
                      <BookOpen size={17} strokeWidth={2.3} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold leading-tight">User Guide &amp; Glossary</div>
                      <div className="text-[11px] text-slate-400 truncate">How metrics, Lab &amp; skeletons work</div>
                    </div>
                    <ChevronRight size={16} className="text-slate-500 shrink-0" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 px-1 text-[10px] text-slate-500">
                <span>Data via <a href="https://www.17lands.com" target="_blank" rel="noopener noreferrer" className="text-indigo-400 underline">17Lands.com</a></span>
                <span className="font-mono">v1.5.0</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile bottom navigation — 5 thumb-zone slots + slide-up "More" drawer */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-slate-950/92 backdrop-blur-xl border-t border-slate-800/90 px-2 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-12px_36px_rgba(0,0,0,0.6)]"
      >
        <div className="grid grid-cols-5 items-center max-w-lg mx-auto">
          <button
            type="button"
            aria-current={activeTab === 'decks' ? 'page' : undefined}
            onClick={() => handleTabChange('decks')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${activeTab === 'decks' ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-300'}`}
          >
            <Layers size={20} strokeWidth={activeTab === 'decks' ? 2.5 : 2} />
            <span className="text-[10px] font-bold">Meta</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === 'cards' ? 'page' : undefined}
            onClick={() => handleTabChange('cards')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${activeTab === 'cards' ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-300'}`}
          >
            <Zap size={20} strokeWidth={activeTab === 'cards' ? 2.5 : 2} />
            <span className="text-[10px] font-bold">Cards</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === 'lab' ? 'page' : undefined}
            onClick={() => handleTabChange('lab')}
            className="flex flex-col items-center justify-center gap-0.5 py-0.5 rounded-xl transition-all"
          >
            <span className={`inline-flex items-center justify-center w-11 h-7 rounded-full border transition-all ${
              activeTab === 'lab'
                ? 'bg-gradient-to-r from-indigo-500 to-emerald-500 text-white border-emerald-300/60 shadow-[0_0_18px_rgba(99,102,241,0.55)]'
                : 'bg-indigo-500/15 text-emerald-300 border-indigo-400/35 hover:bg-indigo-500/25'
            }`}>
              <FlaskConical size={16} strokeWidth={2.5} />
            </span>
            <span className={`text-[10px] font-black tracking-wide ${activeTab === 'lab' ? 'text-emerald-300' : 'text-indigo-200'}`}>Lab</span>
          </button>

          <button
            type="button"
            aria-current={activeTab === 'trophies' ? 'page' : undefined}
            onClick={() => handleTabChange('trophies')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${activeTab === 'trophies' ? 'text-indigo-400' : 'text-slate-500 hover:text-slate-300'}`}
          >
            <Trophy size={20} strokeWidth={activeTab === 'trophies' ? 2.5 : 2} />
            <span className="text-[10px] font-bold">Trophies</span>
          </button>

          <button
            type="button"
            aria-label="More views"
            aria-expanded={showMoreSheet}
            aria-haspopup="dialog"
            onClick={() => { haptics.light(); setShowMoreSheet(prev => !prev); }}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${
              showMoreSheet || activeTab === 'compare' || activeTab === 'press' || activeTab === 'practice'
                ? 'text-indigo-400'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <div className="relative">
              <LayoutGrid size={20} strokeWidth={showMoreSheet || activeTab === 'compare' || activeTab === 'press' || activeTab === 'practice' ? 2.5 : 2} />
              {(activeTab === 'compare' || activeTab === 'press' || activeTab === 'practice') && (
                <span
                  aria-hidden="true"
                  className={`absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full ring-2 ring-slate-950 ${
                    activeTab === 'practice' ? 'bg-emerald-400' : 'bg-indigo-400'
                  }`}
                />
              )}
            </div>
            <span className="text-[10px] font-bold">
              {activeTab === 'practice' ? 'Practice' : activeTab === 'compare' ? 'Compare' : activeTab === 'press' ? 'Press' : 'More'}
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
