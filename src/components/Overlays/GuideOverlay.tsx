import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, BookOpen, Layers, Zap, Repeat, Trophy, Newspaper, Sigma,
  Eye, MousePointerClick, Sparkles, ArrowRight, FlaskConical, Swords,
} from 'lucide-react';
import { haptics } from '../../utils/haptics';

/* ------------------------------------------------------------------ *
 *  Guide content — kept in English to match the app's UI language.
 *  Each "see" / "do" bullet is { b: bold lead, t: rest } so it renders
 *  with the same didactic emphasis used elsewhere in the app.
 * ------------------------------------------------------------------ */

type Bullet = { b: string; t: string };

interface GuideSection {
  id: string;            // matches App.tsx activeTab when navigable
  label: string;
  Icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  accent: string;        // tailwind text color for the section title/icon
  marker: string;        // tailwind bg color for the "do" bullet markers (literal — Tailwind-safe)
  glow: string;          // tailwind gradient stop for the ambient header glow
  tagline: string;
  see: Bullet[];
  doItems: Bullet[];
  proTip: string;
  cta?: { tab: string; label: string };
  badge?: string;
}

const SECTIONS: GuideSection[] = [
  {
    id: 'decks',
    label: 'Metagame Breakdown',
    Icon: Layers,
    accent: 'text-indigo-400',
    marker: 'bg-indigo-400',
    glow: 'from-indigo-500/20',
    tagline: 'Your home base — see which archetypes are winning and how the whole format is shaped, at a glance.',
    see: [
      { b: 'Metagame charts', t: ' — the share of games played by each archetype, plus a colour-pair breakdown.' },
      { b: 'Archetypes Breakdown', t: ' — every 2 & 3-colour pair with its win rate, meta share % and a sparkline of its recent trend. Win rates are tinted green/red vs the format average.' },
      { b: 'Format Blueprint', t: ' — the format’s DNA: the Prince-O-Meter (how much bombs/rares decide games), breakdowns By Rarity, By Colour, By CMC (Format Tempo), Removal Suite, and Archetype & Colour Balance scores out of 10.' },
    ],
    doItems: [
      { b: 'Switch deck type', t: ' between Two colours, + splash, Three colours or more.' },
      { b: 'Open Archetype Analysis', t: ' — click any archetype for its dashboard: win rate, meta share and 14-day trend, plus its best Commons & Uncommons, Hidden Gems (strong cards that go surprisingly late) and Traps (popular cards that underperform in this pairing).' },
      { b: 'Open Metagame Pulse', t: ' (the Live button) to track rising/falling archetypes, Draft Market Correction (Heated — Still Elite vs Over-Contested — New Discounts, and Still Underpriced C/Us with ALSA demand sparklines), and rolling Trophy Deck shifts over 3 days → since release.' },
      { b: 'Dig into the Blueprint', t: ' — switch between By Rarity, By Colour, By CMC (aggro vs late-game tempo) and Removal (non-land removal quality & ALSA by colour), or compare balance across sets.' },
    ],
    proTip: 'The little sparkline next to each archetype is its win-rate trend — a line tilting up means the deck is gaining steam this week.',
    cta: { tab: 'decks', label: 'Open Metagame Breakdown' },
  },
  {
    id: 'cards',
    label: 'Cards Ratings',
    Icon: Zap,
    accent: 'text-cyan-400',
    marker: 'bg-cyan-400',
    glow: 'from-cyan-500/20',
    tagline: 'Every card in the set, ranked by real performance, with filters to slice it any way you want.',
    see: [
      { b: 'GIH WR', t: ' — the Games-In-Hand win rate of each card, tinted vs the format average (the headline quality metric).' },
      { b: 'ALSA', t: ' — how late on average the card is still seen in packs (a proxy for how contested it is).' },
      { b: 'Trend indicator', t: ' — a small marker in the corner showing whether the card’s win rate is climbing or sliding.' },
    ],
    doItems: [
      { b: 'Filter by archetype', t: ' (Global or any guild/trio) to read a card’s win rate inside that colour pair.' },
      { b: 'Filter & sort', t: ' by colour, rarity, mana value (CMC) and by GIH / ALSA / TREND.' },
      { b: 'Search a card', t: ' by name with full-text autocomplete.' },
      { b: 'Open Card Analysis', t: ' — click any card for its detail popup: an evaluation matrix plotting its win rate against pick order, how it performs across the archetypes that play it, and the cards it’s most often played alongside and synergises with.' },
      { b: 'Open Card Synergies', t: ' — three global views from trophy decks: Pairs (top combos by lift & “often played with”), Cards (synergy hubs & archetype glue), and Packages (3–5 card dense micro-engines with internal lift, GIH WR & C/U depth). Type one card for its top partners, or two cards to score that exact pair.' },
      { b: 'Open Card Graphs', t: ' — three views in one: the WR / ALSA scatter (undervalued cards jump out), the Card Map (UMAP clustering by trophy co-play), and Pair Matrix (mono-colour × colour-pair heatmap showing each card’s WR delta vs the host pair, sortable by Spread).' },
      { b: 'Toggle FLEX', t: ' — filter to the format’s flex cards: commons & uncommons with above-average win rate that perform the most consistently across every archetype (the safe, flexible picks).' },
      { b: 'Toggle NICHE', t: ' — the opposite of FLEX: commons & uncommons that over-perform alongside one specific colour and are ordinary without it (hidden gold cards). Mono-colour cards are measured across 2- and 3-colour decks, colourless ones pair by pair. The badge shows the home pair and the win-rate gap. Draft formats only.' },
    ],
    proTip: 'Press ⌘K / Ctrl+K from anywhere on desktop to jump straight to any card, archetype or tab — or sort by ALSA to spot high-WR sleeper value picks.',
    cta: { tab: 'cards', label: 'Open Cards Ratings' },
  },
  {
    id: 'compare',
    label: 'Compare',
    Icon: Repeat,
    accent: 'text-purple-400',
    marker: 'bg-purple-400',
    glow: 'from-purple-500/20',
    tagline: 'See how cards and archetypes shift between two formats — or between player skill levels.',
    see: [
      { b: 'Between formats', t: ' — how archetypes (win rate or meta share) and cards perform in one format vs another, e.g. Arena Direct Sealed vs Premier Draft.' },
      { b: 'Between skill levels', t: ' — how much better a card performs (and how much earlier it gets drafted) for Top players vs Global or Bottom players, beyond the usual skill gap.' },
      { b: 'Table & Skill Quadrant', t: ' — scan the dumbbell table with raw WR, Shift and games, or switch to Skill Quadrant (Draft formats) to map every card by pick order (ALSA) vs adjusted win rate in 4 quadrants.' },
    ],
    doItems: [
      { b: 'Use Quick Presets', t: ' (Bo1 vs Bo3, Arena Direct vs Premier, Top vs Global) or pick any two sides and swap them with ⇄.' },
      { b: 'Explore the Skill Quadrant', t: ' — filter by quadrant to see which cards each skill group picks earlier, and which perform better for each group.' },
      { b: 'Sort & filter', t: ' by colour, rarity, or any column, and keep small samples hidden on both format and skill comparisons.' },
      { b: 'Click a row or dot', t: ' to open the card or archetype details.' },
    ],
    proTip: 'Between skill levels reveals skill-testers: cards that win far more in expert hands are worth mastering — or hate-drafting away from opponents.',
    cta: { tab: 'compare', label: 'Open Compare' },
  },
  {
    id: 'trophies',
    label: 'Trophy Decks',
    Icon: Trophy,
    accent: 'text-amber-400',
    marker: 'bg-amber-400',
    glow: 'from-amber-500/20',
    tagline: 'Statistical "skeletons" built from real 7-win trophy decks — a data-driven blueprint for each archetype.',
    see: [
      { b: 'Archetype skeletons', t: ' — each built from 20+ trophy decks: average spell curve, creature/spell ratio, land count and colour pip distribution.' },
      { b: 'The full deck', t: ' laid out by mana value, with the Core Cards (the defining pillars) highlighted.' },
      { b: 'Archetype Insights', t: ' — a flexibility score, Sleeper / Trending / Declining cards, and a card importance ranking (frequency + synergy + win rate).' },
    ],
    doItems: [
      { b: 'Toggle the view', t: ' between Full Deck / Core Cards Only and Main / Alternative variants.' },
      { b: 'Open the Trophies Map', t: ' — a cluster map where each dot is a real trophy deck and distance = card similarity; highlight an archetype’s signature cards or search a card to light up every deck playing it.' },
      { b: 'Test your own deck or sealed pool', t: ' via the Workbench (Deck & Sealed Lab & Draft Stats & Practice), and tap the ❓ for the full methodology.' },
    ],
    proTip: '"Core Cards Only" strips the deck down to its non-negotiable picks — prioritise these when you draft the archetype.',
    cta: { tab: 'trophies', label: 'Open Trophy Decks' },
  },
  {
    id: 'lab',
    label: 'Deck & Sealed Lab',
    Icon: FlaskConical,
    accent: 'text-emerald-400',
    marker: 'bg-emerald-400',
    glow: 'from-emerald-500/20',
    tagline: 'Your personal limited workbench — optimize a 6-pack Sealed pool or grade your 40-card deck against real trophy skeletons.',
    see: [
      { b: 'Sealed Optimizer', t: ' — paste an Arena / SealedDeck.tech pool to rank the best 2-color and splash builds with visual decklists, explicit land splits, mana sources, curve analysis and build diffs.' },
      { b: 'Deck Analyzer', t: ' — paste any 40-card MTGA deck to see its 0–100 Deck Score, visual CMC decklist, closest trophy archetype, curve vs skeleton comparison, weak spots and concrete sideboard swaps.' },
      { b: 'Head-to-head build comparison', t: ' — compare Best, Alt 1, Alt 2 and your own custom build side by side on the exact same scoring model.' },
    ],
    doItems: [
      { b: 'One-click paste', t: ' from MTG Arena or SealedDeck.tech with live card counting before you even submit.' },
      { b: 'Tweak in Custom Deck', t: ' — load any recommended Sealed build into the editor, swap a few cards and rescore immediately.' },
      { b: 'Jump to the Trophy Skeleton', t: ' — from Deck Analyzer, open the matched archetype directly in Trophy Decks to compare lists.' },
    ],
    proTip: 'Your last Sealed pool and Deck analysis are cached per set and format — switch tabs freely to check card stats and come right back without re-running.',
    cta: { tab: 'lab', label: 'Open Deck & Sealed Lab' },
  },
  {
    id: 'practice',
    label: 'Draft Stats & Practice',
    Icon: Swords,
    accent: 'text-teal-400',
    marker: 'bg-teal-400',
    glow: 'from-teal-500/20',
    tagline: 'Replay the exact packs faced by a top-Mythic trophy player, build your 40-card deck, and compare side by side.',
    see: [
      { b: 'Real Mythic trophy pods', t: ' — every pack and pick from top-ranked 7-win Premier Draft runs in the active set.' },
      { b: 'Pick-by-pick recap', t: ' — similarity with the Mythic player (not a grade — pros miss picks too), average pick win rate and pool synergy cohesion.' },
      { b: 'Deck showdown', t: ' — build your 40-card deck with auto-suggested basics, then score it against the archetype skeleton side by side with the Mythic deck.' },
    ],
    doItems: [
      { b: 'Draft Formats Blueprints', t: ' — compare 3 cohorts (Top · Middle · Bottom, by Player Level or Run Score) across 10 17Lands Premier Draft datasets on Pack 1 Pick Quality (P1 → P10) and 6 high-separation metrics: Top-2 Pack Pick Rate, Pass Weak Rares, Off-Color Signals, Good Wheels Played, Pack 2–3 Pick WR, and Trap Cards in Maindeck.' },
      { b: 'Key Pick Sprint (10 spots)', t: ' — a 2-minute high-leverage drill with two curated modes: Tough Openers (close P1P1s with trivial bombs removed) and Read the Signals (P1P5–P1P8 with the seat’s first picks shown, late ALSA signals, and multi-signal coach reveals).' },
      { b: 'Choose Blind or Coached mode', t: ' — in Full Draft, draft without hints or reveal the pro pick and win rates after every pick.' },
      { b: 'Challenge a friend', t: ' — send a Challenge link to let a friend redraft the exact same pod blind before comparing picks and decks.' },
      { b: 'Share your result', t: ' — send a read-only Result link straight to the final comparison screen. Everything travels in the URL, nothing is stored.' },
    ],
    proTip: 'Draft Stats & Practice always uses Premier Draft data so you can study format blueprints and drill pods directly from Workbench regardless of the format you were browsing.',
    cta: { tab: 'practice', label: 'Open Draft Stats & Practice' },
  },
  {
    id: 'press',
    label: 'Press Review',
    Icon: Newspaper,
    accent: 'text-sky-400',
    marker: 'bg-sky-400',
    glow: 'from-sky-500/20',
    tagline: 'The set’s content hub — curated articles & videos, summarised and aware of the cards they mention.',
    see: [
      { b: 'Curated feed', t: ' of recent articles and videos, each with a community sentiment badge (Great Read / Mixed / Controversial).' },
      { b: 'Interactive card names', t: ' — hover or tap any referenced card to preview its art inline.' },
    ],
    doItems: [
      { b: 'Open an article', t: ' in a clean reading view, and vote sentiment on it.' },
      { b: 'Jump to the stats', t: ' — click a card mentioned in an article to land straight on its numbers in the format you choose.' },
    ],
    proTip: 'Card mentions are clickable — go from "this card is busted" in an article to its actual win rate in a single tap.',
    cta: { tab: 'press', label: 'Open Press Review' },
  },
];

/* Metrics glossary — the jargon the app uses everywhere. */
const GLOSSARY: { term: string; def: string }[] = [
  { term: 'GIH WR', def: 'Games In Hand win rate — the win % of games where you had the card in hand (drawn or in your opening hand). The main card-quality metric.' },
  { term: 'ALSA', def: 'Average Last Seen At — the average pick number where a card was last seen in packs. Lower = taken earlier = more contested.' },
  { term: 'Delta', def: 'A value’s gap versus the format’s average win rate (e.g. +2.4 means 2.4 points above average).' },
  { term: 'Shift', def: 'In Compare, the left side minus the right side, in percentage points (e.g. Arena Direct Sealed vs Premier Draft). Positive means it does better on the left.' },
  { term: 'Meta share', def: 'The percentage of all games played by a given archetype.' },
  { term: 'Trophy deck', def: 'A 7-win (7-X) run on Arena. These decks are the dataset behind Trophy Decks and the Trophies Map.' },
  { term: 'Core card', def: 'One of the highest-frequency pillars that defines an archetype’s skeleton — the cards you almost always run.' },
  { term: 'Lift (synergy)', def: 'How much more often two cards appear together in trophy decks than chance would predict, compared within each archetype so that sharing a colour pair doesn’t count (lift > 1 = they go together). Averaged across a pool, it measures cohesion — used in Card Synergies, Draft Practice and Card Graphs.' },
  { term: 'Often played with', def: 'Raw co-occurrence, read in one direction: when card A is in a trophy deck, card B is there X% of the time. Staples score high here even without a dedicated synergy — unlike lift.' },
  { term: 'Micro-engine (Package)', def: 'A dense group of 3–5 cards where at least 80% of pairs share a strong archetype-adjusted lift (≥ x1.35). Highlights reproducible C/U draft engines rather than isolated rare combos.' },
];

const GLOSSARY_ID = '__glossary';

interface GuideOverlayProps {
  onClose: () => void;
  onNavigate: (tab: string) => void;
}

const SubHead: React.FC<{ icon: React.ReactNode; children: React.ReactNode }> = ({ icon, children }) => (
  <div className="flex items-center gap-2 mb-3">
    <span className="text-slate-400">{icon}</span>
    <h4 className="text-[11px] font-black uppercase tracking-widest text-slate-400">{children}</h4>
  </div>
);

const BulletList: React.FC<{ items: Bullet[]; marker: string }> = ({ items, marker }) => (
  <ul className="space-y-2">
    {items.map((it, i) => (
      <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed text-slate-400">
        <span className={`mt-[7px] h-1.5 w-1.5 flex-shrink-0 rounded-full ${marker}`} />
        <span>
          <strong className="font-semibold text-slate-200">{it.b}</strong>{it.t}
        </span>
      </li>
    ))}
  </ul>
);

export const GuideOverlay: React.FC<GuideOverlayProps> = ({ onClose, onNavigate }) => {
  const [active, setActive] = useState<string>('decks');

  // Esc to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const section = SECTIONS.find(s => s.id === active);
  const showGlossary = active === GLOSSARY_ID;

  const handleSelect = (id: string) => { haptics.light(); setActive(id); };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="User Guide"
      className="fade-in-soft fixed inset-0 z-[950] flex items-end md:items-center justify-center bg-black/75 backdrop-blur-md p-0 md:p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 18 }}
        transition={{ type: 'spring', stiffness: 300, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        className="relative flex flex-col md:flex-row h-[92vh] md:h-[85vh] w-full max-w-5xl overflow-hidden rounded-t-3xl md:rounded-[30px] border-t md:border border-white/10 bg-gradient-to-b from-slate-900/98 to-slate-950/99 shadow-2xl"
      >
        {/* ───────────── Mobile top header & section pill strip ───────────── */}
        <div className="md:hidden shrink-0 border-b border-slate-800 bg-slate-900/90 px-4 pt-3 pb-2.5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 shadow-lg shadow-indigo-500/25">
                <BookOpen size={16} className="text-white" />
              </div>
              <div>
                <h2 className="text-sm font-black leading-none tracking-tight text-white">Guide &amp; Glossary</h2>
                <p className="text-[10px] font-medium text-slate-400 mt-0.5">How Limitless works</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-white/10 bg-slate-800/80 p-2 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
              aria-label="Close guide"
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {SECTIONS.map(({ id, label, Icon }) => {
              const isActive = id === active;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelect(id)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-all ${
                    isActive
                      ? 'border border-indigo-400/60 bg-indigo-500/20 text-indigo-200'
                      : 'border border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon size={13} strokeWidth={2.5} />
                  <span>{label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => handleSelect(GLOSSARY_ID)}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-all ${
                showGlossary
                  ? 'border border-indigo-400/60 bg-indigo-500/20 text-indigo-200'
                  : 'border border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sigma size={13} strokeWidth={2.5} />
              <span>Glossary</span>
            </button>
          </div>
        </div>

        {/* ───────────── Desktop left rail (mirrors the app sidebar) ───────────── */}
        <aside className="hidden md:flex w-64 flex-shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 p-4">
          <div className="mb-6 flex items-center gap-2.5 px-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 shadow-lg shadow-indigo-500/25">
              <BookOpen size={18} className="text-white" />
            </div>
            <div>
              <h2 className="text-base font-black leading-none tracking-tight text-white">Guide</h2>
              <p className="text-[10px] font-medium text-slate-500">How Limitless works</p>
            </div>
          </div>

          <nav className="space-y-1">
            {SECTIONS.map(({ id, label, Icon, badge }) => {
              const isActive = id === active;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelect(id)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-all ${
                    isActive
                      ? 'border border-indigo-500/50 bg-indigo-500/10 font-bold text-indigo-300'
                      : 'border border-transparent text-slate-400 hover:bg-slate-800/70'
                  }`}
                >
                  <Icon size={18} strokeWidth={2.5} className="flex-shrink-0" />
                  <span className="flex-1 truncate">{label}</span>
                  {badge && (
                    <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-300">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mt-auto border-t border-slate-800 pt-3">
            <button
              type="button"
              onClick={() => handleSelect(GLOSSARY_ID)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-all ${
                showGlossary
                  ? 'border border-indigo-500/50 bg-indigo-500/10 font-bold text-indigo-300'
                  : 'border border-transparent text-slate-400 hover:bg-slate-800/70'
              }`}
            >
              <Sigma size={18} strokeWidth={2.5} className="flex-shrink-0" />
              <span className="flex-1">Metrics glossary</span>
            </button>
          </div>
        </aside>

        {/* ───────────── Right content pane + sticky CTA footer ───────────── */}
        <div className="relative flex flex-1 min-h-0 flex-col">
          <button
            type="button"
            onClick={onClose}
            className="hidden md:flex absolute right-4 top-4 z-20 rounded-full border border-white/10 bg-black/40 p-2 text-slate-300 backdrop-blur-md transition-colors hover:bg-black/70 hover:text-white"
            aria-label="Close guide"
          >
            <X size={18} />
          </button>

          <div className="relative flex-1 overflow-y-auto">
            <AnimatePresence mode="wait">
              {showGlossary ? (
                <motion.div
                  key="glossary"
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.18 }}
                  className="p-5 md:p-8 md:pr-14"
                >
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-slate-500/10 to-transparent" />
                  <div className="relative">
                    <div className="mb-1 flex items-center gap-2.5">
                      <Sigma className="text-slate-300" size={22} />
                      <h3 className="text-xl md:text-2xl font-black tracking-tight text-white">Metrics glossary</h3>
                    </div>
                    <p className="mb-6 text-sm text-slate-400">The handful of terms that show up across every tab.</p>

                    <div className="space-y-2.5">
                      {GLOSSARY.map(({ term, def }) => (
                        <div key={term} className="rounded-2xl border border-slate-800 bg-slate-900/40 p-4">
                          <div className="mb-1 text-sm font-black uppercase tracking-wide text-indigo-300">{term}</div>
                          <p className="text-[13px] leading-relaxed text-slate-400">{def}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              ) : section ? (
                <motion.div
                  key={section.id}
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.18 }}
                  className="p-5 md:p-8 md:pr-14"
                >
                  {/* Ambient header glow */}
                  <div className={`pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b ${section.glow} to-transparent`} />

                  <div className="relative">
                    {/* Title */}
                    <div className="mb-1 flex items-center gap-3">
                      <section.Icon className={section.accent} size={24} strokeWidth={2.5} />
                      <h3 className="text-xl md:text-2xl font-black tracking-tight text-white">{section.label}</h3>
                      {section.badge && (
                        <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-300">
                          {section.badge}
                        </span>
                      )}
                    </div>
                    <p className="mb-6 max-w-2xl text-sm leading-relaxed text-slate-300">{section.tagline}</p>

                    {/* What you see */}
                    <section className="mb-6">
                      <SubHead icon={<Eye size={14} />}>What you see</SubHead>
                      <BulletList items={section.see} marker="bg-slate-500" />
                    </section>

                    {/* What you can do */}
                    <section className="mb-6">
                      <SubHead icon={<MousePointerClick size={14} />}>What you can do</SubHead>
                      <BulletList items={section.doItems} marker={section.marker} />
                    </section>

                    {/* Pro tip */}
                    <div className="flex gap-3 rounded-2xl border border-indigo-500/20 bg-indigo-500/[0.07] p-4">
                      <Sparkles size={16} className="mt-0.5 flex-shrink-0 text-indigo-300" />
                      <p className="text-[13px] leading-relaxed text-slate-300">
                        <strong className="font-bold text-indigo-300">Pro tip — </strong>{section.proTip}
                      </p>
                    </div>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>

          {/* Sticky footer CTA — always reachable without scrolling */}
          {!showGlossary && section?.cta && (
            <div className="shrink-0 border-t border-slate-800/80 bg-slate-950/90 backdrop-blur-md px-5 py-3.5 md:px-8 pb-[calc(0.875rem+env(safe-area-inset-bottom))] md:pb-3.5 flex items-center justify-between gap-3">
              <span className="hidden sm:inline text-xs text-slate-400">
                Ready to jump in?
              </span>
              <button
                type="button"
                onClick={() => { haptics.light(); onNavigate(section.cta!.tab); onClose(); }}
                className="w-full sm:w-auto group inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-indigo-500/25 transition-all hover:from-indigo-500 hover:to-indigo-400 hover:shadow-indigo-500/40"
              >
                <span>{section.cta.label}</span>
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
