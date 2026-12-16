import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Crown, Sparkles, Target, Check, ArrowRight, RotateCcw, Shuffle,
  Eye, EyeOff, Loader2, Swords, TrendingUp, ChevronRight,
  Layers, Plus, Minus, Wand2, ChevronLeft, Users, Share2,
  Zap, Compass, HelpCircle,
} from 'lucide-react';
import { FORMAT_OPTIONS } from '../../constants';
import { getCardImage } from '../../utils/helpers';
import CardImage from '../Common/CardImage';
import { ManaIcons, Tooltip } from '../Common';
import { haptics } from '../../utils/haptics';
import { useCards } from '../../queries/useCards';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useSkeletons } from '../../queries/useSkeletons';
import { CmcStack, type SkeletonCard } from '../Features/CmcStack';
import { isLandCard } from '../../utils/deckAnalysisCore';
import type { AnalysisSkeleton, DeckAnalysisResult } from '../../utils/deckAnalysisCore';
import {
  analyzeDeckText, cardlistToDeckText, scoreDeckAnalysis, type DeckScore,
} from '../../utils/analyzeDeckPipeline';
import {
  useDraftPracticeSessions, useDraftPracticeSession, useFormatSynergies, useDraftCardMeta,
  type DraftPick, type PairMap, type DraftCardMeta,
} from '../../queries/useDraftPractice';
import { suggestBasicLands, BASIC_LAND_OF, MANA_COLORS, type ManaCardMeta } from '../../utils/manabase';
import { buildChallengeUrl, buildResultUrl, type ChallengeEntrant, type DraftChallenge } from '../../utils/draftChallenge';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { DraftDrillView } from './DraftDrillView';
import { DraftFormatsBlueprintPopup } from './DraftFormatsBlueprintPopup';
import type { DrillMode } from '../../utils/draftDrills';

interface DraftPracticeOverlayProps {
  activeSet: string;
  onClose?: () => void;
  inline?: boolean;
  /** Défi reçu par lien : pod imposé + picks/deck de l'ami pour la comparaison. */
  challenge?: DraftChallenge | null;
  /**
   * Résultat partagé : mêmes données, mais on atterrit directement sur l'écran
   * final en lecture seule. entrants[0] = celui qui partage, [1] = son ami s'il
   * avait lui-même reçu un défi.
   */
  result?: DraftChallenge | null;
}

type Phase = 'intro' | 'drafting' | 'recap' | 'build' | 'compare' | 'drill';
type IntroTab = 'full' | 'sprint';
type Mode = 'blind' | 'coached';
type WRMap = Map<string, number | null>;
/** Decks analysés en phase compare : toi, le joueur mythic, l'ami (si défi). */
interface DeckAnalyses {
  you: DeckAnalysisResult | null;
  pro: DeckAnalysisResult | null;
  friend: DeckAnalysisResult | null;
}

// Draft Practice ne rejoue que des drafts Premier Draft : le Trad Draft ne se
// joue pas en classé, donc l'ETL n'ingère aucune séquence de picks pour ce
// format. On sert donc toujours les picks/stats Premier Draft, quel que soit le
// format actif de l'app (le point d'entrée reste dispo en PD comme en TD).
const PRACTICE_FORMAT = 'PremierDraft';

// Terres de base par couleur (pour le builder de deck)
const BASIC_OF = BASIC_LAND_OF;
const COLORS5 = MANA_COLORS;

/** Méta du builder → forme attendue par le solveur de manabase. */
const toManaMeta = (m: Record<string, DraftCardMeta>): Record<string, ManaCardMeta> => {
  const out: Record<string, ManaCardMeta> = {};
  for (const [name, c] of Object.entries(m)) {
    out[name] = {
      cost: c.cost, cmc: c.cmc, type: c.type, colors: c.colors,
      producedColours: c.producedColours, isManaProducer: c.isManaProducer,
    };
  }
  return out;
};

// ------------------------------------------------------------------ scoring
interface PickDetail {
  pack: number; pick: number;
  your: string; pro: string; agree: boolean;
  yourWr: number | null; proWr: number | null;
}
interface Recap {
  n: number; matches: number; agreement: number;
  earlyMatches: number; earlyTotal: number;
  userQuality: number | null; proQuality: number | null;
  userAvgWr: number | null; proAvgWr: number | null;
  userSynergy: number; proSynergy: number; synergyAvailable: boolean;
  composite: number;
  grade: { color: string; ring: string; label: string };
  details: PickDetail[];
}

// L'anneau affiche une PROXIMITÉ avec le draft du joueur mythic, pas une note :
// il peut lui-même se tromper, et certains seats ont deux routes également
// jouables. D'où un % de picks communs plutôt qu'une lettre, et des libellés
// qui décrivent l'écart sans le juger. Seuils calés sur l'accord brut : matcher
// 70% des picks d'un autre drafteur sur 45 cartes est déjà énorme.
const gradeFor = (agreement: number) => {
  if (agreement >= 0.7) return { color: 'text-amber-300', ring: 'from-amber-400 to-yellow-500', label: 'Nearly the same draft' };
  if (agreement >= 0.55) return { color: 'text-emerald-300', ring: 'from-emerald-400 to-teal-500', label: 'Very similar draft' };
  if (agreement >= 0.4) return { color: 'text-indigo-300', ring: 'from-indigo-400 to-purple-500', label: 'Fairly similar draft' };
  if (agreement >= 0.25) return { color: 'text-sky-300', ring: 'from-sky-400 to-indigo-500', label: 'Moderately similar draft' };
  return { color: 'text-slate-300', ring: 'from-slate-400 to-slate-500', label: 'A different route' };
};

/** Cohésion d'un pool : somme des lifts des paires significatives présentes, / nb de cartes distinctes. */
function poolSynergy(names: string[], pairMap: PairMap): number {
  const uniq = [...new Set(names)];
  if (uniq.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < uniq.length; i++)
    for (let j = i + 1; j < uniq.length; j++) {
      const v = pairMap[uniq[i]]?.[uniq[j]];
      if (v != null) sum += v;
    }
  return sum / uniq.length;
}

function computeRecap(picks: DraftPick[], userPicks: string[], getWR: (n: string) => number | null, pairMap: PairMap): Recap {
  const details: PickDetail[] = [];
  let matches = 0, earlyMatches = 0, earlyTotal = 0;
  let userQSum = 0, userQn = 0, proQSum = 0, proQn = 0;
  let userWrSum = 0, userWrN = 0, proWrSum = 0, proWrN = 0;

  const quality = (chosen: string, options: string[]): number | null => {
    const known = options.map(getWR).filter((w): w is number => w != null);
    const cw = getWR(chosen);
    if (cw == null || known.length < 2) return null;
    return known.filter(w => w <= cw).length / known.length; // 1 = took the highest-WR card
  };

  picks.forEach((p, i) => {
    const your = userPicks[i] ?? p.options[0];
    const agree = your === p.taken;
    if (agree) matches++;
    const isEarly = p.pick <= 3;
    if (isEarly) { earlyTotal++; if (agree) earlyMatches++; }

    const yourWr = getWR(your), proWr = getWR(p.taken);
    if (yourWr != null) { userWrSum += yourWr; userWrN++; }
    if (proWr != null) { proWrSum += proWr; proWrN++; }

    const uq = quality(your, p.options); if (uq != null) { userQSum += uq; userQn++; }
    const pq = quality(p.taken, p.options); if (pq != null) { proQSum += pq; proQn++; }

    details.push({ pack: p.pack, pick: p.pick, your, pro: p.taken, agree, yourWr, proWr });
  });

  const n = picks.length;
  const agreement = n ? matches / n : 0;
  const userQuality = userQn ? userQSum / userQn : null;
  const proQuality = proQn ? proQSum / proQn : null;
  // Conservé pour le classement interne des sessions ; l'anneau, lui, n'affiche
  // que l'accord brut (la qualité des picks a sa propre ligne plus bas).
  const composite = 0.5 * agreement + 0.5 * (userQuality ?? agreement);

  const userSynergy = poolSynergy(details.map(d => d.your), pairMap);
  const proSynergy = poolSynergy(details.map(d => d.pro), pairMap);
  const synergyAvailable = Object.keys(pairMap).length > 0;

  return {
    n, matches, agreement, earlyMatches, earlyTotal,
    userQuality, proQuality,
    userAvgWr: userWrN ? userWrSum / userWrN : null,
    proAvgWr: proWrN ? proWrSum / proWrN : null,
    userSynergy, proSynergy, synergyAvailable,
    composite, grade: gradeFor(agreement), details,
  };
}

// ------------------------------------------------------------------ small UI
const wrTone = (wr: number | null): string => {
  if (wr == null) return 'text-slate-500';
  if (wr >= 58) return 'text-emerald-300';
  if (wr >= 54) return 'text-sky-300';
  if (wr >= 50) return 'text-slate-300';
  return 'text-rose-300';
};

const CardTile: React.FC<{
  name: string; onPick?: () => void;
  ring?: 'none' | 'you' | 'pro' | 'friend'; badge?: React.ReactNode; dim?: boolean; disabled?: boolean;
}> = ({ name, onPick, ring = 'none', badge, dim, disabled }) => (
  <motion.button
    type="button"
    onClick={onPick}
    disabled={disabled}
    whileHover={disabled ? undefined : { y: -4, scale: 1.03 }}
    whileTap={disabled ? undefined : { scale: 0.97 }}
    transition={{ type: 'spring', stiffness: 400, damping: 26 }}
    className={`group relative rounded-lg overflow-hidden border bg-black aspect-[63/88] ${
      ring === 'you' ? 'border-indigo-400 ring-2 ring-indigo-400/60'
      : ring === 'pro' ? 'border-amber-400 ring-2 ring-amber-400/60'
      : ring === 'friend' ? 'border-fuchsia-400 ring-2 ring-fuchsia-400/60'
      : 'border-slate-700/70 hover:border-indigo-400/60'
    } ${dim ? 'opacity-40 saturate-50' : ''} ${disabled ? 'cursor-default' : 'cursor-pointer'}`}
  >
    <CardImage src={getCardImage(name)} alt={name} className="w-full h-full object-cover" />
    {!disabled && (
      <div className="absolute inset-0 opacity-0 group-hover:opacity-100 bg-gradient-to-t from-indigo-600/40 to-transparent transition-opacity" />
    )}
    {badge}
  </motion.button>
);

// ============================================================ MAIN COMPONENT
export const DraftPracticeOverlay: React.FC<DraftPracticeOverlayProps> = ({ activeSet, onClose, inline = false, challenge = null, result = null }) => {
  const { data: sessions = [], isLoading: listLoading } = useDraftPracticeSessions(activeSet, PRACTICE_FORMAT);
  const { data: cardsData } = useCards(activeSet, PRACTICE_FORMAT, 'Global');
  const { data: pairMap = {} } = useFormatSynergies(activeSet, PRACTICE_FORMAT);
  const { data: skeletons = [] } = useSkeletons(activeSet, PRACTICE_FORMAT);

  const wrMap = useMemo<WRMap>(() => {
    const m: WRMap = new Map();
    for (const c of cardsData?.cards || []) m.set(c.name, c.gih_wr ?? null);
    return m;
  }, [cardsData]);
  const getWR = useCallback((n: string) => wrMap.get(n) ?? null, [wrMap]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data: session, isLoading: sessionLoading, isError: sessionError } = useDraftPracticeSession(selectedId);

  // Résultat partagé en cours de consultation. En état local : cliquer sur
  // "Draft this pod yourself" le convertit en défi et rend la main au joueur.
  const [shared, setShared] = useState<DraftChallenge | null>(result);
  const [localChallenge, setLocalChallenge] = useState<DraftChallenge | null>(null);
  const activeChallenge = challenge ?? localChallenge;
  const sharedOwner = shared?.entrants[0] ?? null;
  const viewingShared = !!shared && !!sharedOwner;
  const sharedName = sharedOwner?.name?.trim() || 'A friend';

  // Lien dont le pod n'est plus (ou pas encore) en base : le replay est
  // introuvable, on le dit au lieu d'afficher un écran vide.
  const linkPodMissing = (!!challenge || !!shared) && !sessionLoading && (sessionError || !session);

  const [phase, setPhase] = useState<Phase>('intro');
  const [introTab, setIntroTab] = useState<IntroTab>('full');
  const [drillMode, setDrillMode] = useState<DrillMode>('p1p1');
  const [showBlueprints, setShowBlueprints] = useState(false);
  // Un défi impose son mode : sinon le % d'accord avec le joueur mythic ne serait
  // pas comparable entre les deux amis.
  const [mode, setMode] = useState<Mode>(challenge?.mode ?? result?.mode ?? 'coached');
  const [idx, setIdx] = useState(0);
  const [userPicks, setUserPicks] = useState<string[]>([]);
  const [reveal, setReveal] = useState<string | null>(null); // coached: carte choisie en attente de "Next"

  // Phase "build deck" : quantité par carte envoyée au deck + terres de base
  const [deck, setDeck] = useState<Record<string, number>>({});
  const [basics, setBasics] = useState<Record<string, number>>({ W: 0, U: 0, B: 0, R: 0, G: 0 });
  // Méta cartes du builder (tri + manabase). Chargée dès la phase build, puis
  // servie par le cache React Query (BuildView la relit sans requête en plus).
  const { data: cardMeta = {} } = useDraftCardMeta(activeSet, phase === 'build');
  const manaMeta = useMemo<Record<string, ManaCardMeta>>(() => toManaMeta(cardMeta), [cardMeta]);
  // Phase "compare" : analyses des deux decks via le moteur "Test my deck"
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<DeckAnalyses | null>(null);

  const formatLabel = FORMAT_OPTIONS.find(o => o.value === PRACTICE_FORMAT)?.label || PRACTICE_FORMAT;

  // Lien reçu (défi ou résultat) : le pod est imposé, pas de tirage aléatoire.
  useEffect(() => {
    const id = challenge?.aggregateId || result?.aggregateId;
    if (id) setSelectedId(id);
  }, [challenge, result]);

  // Choisit (ou re-valide) une session quand la liste dispo change
  useEffect(() => {
    if (activeChallenge || shared || !sessions.length) return;
    setSelectedId(prev =>
      prev && sessions.some(s => s.aggregate_id === prev)
        ? prev
        : sessions[Math.floor(Math.random() * sessions.length)].aggregate_id
    );
  }, [sessions, activeChallenge, shared]);

  // Reset complet UNIQUEMENT quand le set change réellement (pas au montage). Le
  // format est épinglé sur PRACTICE_FORMAT, donc basculer PD↔TD dans l'app ne
  // doit pas réinitialiser la session en cours.
  const ctxRef = useRef(activeSet);
  useEffect(() => {
    if (activeSet === ctxRef.current) return;
    ctxRef.current = activeSet;
    setSelectedId(null); setPhase('intro'); setIdx(0); setUserPicks([]); setReveal(null);
    setDeck({}); setBasics({ W: 0, U: 0, B: 0, R: 0, G: 0 }); setAnalysis(null);
  }, [activeSet]);

  const shuffleOpponent = () => {
    if (sessions.length < 2) return;
    haptics.light();
    let next = selectedId;
    while (next === selectedId) next = sessions[Math.floor(Math.random() * sessions.length)].aggregate_id;
    setSelectedId(next);
  };

  const start = () => {
    haptics.medium();
    setIdx(0); setUserPicks([]); setReveal(null); setPhase('drafting');
  };
  const restart = () => {
    setPhase('intro'); setIdx(0); setUserPicks([]); setReveal(null);
    setDeck({}); setBasics({ W: 0, U: 0, B: 0, R: 0, G: 0 }); setAnalysis(null);
  };

  const picks = session?.picks || [];
  const current = picks[idx];

  const advance = useCallback(() => {
    setReveal(null);
    if (idx + 1 >= picks.length) setPhase('recap');
    else setIdx(i => i + 1);
  }, [idx, picks.length]);

  const onPick = (name: string) => {
    if (!current || reveal) return;
    haptics.selection();
    setUserPicks(prev => { const next = [...prev]; next[idx] = name; return next; });
    if (mode === 'coached') setReveal(name);
    else advance();
  };

  // Calculé aussi en phase compare : la comparaison des drafts (accord avec le
  // joueur mythic, qualité des picks) y est affichée face à celle de l'ami.
  const recap = useMemo<Recap | null>(
    () => ((phase === 'recap' || phase === 'compare') && picks.length
      ? computeRecap(picks, userPicks, getWR, pairMap)
      : null),
    [phase, picks, userPicks, getWR, pairMap]
  );

  const meta = session || sessions.find(s => s.aggregate_id === selectedId);

  // -------------------------------------------------------------- build deck
  // Pool de l'utilisateur = les cartes qu'il a réellement prises (multiset).
  const pool = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of userPicks) if (n) m.set(n, (m.get(n) || 0) + 1);
    return [...m.entries()].map(([name, count]) => ({ name, count }));
  }, [userPicks]);

  const includedSpellCount = useMemo(
    () => Object.values(deck).reduce((s, q) => s + q, 0),
    [deck]
  );
  const landCount = useMemo(
    () => COLORS5.reduce((s, c) => s + (basics[c] || 0), 0),
    [basics]
  );
  const deckTotal = includedSpellCount + landCount;

  const goBuild = () => {
    haptics.medium();
    setDeck({});
    setBasics({ W: 0, U: 0, B: 0, R: 0, G: 0 });
    setAnalysis(null);
    setPhase('build');
  };

  // Ajoute une copie (cappé au nombre de copies réellement draftées).
  const addCard = useCallback((name: string) => {
    haptics.selection();
    setDeck((prev) => {
      const max = pool.find((p) => p.name === name)?.count ?? 0;
      const cur = prev[name] || 0;
      if (cur >= max) return prev;
      return { ...prev, [name]: cur + 1 };
    });
  }, [pool]);
  const removeCard = useCallback((name: string) => {
    haptics.light();
    setDeck((prev) => {
      const cur = prev[name] || 0;
      if (cur <= 0) return prev;
      const next = { ...prev };
      if (cur - 1 <= 0) delete next[name]; else next[name] = cur - 1;
      return next;
    });
  }, []);
  const bumpBasic = (c: string, d: number) => {
    haptics.light();
    setBasics((prev) => ({ ...prev, [c]: Math.max(0, (prev[c] || 0) + d) }));
  };
  // Auto lands : manabase déduite des cartes réellement mises dans le deck
  // (pips exigés, CMC, terres non-base et producteurs de mana déjà présents) —
  // et non plus des couleurs de l'archétype du joueur mythic.
  const autoLands = useCallback(() => {
    haptics.medium();
    setBasics(suggestBasicLands(deck, manaMeta).basics);
  }, [deck, manaMeta]);

  const buildUserDeckText = useCallback(() => {
    const lines: string[] = [];
    for (const [name, qty] of Object.entries(deck)) if (qty > 0) lines.push(`${qty} ${name}`);
    for (const c of COLORS5) if (basics[c] > 0) lines.push(`${basics[c]} ${BASIC_OF[c]}`);
    return `Deck\n${lines.join('\n')}`;
  }, [deck, basics]);

  // ----------------------------------------------------------------- défi 1v1
  // Un défi n'est exploitable que si sa séquence de picks colle à celle du pod
  // (même replay, même longueur) — sinon le lien vient d'une version différente.
  // En consultation d'un résultat partagé, "l'ami" est celui que le partageur
  // affrontait (s'il y en avait un) ; sinon c'est l'auteur du défi reçu.
  const friend = (shared ? shared.entrants[1] : activeChallenge?.entrants[0]) ?? null;
  const friendReady = !!friend && picks.length > 0 && friend.pickIdx.length === picks.length;

  const friendPicks = useMemo(
    () => (friendReady && friend
      ? picks.map((p, i) => p.options[friend.pickIdx[i]] ?? p.options[0])
      : []),
    [friendReady, friend, picks]
  );
  const friendRecap = useMemo<Recap | null>(
    () => (friendReady && friendPicks.length ? computeRecap(picks, friendPicks, getWR, pairMap) : null),
    [friendReady, friendPicks, picks, getWR, pairMap]
  );
  // Étiquette courte de l'ami + son pick sur le pack affiché (mode coached).
  const friendLabel = friend?.name?.trim() || 'Your friend';
  const currentFriendPick = friendReady ? friendPicks[idx] ?? null : null;

  const friendDeckText = useCallback(() => {
    if (!friendReady || !friend) return null;
    const qty = new Map<string, number>();
    friendPicks.forEach((name, i) => {
      if (friend.inDeck[i] && name) qty.set(name, (qty.get(name) || 0) + 1);
    });
    const lines = [...qty.entries()].map(([name, q]) => `${q} ${name}`);
    for (const c of COLORS5) if ((friend.basics[c] || 0) > 0) lines.push(`${friend.basics[c]} ${BASIC_OF[c]}`);
    return lines.length ? `Deck\n${lines.join('\n')}` : null;
  }, [friendReady, friend, friendPicks]);

  /** Sérialise le draft + deck du joueur courant pour le lien de partage. */
  const buildMyEntrant = useCallback((name: string): ChallengeEntrant => {
    const remaining = { ...deck };
    const pickIdx: number[] = [];
    const inDeck: boolean[] = [];
    picks.forEach((p, i) => {
      const chosen = userPicks[i] ?? p.options[0];
      pickIdx.push(Math.max(0, p.options.indexOf(chosen)));
      const left = remaining[chosen] || 0;
      if (left > 0) { remaining[chosen] = left - 1; inDeck.push(true); } else inDeck.push(false);
    });
    return { name, pickIdx, inDeck, basics };
  }, [deck, basics, picks, userPicks]);

  const sharePayload = useCallback((name: string): DraftChallenge | null => {
    if (!selectedId) return null;
    // Le résultat embarque aussi l'ami s'il y en a un : le destinataire voit le
    // duel complet, pas seulement le draft du partageur.
    const entrants = [buildMyEntrant(name), ...(friendReady && friend ? [friend] : [])];
    return { set: activeSet, aggregateId: selectedId, mode, entrants };
  }, [activeSet, selectedId, mode, buildMyEntrant, friendReady, friend]);

  const shareUrl = useCallback((name: string) => {
    const payload = sharePayload(name);
    // Un défi ne transporte que le partageur : l'ami doit drafter, pas comparer.
    return payload ? buildChallengeUrl({ ...payload, entrants: payload.entrants.slice(0, 1) }) : '';
  }, [sharePayload]);

  const resultUrl = useCallback((name: string) => {
    const payload = sharePayload(name);
    return payload ? buildResultUrl(payload) : '';
  }, [sharePayload]);

  const runCompare = async () => {
    haptics.medium();
    setAnalyzing(true);
    setAnalysis(null);
    setPhase('compare');
    const skels = skeletons as AnalysisSkeleton[];
    const friendText = friendDeckText();
    try {
      const [you, pro, friendDeck] = await Promise.all([
        analyzeDeckText(activeSet, PRACTICE_FORMAT, buildUserDeckText(), skels),
        session?.cardlist
          ? analyzeDeckText(activeSet, PRACTICE_FORMAT, cardlistToDeckText(session.cardlist), skels)
          : Promise.resolve(null),
        friendText
          ? analyzeDeckText(activeSet, PRACTICE_FORMAT, friendText, skels)
          : Promise.resolve(null),
      ]);
      setAnalysis({ you, pro, friend: friendDeck });
    } catch {
      setAnalysis({ you: null, pro: null, friend: null });
    } finally {
      setAnalyzing(false);
    }
  };
  // ------------------------------------------------ résultat partagé (lecture)
  // Le lien ne transporte que des index : on reconstitue picks, deck et terres
  // à partir du replay, puis on atterrit directement sur l'écran final.
  const hydratedRef = useRef(false);
  const autoAnalysisRef = useRef(false);
  const [sharedMismatch, setSharedMismatch] = useState(false);

  useEffect(() => {
    if (!shared || !sharedOwner || hydratedRef.current || !picks.length) return;
    if (sharedOwner.pickIdx.length !== picks.length) { setSharedMismatch(true); return; }
    hydratedRef.current = true;
    const names = picks.map((p, i) => p.options[sharedOwner.pickIdx[i]] ?? p.options[0]);
    const nextDeck: Record<string, number> = {};
    names.forEach((n, i) => { if (sharedOwner.inDeck[i] && n) nextDeck[n] = (nextDeck[n] || 0) + 1; });
    setUserPicks(names);
    setDeck(nextDeck);
    setBasics({ W: 0, U: 0, B: 0, R: 0, G: 0, ...sharedOwner.basics });
    setPhase('compare');
  }, [shared, sharedOwner, picks]);

  // Scoring lancé une fois l'état reconstitué (runCompare lit deck/basics).
  useEffect(() => {
    if (!viewingShared || phase !== 'compare' || autoAnalysisRef.current) return;
    autoAnalysisRef.current = true;
    runCompare();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewingShared, phase]);

  /** "Draft this pod yourself" : le partageur devient l'adversaire du visiteur. */
  const takeOverSharedPod = () => {
    if (!shared || !sharedOwner) return;
    haptics.medium();
    setLocalChallenge({ ...shared, entrants: [sharedOwner] });
    setMode(shared.mode);
    setShared(null);
    restart();
  };

  const rankLabel = meta?.rank || (meta?.mythic_rank ? `Mythic #${meta.mythic_rank}` : 'Mythic');

  const handleResetToLobby = () => {
    haptics.light();
    setShared(null);
    setLocalChallenge(null);
    setSharedMismatch(false);
    hydratedRef.current = false;
    autoAnalysisRef.current = false;
    onClose?.();
    restart();
  };

  const handleCloseAction = inline ? handleResetToLobby : (onClose ?? (() => {}));

  // -------------------------------------------------------------- shell
  return (
    <motion.div
      className={
        inline
          ? 'fade-in-soft relative flex flex-col flex-1 h-full w-full bg-slate-950 md:rounded-3xl md:border md:border-slate-800/80 overflow-hidden shadow-2xl'
          : 'fade-in-soft fixed inset-0 z-[1100] bg-slate-950 flex flex-col'
      }
    >
      {/* ambient backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-40 w-[36rem] h-[36rem] rounded-full bg-indigo-600/10 blur-[120px]" />
        <div className="absolute -bottom-40 -right-40 w-[36rem] h-[36rem] rounded-full bg-purple-600/10 blur-[120px]" />
      </div>

      {/* header */}
      <div className="relative flex items-center justify-between px-4 md:px-6 py-3 border-b border-slate-800/80 backdrop-blur-sm flex-shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Swords className="text-emerald-400 shrink-0" size={22} />
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm md:text-lg font-black text-white tracking-tight truncate">DRAFT STATS &amp; PRACTICE</h2>
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest truncate">{activeSet || '…'} · {formatLabel}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {phase === 'drafting' && (
            <span className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[10px] font-black uppercase tracking-widest text-slate-400">
              {mode === 'coached' ? <Eye size={12} /> : <EyeOff size={12} />}{mode}
            </span>
          )}
          <button
            type="button"
            onClick={() => { haptics.light(); setShowBlueprints(true); }}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500/15 via-cyan-500/10 to-emerald-500/15 border border-emerald-400/35 text-emerald-200 hover:text-white hover:border-emerald-400/60 hover:from-emerald-500/25 hover:to-emerald-500/20 text-[11px] sm:text-xs font-bold transition-all shadow-[0_0_16px_rgba(16,185,129,0.1)] shrink-0"
          >
            <Compass size={14} className="text-emerald-400 shrink-0" />
            <span className="sm:hidden">Blueprints</span>
            <span className="hidden sm:inline">Draft Formats Blueprints</span>
          </button>
          {inline ? (
            ((phase !== 'intro' && phase !== 'drill') || activeChallenge || shared) && (
              <button
                type="button"
                onClick={handleResetToLobby}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-300 hover:text-white bg-slate-900 hover:bg-slate-800 rounded-lg border border-slate-800 transition-colors"
              >
                <RotateCcw size={13} />
                <span>{activeChallenge || shared ? 'Exit Challenge' : 'Reset'}</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={handleCloseAction}
              aria-label="Close Draft Stats and Practice"
              className="p-2 text-slate-400 hover:text-white bg-slate-900 hover:bg-slate-800 rounded-lg border border-slate-800 transition-colors"
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <AnimatePresence mode="wait">
          {/* ============================================ LOADING / EMPTY */}
          {/* Un résultat partagé reste en "chargement" jusqu'à sa reconstitution :
              sinon l'intro clignote une frame avant le saut vers l'écran final. */}
          {(listLoading || (selectedId && sessionLoading && phase === 'intro')
            || (viewingShared && phase === 'intro' && !sharedMismatch)) ? (
            <motion.div key="loading" className="absolute inset-0 flex flex-col items-center justify-center gap-4">
              <Loader2 className="animate-spin text-indigo-400" size={40} strokeWidth={1.4} />
              <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest animate-pulse">Loading mythic drafts…</p>
            </motion.div>
          ) : (linkPodMissing || sharedMismatch) ? (
            <motion.div key="challenge-missing" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-8">
              <Users size={44} className="text-slate-800" />
              <p className="text-sm font-bold text-slate-400">This shared replay isn't available.</p>
              <p className="text-[11px] text-slate-600 max-w-sm">
                {sharedMismatch
                  ? `That link doesn't match the replay we have for this pod — it was probably shared from a different version. Start a fresh draft instead.`
                  : `The pod behind that link isn't in the database for ${activeSet} — it may have been shared from another set, or the replay is no longer seeded. Start a fresh draft instead.`}
              </p>
              <button
                type="button"
                onClick={handleCloseAction}
                className="mt-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors"
              >
                {inline ? 'Start Fresh Draft' : 'Close'}
              </button>
            </motion.div>
          ) : (!listLoading && sessions.length === 0 && !activeChallenge && !shared) ? (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-8">
              <Crown size={44} className="text-slate-800" />
              <p className="text-sm font-bold text-slate-400">No mythic draft replays yet for this format.</p>
              <p className="text-[11px] text-slate-600 max-w-sm">They are seeded daily by the ETL (the 10 best-ranked Mythic trophy drafts per format).</p>
            </motion.div>

          /* ============================================ KEY PICK SPRINT DRILL */
          ) : phase === 'drill' ? (
            <motion.div key="drill" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0">
              <DraftDrillView
                key={activeSet}
                activeSet={activeSet}
                sessions={sessions}
                initialMode={drillMode}
                onBackToLobby={() => { haptics.light(); setPhase('intro'); }}
              />
            </motion.div>

          /* ============================================ INTRO */
          ) : phase === 'intro' ? (
            <motion.div key="intro" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -16 }}
              className="absolute inset-0 overflow-y-auto flex items-center justify-center p-4 sm:p-6">
              <div className="w-full max-w-lg">
                <div className="relative overflow-hidden rounded-3xl border border-indigo-500/20 bg-gradient-to-b from-slate-900/80 to-slate-950 p-6 md:p-8 shadow-2xl">
                  <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full bg-indigo-600/15 blur-3xl" />
                  <div className="relative text-center">
                    {!friend && (
                      <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/80 p-1 mb-5">
                        <button
                          type="button"
                          onClick={() => { haptics.selection(); setIntroTab('full'); }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                            introTab === 'full'
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Swords size={12} /> Full Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => { haptics.selection(); setIntroTab('sprint'); }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                            introTab === 'sprint'
                              ? 'bg-emerald-600 text-white shadow-sm'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Zap size={12} /> Key Pick Sprint
                        </button>
                      </div>
                    )}

                    {friend && (
                      <div className={`mb-5 rounded-2xl border px-4 py-3 ${friendReady ? 'border-fuchsia-500/40 bg-fuchsia-500/[0.08]' : 'border-amber-500/40 bg-amber-500/[0.08]'}`}>
                        <p className="flex items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-fuchsia-200">
                          <Users size={12} /> Challenge
                        </p>
                        {friendReady ? (
                          <p className="text-[12px] text-slate-300 mt-1.5 leading-relaxed">
                            <strong className="font-black text-white">{friend.name || 'A friend'}</strong> drafted this exact pod and challenged you.
                            Same packs, same {picks.length} picks, {mode} mode — you'll see their picks and their deck once you're done.
                          </p>
                        ) : (
                          <p className="text-[12px] text-amber-200/90 mt-1.5 leading-relaxed">
                            This challenge link doesn't match the replay we have for this pod — you can still draft it, but the comparison with your friend is unavailable.
                          </p>
                        )}
                      </div>
                    )}

                    {(!friend && introTab === 'sprint') ? (
                      <>
                        <div className="flex items-center justify-center gap-1.5">
                          <h3 className="text-2xl md:text-3xl font-black text-white tracking-tight leading-tight">
                            Key Pick Sprint
                          </h3>
                          <Tooltip tapToOpen content={
                            <div className="max-w-[260px] text-[10px] leading-relaxed text-left space-y-1">
                              <p><strong className="text-white">2-minute high-leverage reps:</strong> Skip the routine filler picks and drill up to 10 tough Pack 1 decisions from real Mythic trophy pods.</p>
                              <p>Each reveal compares <strong>your pick</strong>, the <strong>Mythic reference</strong>, raw <strong>GIH WR</strong>, <strong>ALSA</strong>, and <strong>FLEX/NICHE</strong> tags — with no arbitrary right/wrong grade.</p>
                            </div>
                          }>
                            <button type="button" aria-label="About Key Pick Sprint" className="p-0.5 -m-0.5 text-slate-500 hover:text-slate-200 cursor-help shrink-0">
                              <HelpCircle size={16} />
                            </button>
                          </Tooltip>
                        </div>
                        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-400/80 mt-2">
                          10 high-leverage spots · ~2 min
                        </p>
                        <p className="text-[12px] text-slate-400 mt-3 leading-relaxed max-w-sm mx-auto">
                          Practice the hardest Pack 1 decisions from {sessions.length} real Mythic trophy pods, curated to filter out trivial autopicks.
                        </p>

                        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-left">
                          {([
                            {
                              id: 'p1p1' as DrillMode,
                              Icon: Zap,
                              t: 'Tough Openers (P1P1)',
                              d: 'Close Pack 1 Pick 1s — obvious A+ bombs filtered out so every pick is a real decision.',
                            },
                            {
                              id: 'signals' as DrillMode,
                              Icon: Compass,
                              t: 'Read the Signals (P1P5–8)',
                              d: 'See the seat’s first picks, spot late ALSA signals, and weigh staying open vs pivoting.',
                            },
                          ]).map(({ id, Icon, t, d }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => { haptics.selection(); setDrillMode(id); }}
                              className={`p-3.5 rounded-xl border transition-all ${
                                drillMode === id
                                  ? 'bg-emerald-600/20 border-emerald-400/50'
                                  : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                              }`}
                            >
                              <div className={`flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide ${
                                drillMode === id ? 'text-emerald-200' : 'text-slate-300'
                              }`}>
                                <Icon size={13} /> {t}
                              </div>
                              <p className="text-[10px] text-slate-400 mt-1.5 leading-snug">{d}</p>
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => { haptics.medium(); setPhase('drill'); }}
                          className="mt-6 w-full flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white text-sm font-black uppercase tracking-widest shadow-lg shadow-emerald-900/40 transition-all"
                        >
                          <Zap size={16} /> Start Key Pick Sprint
                        </button>
                      </>
                    ) : (
                      <>
                        <h3 className="text-2xl md:text-3xl font-black text-white tracking-tight leading-tight">
                          Draft like a mythic player
                        </h3>
                        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500 mt-2">Trophy decks only</p>
                        <p className="text-[12px] text-slate-400 mt-3 leading-relaxed max-w-sm mx-auto">
                          Replay the exact packs this player faced on their trophy run. Pick blind, then see — card by card — where you matched the player and where you diverged.
                        </p>

                        {meta && (
                          <div className="flex items-center justify-center gap-3 mt-5 text-slate-400">
                            {/* Pas d'icônes de couleur ici : ne pas révéler ce que le joueur a drafté (mode blind). */}
                            <span className="text-[11px] font-bold">{rankLabel}{meta?.wins != null ? ` · ${meta.wins}-${meta.losses ?? 0}` : ''}</span>
                          </div>
                        )}

                        {/* mode toggle — verrouillé sur le mode du défi pour que la
                            comparaison entre les deux amis reste à armes égales. */}
                        <div className="mt-7 grid grid-cols-2 gap-2">
                          {([
                            { id: 'coached' as Mode, Icon: Eye, t: 'Coached', d: "Reveal the player's pick after each choice" },
                            { id: 'blind' as Mode, Icon: EyeOff, t: 'Blind', d: 'Full recap only at the end' },
                          ]).map(({ id, Icon, t, d }) => (
                            <button key={id} disabled={!!friend} onClick={() => { haptics.selection(); setMode(id); }}
                              className={`text-left p-3 rounded-xl border transition-all ${mode === id ? 'bg-indigo-600/20 border-indigo-400/50' : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'} ${friend && mode !== id ? 'opacity-30' : ''} ${friend ? 'cursor-default' : ''}`}>
                              <div className={`flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide ${mode === id ? 'text-indigo-200' : 'text-slate-300'}`}>
                                <Icon size={13} /> {t}
                              </div>
                              <p className="text-[10px] text-slate-500 mt-1 leading-snug">{d}</p>
                            </button>
                          ))}
                        </div>
                        {friend && (
                          <p className="text-[9px] text-slate-600 mt-2 uppercase tracking-widest font-bold">Mode set by the challenge</p>
                        )}

                        <button onClick={start}
                          className="mt-6 w-full flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-sm font-black uppercase tracking-widest shadow-lg shadow-indigo-900/40 transition-all">
                          <Swords size={16} /> {friend ? 'Accept the challenge' : 'Start drafting'}
                        </button>
                        {!friend && (
                          <button onClick={shuffleOpponent} disabled={sessions.length < 2}
                            className="mt-2.5 w-full flex items-center justify-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-slate-300 disabled:opacity-30 transition-colors">
                            <Shuffle size={12} /> Another opponent ({sessions.length} available)
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>

          /* ============================================ DRAFTING */
          ) : phase === 'drafting' && current ? (
            <motion.div key="draft" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="absolute inset-0 flex flex-col">
              {/* progress */}
              <div className="px-4 md:px-6 pt-3 pb-2 flex-shrink-0">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                    Pack {current.pack + 1} · Pick {current.pick + 1}
                  </span>
                  <span className="text-[10px] font-bold text-slate-500">{idx + 1} / {picks.length}</span>
                </div>
                <div className="h-1.5 bg-slate-900 rounded-full overflow-hidden">
                  <motion.div className="h-full bg-gradient-to-r from-indigo-500 to-purple-500"
                    animate={{ width: `${((idx + (reveal ? 1 : 0)) / picks.length) * 100}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} />
                </div>
              </div>

              {/* pool strip */}
              <div className="px-4 md:px-6 flex-shrink-0">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-2">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-600 shrink-0">Pool {userPicks.filter(Boolean).length}</span>
                  {userPicks.filter(Boolean).slice(-18).map((n, i) => (
                    <CardImage key={`${n}-${i}`} src={getCardImage(n)} alt={n}
                      className="h-9 w-[26px] rounded object-cover border border-slate-800 shrink-0" />
                  ))}
                </div>
              </div>

              {/* pack */}
              <div className="flex-1 overflow-y-auto px-4 md:px-6 pb-6">
                <AnimatePresence mode="wait">
                  <motion.div key={idx}
                    initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 28 }}
                    className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-4 lg:grid-cols-6 gap-2 md:gap-3 max-w-6xl mx-auto">
                    {current.options.map((name) => {
                      const isYou = reveal === name;
                      const isPro = !!reveal && name === current.taken;
                      const isFriend = !!reveal && !!currentFriendPick && name === currentFriendPick;
                      const wr = getWR(name);
                      // Une carte peut être prise par plusieurs joueurs : on empile les
                      // étiquettes plutôt que d'en privilégier une seule.
                      const tags = [
                        isYou && { t: 'You', cls: 'bg-indigo-500 text-white' },
                        isFriend && { t: friendLabel, cls: 'bg-fuchsia-500 text-white' },
                        isPro && { t: 'Player', cls: 'bg-amber-500 text-slate-950' },
                      ].filter(Boolean) as { t: string; cls: string }[];
                      return (
                        <CardTile key={name} name={name} disabled={!!reveal}
                          onPick={() => onPick(name)}
                          ring={isYou ? 'you' : isPro ? 'pro' : isFriend ? 'friend' : 'none'}
                          dim={!!reveal && !isYou && !isPro && !isFriend}
                          badge={reveal ? (
                            <>
                              {tags.length > 0 && (
                                <span className="absolute top-1 left-1 flex flex-col items-start gap-0.5">
                                  {tags.map(({ t, cls }) => (
                                    <span key={t} className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wide max-w-[72px] truncate ${cls}`}>{t}</span>
                                  ))}
                                </span>
                              )}
                              {wr != null && (
                                <span className={`absolute bottom-1 right-1 px-1 py-0.5 rounded bg-slate-950/85 text-[8px] font-black ${wrTone(wr)}`}>{wr.toFixed(1)}</span>
                              )}
                            </>
                          ) : undefined}
                        />
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </div>

              {/* coached reveal bar */}
              <AnimatePresence>
                {reveal && (
                  <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                    className="flex-shrink-0 px-4 md:px-6 py-3 border-t border-slate-800 bg-slate-900/90 backdrop-blur">
                    <div className="max-w-3xl mx-auto flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      {reveal === current.taken ? (
                        <span className="flex items-center gap-1.5 text-emerald-300 text-[12px] font-black uppercase tracking-wide"><Check size={16} /> Match!</span>
                      ) : (
                        <span className="flex items-center gap-1.5 text-amber-300 text-[12px] font-black uppercase tracking-wide"><Target size={16} /> The player took <span className="text-white normal-case font-bold">{current.taken}</span></span>
                      )}
                      {currentFriendPick && (
                        <span className="flex items-center gap-1.5 text-fuchsia-300 text-[11px] font-black uppercase tracking-wide">
                          <Users size={14} />
                          {currentFriendPick === reveal
                            ? <>{friendLabel} agreed with you</>
                            : <>{friendLabel} took <span className="text-white normal-case font-bold">{currentFriendPick}</span></>}
                        </span>
                      )}
                      <button onClick={advance}
                        className="ml-auto flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-[11px] font-black uppercase tracking-widest transition-all">
                        {idx + 1 >= picks.length ? 'See results' : 'Next pick'} <ArrowRight size={14} />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

          /* ============================================ RECAP */
          ) : phase === 'recap' && recap ? (
            <RecapView recap={recap} rankLabel={rankLabel}
              friendName={friendReady ? friendLabel : null}
              friendDetails={friendRecap?.details ?? null}
              onRetry={restart} onNew={friend ? null : () => { shuffleOpponent(); restart(); }}
              onBuild={goBuild} onClose={handleCloseAction} />

          /* ============================================ BUILD DECK */
          ) : phase === 'build' ? (
            <BuildView
              cardMeta={cardMeta} pool={pool} deck={deck} basics={basics}
              includedSpellCount={includedSpellCount} landCount={landCount} deckTotal={deckTotal}
              getWR={getWR} onAdd={addCard} onRemove={removeCard} onBump={bumpBasic} onAuto={autoLands}
              onBack={() => setPhase('recap')} onCompare={runCompare}
            />

          /* ============================================ COMPARE DECKS */
          ) : phase === 'compare' ? (
            <CompareView
              analyzing={analyzing} analysis={analysis} rankLabel={rankLabel}
              proDeckAvailable={!!session?.cardlist}
              friendName={friendReady ? (friend?.name || 'Your friend') : null}
              friendRecap={friendRecap} yourRecap={recap}
              canShare={!viewingShared && !!selectedId && picks.length > 0}
              buildShareUrl={shareUrl} buildResultUrl={resultUrl}
              sharedView={viewingShared} youName={viewingShared ? sharedName : 'You'}
              onTakeOver={takeOverSharedPod}
              onBack={() => setPhase('build')} onRetry={restart}
              onNew={friend ? null : () => { shuffleOpponent(); restart(); }} onClose={handleCloseAction}
            />
          ) : null}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {showBlueprints && (
          <DraftFormatsBlueprintPopup
            activeSet={activeSet}
            onClose={() => setShowBlueprints(false)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
};

// ============================================================ RECAP VIEW
const StatBar: React.FC<{ label: string; you: number; pro: number; suffix?: string; youColor: string; decimals?: number }> = ({ label, you, pro, suffix = '', youColor, decimals }) => {
  const max = Math.max(you, pro, 1);
  const d = decimals ?? (suffix === '%' ? 1 : 0);
  return (
    <div>
      <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider mb-1">
        <span className="text-slate-400">{label}</span>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="w-14 text-[9px] font-black text-indigo-300 uppercase">You</span>
          <div className="flex-1 h-2.5 bg-slate-800 rounded-full overflow-hidden">
            <motion.div initial={{ width: 0 }} animate={{ width: `${(you / max) * 100}%` }} transition={{ delay: 0.2, type: 'spring', stiffness: 90, damping: 18 }} className={`h-full rounded-full ${youColor}`} />
          </div>
          <span className="w-12 text-right text-[11px] font-black text-white tabular-nums">{you.toFixed(d)}{suffix}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-[9px] font-black text-amber-300 uppercase">Player</span>
          <div className="flex-1 h-2.5 bg-slate-800 rounded-full overflow-hidden">
            <motion.div initial={{ width: 0 }} animate={{ width: `${(pro / max) * 100}%` }} transition={{ delay: 0.3, type: 'spring', stiffness: 90, damping: 18 }} className="h-full rounded-full bg-gradient-to-r from-amber-400 to-yellow-500" />
          </div>
          <span className="w-12 text-right text-[11px] font-black text-slate-300 tabular-nums">{pro.toFixed(d)}{suffix}</span>
        </div>
      </div>
    </div>
  );
};

/** Une cellule "carte + nom + WR" d'une colonne de la liste pick-par-pick. */
const PickCell: React.FC<{ name: string; wr: number | null; border: string; strong?: boolean }> = ({ name, wr, border, strong }) => (
  <span className="flex items-center gap-1.5 min-w-0 flex-1">
    <CardImage src={getCardImage(name)} alt="" className={`w-6 h-[33px] rounded object-cover border shrink-0 ${border}`} />
    <span className={`text-[11px] truncate ${strong ? 'font-bold text-slate-200' : 'text-slate-400'}`}>{name}</span>
    {wr != null && <span className={`text-[9px] font-black ${wrTone(wr)} shrink-0`}>{wr.toFixed(1)}</span>}
  </span>
);

/**
 * Liste pick par pick. Sans défi : ton pick vs celui du joueur mythic. Avec un
 * défi : trois colonnes (toi / l'ami / le joueur mythic) pour voir d'un coup
 * d'œil qui a divergé et sur quoi.
 */
const PickByPickList: React.FC<{
  details: PickDetail[];
  friendName: string | null;
  friendDetails: PickDetail[] | null;
  /** "You" par défaut ; le nom du partageur en consultation d'un résultat. */
  youName?: string;
}> = ({ details, friendName, friendDetails, youName = 'You' }) => {
  const threeWay = !!friendName && !!friendDetails;
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/40 overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-800 flex items-center gap-1.5">
        <Sparkles size={13} className="text-indigo-400" />
        <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-400">Pick by pick</h4>
      </div>
      {threeWay && (
        <div className="flex items-center gap-2 px-4 py-1.5 border-b border-slate-800/60 bg-slate-950/40 text-[9px] font-black uppercase tracking-widest">
          <span className="w-9 shrink-0" />
          <span className="flex-1 text-indigo-300 truncate">{youName}</span>
          <span className="flex-1 text-fuchsia-300 truncate">{friendName}</span>
          <span className="flex-1 text-amber-300">Player</span>
        </div>
      )}
      <div className="divide-y divide-slate-800/60 max-h-[420px] overflow-y-auto">
        {details.map((d, i) => {
          const friendPick = friendDetails?.[i];
          return (
            <div key={i} className={`flex items-center gap-2 px-4 py-2 ${d.agree ? '' : 'bg-amber-500/[0.03]'}`}>
              <span className="w-9 text-[9px] font-black text-slate-600 tabular-nums shrink-0">P{d.pack + 1}P{d.pick + 1}</span>
              {threeWay && friendPick ? (
                <>
                  <PickCell name={d.your} wr={d.yourWr} border="border-indigo-500/40" />
                  <PickCell name={friendPick.your} wr={friendPick.yourWr} border="border-fuchsia-500/40"
                    strong={friendPick.your === d.pro} />
                  <PickCell name={d.pro} wr={d.proWr} border="border-amber-500/40" strong />
                </>
              ) : d.agree ? (
                <span className="flex items-center gap-1.5 flex-1 min-w-0">
                  <Check size={14} className="text-emerald-400 shrink-0" />
                  <CardImage src={getCardImage(d.your)} alt="" className="w-6 h-[33px] rounded object-cover border border-slate-800 shrink-0" />
                  <span className="text-[11px] font-bold text-slate-300 truncate">{d.your}</span>
                </span>
              ) : (
                <span className="flex items-center gap-2 flex-1 min-w-0">
                  <PickCell name={d.your} wr={d.yourWr} border="border-indigo-500/40" />
                  <ChevronRight size={12} className="text-slate-700 shrink-0" />
                  <PickCell name={d.pro} wr={d.proWr} border="border-amber-500/40" strong />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const RecapView: React.FC<{
  recap: Recap; rankLabel: string;
  friendName: string | null; friendDetails: PickDetail[] | null;
  onRetry: () => void; onNew: (() => void) | null; onBuild: () => void; onClose: () => void;
}> = ({ recap, rankLabel, friendName, friendDetails, onRetry, onNew, onBuild, onClose }) => {
  const { grade } = recap;
  return (
    <motion.div key="recap" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      className="absolute inset-0 overflow-y-auto">
      <div className="max-w-3xl mx-auto px-4 md:px-6 py-8 space-y-6">
        {/* grade hero */}
        <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-b from-slate-900/80 to-slate-950 p-7 text-center">
          <div className={`pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl bg-gradient-to-r ${grade.ring} opacity-20`} />
          <p className="relative text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">vs {rankLabel}</p>
          <motion.div initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16 }}
            className={`relative mx-auto w-28 h-28 rounded-full grid place-items-center bg-gradient-to-br ${grade.ring} shadow-2xl`}>
            <div className="flex flex-col items-center leading-none text-slate-950">
              <span className="text-4xl font-black tabular-nums">
                {Math.round(recap.agreement * 100)}<span className="text-2xl">%</span>
              </span>
              <span className="mt-1 text-[8px] font-black uppercase tracking-widest opacity-70">Similarity</span>
            </div>
          </motion.div>
          <p className={`relative mt-4 text-lg font-black ${grade.color}`}>{grade.label}</p>
          <p className="relative mt-1 text-[10px] text-slate-600 max-w-xs mx-auto leading-relaxed">
            Share of picks you made the same way — not a verdict on your draft. Mythic players miss picks too, and some seats have more than one good route.
          </p>
          <div className="relative mt-4 flex items-center justify-center gap-6">
            <div>
              <p className="text-3xl font-black text-white tabular-nums">{recap.matches}<span className="text-slate-600 text-lg">/{recap.n}</span></p>
              <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Same picks</p>
            </div>
            {recap.earlyTotal > 0 && (
              <>
                <div className="w-px h-10 bg-slate-800" />
                <div>
                  <p className="text-3xl font-black text-white tabular-nums">{Math.round((recap.earlyMatches / recap.earlyTotal) * 100)}%</p>
                  <p className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Early picks</p>
                </div>
              </>
            )}
          </div>
        </div>

        {/* comparison */}
        {((recap.userAvgWr != null && recap.proAvgWr != null) || recap.synergyAvailable) && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 space-y-4">
            <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5"><TrendingUp size={13} className="text-indigo-400" /> You vs the player</h4>
            {recap.userAvgWr != null && recap.proAvgWr != null && (
              <StatBar label="Avg win rate of your picks" you={recap.userAvgWr} pro={recap.proAvgWr} suffix="%" youColor="bg-gradient-to-r from-indigo-500 to-purple-500" />
            )}
            {recap.userQuality != null && recap.proQuality != null && (
              <StatBar label="How often you took the best-WR card available" you={recap.userQuality * 100} pro={recap.proQuality * 100} suffix="%" youColor="bg-gradient-to-r from-indigo-500 to-purple-500" />
            )}
            {recap.synergyAvailable && (
              <StatBar label="Synergy between your picks (lift / card)" you={recap.userSynergy} pro={recap.proSynergy} decimals={1} youColor="bg-gradient-to-r from-fuchsia-500 to-pink-500" />
            )}
            <p className="text-[10px] text-slate-600 leading-snug">
              <span className="text-slate-400 font-bold">Win rate</span> = raw card power. <span className="text-slate-400 font-bold">Synergy</span> = how often your cards appear together in trophy decks — your pool's cohesion.
            </p>
          </div>
        )}

        {/* pick-by-pick */}
        <PickByPickList details={recap.details} friendName={friendName} friendDetails={friendDetails} />

        {/* next step : build deck */}
        <button onClick={onBuild}
          className="group w-full flex items-center justify-between gap-3 px-6 py-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white shadow-lg shadow-indigo-900/40 transition-all">
          <span className="flex items-center gap-2.5 text-left">
            <Layers size={18} />
            <span>
              <span className="block text-sm font-black uppercase tracking-widest">Now build your deck</span>
              <span className="block text-[10px] text-indigo-200 font-bold normal-case tracking-normal">Different picks, but is your deck just as good?</span>
            </span>
          </span>
          <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
        </button>

        {/* secondary actions */}
        <div className="flex flex-col sm:flex-row gap-3 pb-4">
          <button onClick={onRetry} className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-black uppercase tracking-widest transition-colors">
            <RotateCcw size={14} /> Redraft this pod
          </button>
          {onNew && (
            <button onClick={onNew} className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-black uppercase tracking-widest transition-colors">
              <Shuffle size={14} /> New opponent
            </button>
          )}
          <button onClick={onClose} className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
            Done
          </button>
        </div>
      </div>
    </motion.div>
  );
};

// ============================================================ BUILD VIEW
type SortKey = 'color' | 'cmc' | 'type';
const BuildView: React.FC<{
  cardMeta: Record<string, DraftCardMeta>;
  pool: { name: string; count: number }[];
  deck: Record<string, number>;
  basics: Record<string, number>;
  includedSpellCount: number; landCount: number; deckTotal: number;
  getWR: (n: string) => number | null;
  onAdd: (name: string) => void;
  onRemove: (name: string) => void;
  onBump: (c: string, d: number) => void;
  onAuto: () => void;
  onBack: () => void;
  onCompare: () => void;
}> = ({ cardMeta, pool, deck, basics, includedSpellCount, landCount, deckTotal, getWR, onAdd, onRemove, onBump, onAuto, onBack, onCompare }) => {
  const isMobile = useIsMobile();
  const [dragOver, setDragOver] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('color');
  const onTarget = deckTotal === 40;

  // Rang couleur : mono WUBRG (0-4), or/multicolore (5), incolore/terrain (6)
  const rankColor = (n: string) => {
    const cs = (cardMeta[n]?.colors || '').replace(/[^WUBRG]/g, '');
    if (!cs) return 6;
    if (cs.length > 1) return 5;
    return 'WUBRG'.indexOf(cs[0]);
  };
  const cmcOf = (n: string) => cardMeta[n]?.cmc ?? 99;
  const isCre = (n: string) => cardMeta[n]?.isCreature ?? false;
  const cmp = (na: string, nb: string) => {
    if (sortKey === 'cmc') return cmcOf(na) - cmcOf(nb) || rankColor(na) - rankColor(nb) || na.localeCompare(nb);
    if (sortKey === 'type') return (isCre(na) ? 0 : 1) - (isCre(nb) ? 0 : 1) || cmcOf(na) - cmcOf(nb) || na.localeCompare(nb);
    return rankColor(na) - rankColor(nb) || cmcOf(na) - cmcOf(nb) || na.localeCompare(nb);
  };

  const sortedPool = [...pool].sort((a, b) => cmp(a.name, b.name));
  const deckEntries = pool
    .filter((p) => (deck[p.name] || 0) > 0)
    .map((p) => ({ name: p.name, qty: deck[p.name] }))
    .sort((a, b) => cmp(a.name, b.name));

  return (
    <motion.div key="build" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      className="absolute inset-0 flex flex-col">
      {/* counter strip */}
      <div className="flex-shrink-0 px-4 md:px-6 pt-3 pb-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Layers size={16} className="text-indigo-400 shrink-0" />
            <span className="text-[11px] font-black uppercase tracking-widest text-slate-300 truncate">Build your deck</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-bold shrink-0">
            <span className="text-slate-400">{includedSpellCount} <span className="text-slate-600">spells</span></span>
            <span className="text-slate-400">{landCount} <span className="text-slate-600">lands</span></span>
            <span className={`tabular-nums font-black ${onTarget ? 'text-emerald-300' : 'text-amber-300'}`}>{deckTotal}/40</span>
          </div>
        </div>
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Sort</span>
          <div className="flex items-center rounded-lg bg-slate-900 border border-slate-800 overflow-hidden text-[9px] font-black uppercase tracking-widest">
            {([['color', 'Color'], ['cmc', 'CMC'], ['type', 'Type']] as [SortKey, string][]).map(([k, label]) => (
              <button key={k} onClick={() => setSortKey(k)}
                className={`px-2.5 py-1.5 transition-colors ${sortKey === k ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>
          <span className="ml-auto text-[10px] text-slate-600 hidden sm:block">
            {isMobile ? 'Tap to add' : 'Double-click or drag to add · click deck card to remove'}
          </span>
        </div>
      </div>

      {/* pool (2/3) + deck (1/3), stacked on mobile */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-3 px-4 md:px-6 overflow-y-auto md:overflow-hidden pb-3">
        {/* POOL */}
        <div className="md:w-2/3 md:min-h-0 md:overflow-y-auto">
          <p className="text-[9px] font-black uppercase tracking-widest text-slate-600 mb-1.5 md:sticky md:top-0 md:bg-slate-950 md:py-1 z-10">Your pool</p>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2">
            {sortedPool.map((p) => {
              const inDeck = deck[p.name] || 0;
              const remaining = p.count - inDeck;
              const used = remaining <= 0;
              const wr = getWR(p.name);
              return (
                <div
                  key={p.name}
                  draggable={!used}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', p.name)}
                  onClick={isMobile ? () => onAdd(p.name) : undefined}
                  onDoubleClick={!isMobile ? () => onAdd(p.name) : undefined}
                  className={`group relative rounded-lg overflow-hidden border bg-black aspect-[63/88] select-none transition-transform ${
                    used ? 'border-slate-800 opacity-35 saturate-50 cursor-default' : 'border-slate-700/70 hover:border-indigo-400/60 hover:-translate-y-0.5 cursor-pointer'
                  }`}
                >
                  <CardImage src={getCardImage(p.name)} alt={p.name} draggable={false} className="w-full h-full object-cover pointer-events-none" />
                  {/* copies remaining vs drafted */}
                  {p.count > 1 && (
                    <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-slate-950/85 text-[8px] font-black text-slate-200">{remaining}/{p.count}</span>
                  )}
                  {inDeck > 0 && (
                    <span className="absolute top-1 right-1 w-4 h-4 grid place-items-center rounded-full bg-indigo-500 text-white text-[8px] font-black">{inDeck}</span>
                  )}
                  {wr != null && (
                    <span className={`absolute bottom-1 right-1 px-1 py-0.5 rounded bg-slate-950/85 text-[8px] font-black ${wrTone(wr)}`}>{wr.toFixed(1)}</span>
                  )}
                  {!used && !isMobile && (
                    <div className="absolute inset-0 opacity-0 group-hover:opacity-100 bg-gradient-to-t from-indigo-600/40 to-transparent transition-opacity grid place-items-center">
                      <Plus size={18} className="text-white drop-shadow" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* DECK */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); const n = e.dataTransfer.getData('text/plain'); if (n) onAdd(n); }}
          className={`md:w-1/3 md:min-h-0 md:overflow-y-auto rounded-xl border ${dragOver ? 'border-indigo-400 bg-indigo-500/[0.07]' : 'border-slate-800 bg-slate-900/40'} transition-colors`}
        >
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 md:sticky md:top-0 bg-slate-900/80 backdrop-blur z-10">
            <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Your deck</span>
            <span className={`text-[11px] font-black tabular-nums ${onTarget ? 'text-emerald-300' : 'text-amber-300'}`}>{deckTotal}/40</span>
          </div>

          {deckEntries.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-[11px] text-slate-600">{isMobile ? 'Tap pool cards to add them here.' : 'Double-click or drop pool cards here.'}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/60">
              {deckEntries.map((d) => {
                const wr = getWR(d.name);
                return (
                  <button key={d.name} onClick={() => onRemove(d.name)}
                    className="group/row flex items-center gap-2 w-full px-2.5 py-1.5 hover:bg-rose-500/[0.06] transition-colors text-left">
                    <span className="w-5 text-center text-[11px] font-black text-indigo-300 tabular-nums shrink-0">{d.qty}</span>
                    <CardImage src={getCardImage(d.name)} alt="" className="w-6 h-[33px] rounded object-cover border border-slate-800 shrink-0" />
                    <span className="text-[11px] font-bold text-slate-300 truncate flex-1">{d.name}</span>
                    {wr != null && <span className={`text-[9px] font-black shrink-0 ${wrTone(wr)}`}>{wr.toFixed(1)}</span>}
                    <Minus size={13} className="text-slate-600 group-hover/row:text-rose-300 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}

          {/* basics */}
          <div className="px-2.5 py-2 border-t border-slate-800">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Lands</span>
              <button onClick={onAuto} className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[9px] font-black uppercase tracking-widest text-slate-300">
                <Wand2 size={11} /> Auto
              </button>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {COLORS5.map((c) => (
                <div key={c} className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-slate-950 border border-slate-800">
                  <ManaIcons colors={c} size="sm" />
                  <button onClick={() => onBump(c, -1)} className="p-0.5 text-slate-400 hover:text-white"><Minus size={11} /></button>
                  <span className="w-3.5 text-center text-[11px] font-black text-white tabular-nums">{basics[c]}</span>
                  <button onClick={() => onBump(c, 1)} className="p-0.5 text-slate-400 hover:text-white"><Plus size={11} /></button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* actions */}
      <div className="flex-shrink-0 border-t border-slate-800 bg-slate-900/90 backdrop-blur px-4 md:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center gap-3">
          <button onClick={onBack} className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
            <ChevronLeft size={14} /> Back
          </button>
          <button onClick={onCompare} disabled={includedSpellCount === 0}
            className="ml-auto flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 disabled:opacity-40 text-white text-[11px] font-black uppercase tracking-widest transition-all">
            <Swords size={14} /> Compare to player's deck
          </button>
        </div>
      </div>
    </motion.div>
  );
};

// ============================================================ COMPARE VIEW
const scoreTone = (s: number) => (s >= 72 ? 'text-emerald-300' : s >= 55 ? 'text-sky-300' : 'text-amber-300');
// Teinte de l'arc (stroke SVG) : même palette que le texte, en plus saturé.
const scoreStroke = (s: number) => (s >= 72 ? '#34d399' : s >= 55 ? '#38bdf8' : '#fbbf24');
const scoreBand = (s: number) => (s >= 72 ? 'Trophy-grade' : s >= 55 ? 'Solid' : 'Needs work');

/**
 * Score global en anneau de progression : la jauge porte l'information (score
 * sur 100) au lieu d'un disque dégradé purement décoratif.
 */
const ScoreDial: React.FC<{ score: number }> = ({ score }) => {
  const R = 42;
  const C = 2 * Math.PI * R;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className="relative w-[104px] h-[104px]">
      <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#1e293b" strokeWidth="6" />
        <motion.circle
          cx="50" cy="50" r={R} fill="none"
          stroke={scoreStroke(score)} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={C}
          initial={{ strokeDashoffset: C }}
          animate={{ strokeDashoffset: C * (1 - pct) }}
          transition={{ delay: 0.15, type: 'spring', stiffness: 60, damping: 18 }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-[32px] leading-none font-black tabular-nums ${scoreTone(score)}`}>{score}</span>
        <span className="text-[8px] font-bold uppercase tracking-widest text-slate-600 mt-1">/ 100</span>
      </div>
    </div>
  );
};

/**
 * Bulle d'aide compacte : survol au desktop, appui long au mobile (Tooltip
 * gère les deux). Largeur bornée pour rester lisible sur petit écran.
 */
const HelpDot: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <Tooltip content={
    <div className="max-w-[230px] text-left">
      <p className="text-[10px] font-black uppercase tracking-widest text-indigo-300 mb-1">{title}</p>
      <div className="text-[10px] text-slate-300 leading-relaxed space-y-1">{children}</div>
    </div>
  }>
    <span className="w-3.5 h-3.5 grid place-items-center rounded-full border border-slate-600 text-slate-500 text-[8px] font-black cursor-help hover:border-indigo-400 hover:text-indigo-300 transition-colors">
      ?
    </span>
  </Tooltip>
);

const MetricRow: React.FC<{ label: string; value: string; pct: number; tone?: string; help?: React.ReactNode; helpTitle?: string }> = ({ label, value, pct, tone, help, helpTitle }) => (
  <div>
    <div className="flex items-center justify-between text-[10px] mb-1 gap-2">
      <div className="flex items-center gap-1 min-w-0">
        <span className="text-slate-500 font-bold truncate">{label}</span>
        {help && <HelpDot title={helpTitle || label}>{help}</HelpDot>}
      </div>
      <span className={`font-black tabular-nums shrink-0 ${tone || 'text-slate-300'}`}>{value}</span>
    </div>
    <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
      <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  </div>
);

const DeckScoreCard: React.FC<{ title: string; accent: string; analysis: DeckAnalysisResult | null; score: DeckScore | null }> = ({ title, accent, analysis, score }) => {
  if (!analysis || !score) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 flex flex-col items-center justify-center text-center min-h-[260px]">
        <p className={`text-[10px] font-black uppercase tracking-widest ${accent} mb-2`}>{title}</p>
        <p className="text-[11px] text-slate-600">Deck unavailable for this replay.</p>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <p className={`text-[10px] font-black uppercase tracking-widest ${accent}`}>{title}</p>
        <p className="text-[9px] font-bold text-slate-500 truncate max-w-[55%] text-right">{analysis.matchedArchetype}</p>
      </div>
      <div className="flex flex-col items-center justify-center gap-1">
        <ScoreDial score={score.score} />
        <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-slate-500">
          <span className={scoreTone(score.score)}>{scoreBand(score.score)}</span>
          <span className="text-slate-700">·</span>
          Deck score
          <HelpDot title="Deck score /100">
            <p>Weighted blend of the four metrics below, scored against the trophy-deck skeleton of <strong className="text-slate-200">{analysis.matchedArchetype}</strong>:</p>
            <p className="text-slate-400">
              50% card power · 25% core coverage · 15% creature balance · 10% curve fit
            </p>
            <p className="text-slate-500">Same engine as “Test my deck”. 55+ is a solid deck, 72+ is trophy-grade.</p>
          </HelpDot>
        </div>
      </div>
      <div className="space-y-2.5">
        <MetricRow label="Avg win rate" value={score.avgWr != null ? `${score.avgWr.toFixed(1)}%` : '—'} pct={score.avgWr != null ? (score.avgWr - 50) * 10 : 0} tone={scoreTone(score.score)}
          helpTitle="Avg win rate · 50%"
          help={<>
            <p>Average 17Lands GIH win rate of your non-land cards, read inside your archetype when available, global otherwise.</p>
            <p className="text-slate-400">Scaled 50% → 0 and 60% → 100 before weighting. Raw card power, synergies excluded.</p>
          </>} />
        <MetricRow label="Curve fit" value={`${Math.round(score.curveFit * 100)}%`} pct={score.curveFit * 100}
          helpTitle="Curve fit · 10%"
          help={<>
            <p>How close your mana curve is to the average curve of trophy decks in this archetype.</p>
            <p className="text-slate-400">Sum of the gaps slot by slot: 0 card off = 100%, 12 cards off or more = 0%.</p>
          </>} />
        <MetricRow label="Creature balance" value={`${Math.round(score.creatureFit * 100)}%`} pct={score.creatureFit * 100}
          helpTitle="Creature balance · 15%"
          help={<>
            <p>Gap between your creature count and the trophy-deck average for this archetype.</p>
            <p className="text-slate-400">Same count = 100%, 6 creatures off or more = 0%. Too few bodies loses on board, too many gives up interaction.</p>
          </>} />
        <MetricRow label="Core coverage" value={score.coreTotal > 0 ? `${score.corePresent}/${score.coreTotal}` : '—'} pct={(score.coreCoverage ?? 0) * 100}
          helpTitle="Core coverage · 25%"
          help={<>
            <p>Share of the archetype's core cards you actually play — the cards present in most trophy decks of this colour pair.</p>
            <p className="text-slate-400">Missing them isn't fatal, but each one is a payoff your deck gives up.</p>
          </>} />
      </div>
    </div>
  );
};

// Rendu visuel d'un deck en colonnes de courbe de mana (réutilise CmcStack).
const DeckBoard: React.FC<{ title: string; accent: string; analysis: DeckAnalysisResult }> = ({ title, accent, analysis }) => {
  const metaByName = analysis.metaByName || {};
  const { stacks, lands } = useMemo(() => {
    const stacks: Record<number, SkeletonCard[]> = {};
    for (let c = 0; c <= 7; c += 1) stacks[c] = [];
    const lands: SkeletonCard[] = [];
    for (const card of analysis.mainCards || []) {
      const meta = metaByName[card.name];
      const mk = (cmc: number): SkeletonCard => ({ name: card.name, cmc, type: meta?.type || '', cost: meta?.cost || '', rarity: meta?.rarity || '' });
      const isLand = isLandCard(card.name, metaByName);
      for (let i = 0; i < card.qty; i += 1) {
        if (isLand) lands.push(mk(0));
        else { const cmc = Math.max(0, Math.min(7, Math.round(Number(meta?.cmc ?? 0)))); stacks[cmc].push(mk(cmc)); }
      }
    }
    return { stacks, lands };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis]);

  const maxCmc = Math.max(5, ...Object.keys(stacks).map(Number).filter((c) => stacks[c].length > 0));
  const cmcRange = Array.from({ length: maxCmc + 1 }, (_, i) => i);
  const total = (analysis.mainCards || []).reduce((s, c) => s + c.qty, 0);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-3">
      <div className="flex items-center justify-between mb-2 px-1">
        <p className={`text-[10px] font-black uppercase tracking-widest ${accent}`}>{title}</p>
        <p className="text-[9px] font-bold text-slate-500 truncate ml-2">{analysis.matchedArchetype} · {total} cards</p>
      </div>
      <div className="overflow-x-auto no-scrollbar">
        <div className="flex flex-nowrap items-start gap-0 md:gap-1 min-w-[620px] [&>div]:flex-1 [&>div]:min-w-0 [&>div]:w-auto">
          {cmcRange.map((cmc) => (
            <CmcStack key={cmc} cmc={cmc} cards={stacks[cmc]} onCardSelect={() => {}} />
          ))}
          {lands.length > 0 && (
            <CmcStack cmc={0} label={<span className="text-[11px] uppercase tracking-wide">Lands</span>} cards={lands} onCardSelect={() => {}} />
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Une métrique du duel sur trois colonnes : toi / l'ami / le joueur mythic.
 * Le meilleur des deux amis est surligné ; le pro sert de référence (il n'est
 * pas « battu », c'est l'étalon du format).
 */
const DuelRow: React.FC<{
  label: string; you: number; friend: number; pro?: number | null;
  suffix?: string; decimals?: number;
}> = ({ label, you, friend, pro, suffix = '', decimals }) => {
  const d = decimals ?? (suffix === '%' ? 1 : 0);
  const youWins = you > friend + 1e-9;
  const friendWins = friend > you + 1e-9;
  const fmt = (v: number) => `${v.toFixed(d)}${suffix}`;
  return (
    <div className="flex items-center gap-2">
      <span className="flex-1 text-[11px] text-slate-400 leading-snug">{label}</span>
      <span className={`w-16 text-right text-[12px] font-black tabular-nums ${youWins ? 'text-emerald-300' : 'text-slate-300'}`}>{fmt(you)}</span>
      <span className={`w-16 text-right text-[12px] font-black tabular-nums ${friendWins ? 'text-emerald-300' : 'text-slate-300'}`}>{fmt(friend)}</span>
      <span className="w-16 text-right text-[12px] font-black tabular-nums text-amber-300/80">
        {pro != null ? fmt(pro) : '—'}
      </span>
    </div>
  );
};

/**
 * Génère et copie les deux liens de partage (Web Share sur mobile si dispo) :
 * le défi (l'ami redrafte le pod) et le résultat (l'ami atterrit sur l'écran
 * final, picks et decks déjà reconstitués).
 */
type ShareKind = 'challenge' | 'result';

const ShareCard: React.FC<{
  buildShareUrl: (name: string) => string;
  buildResultUrl: (name: string) => string;
}> = ({ buildShareUrl, buildResultUrl }) => {
  const [name, setName] = useLocalStorage<string>('limitless-draft-name', '');
  const [done, setDone] = useState<ShareKind | null>(null);
  const [failed, setFailed] = useState(false);
  const [link, setLink] = useState('');

  const share = async (kind: ShareKind) => {
    haptics.medium();
    const who = name.trim() || 'A friend';
    const url = kind === 'challenge' ? buildShareUrl(who) : buildResultUrl(who);
    setDone(null);
    if (!url) { setFailed(true); return; }
    setLink(url);
    const payload = kind === 'challenge'
      ? { title: 'Draft Practice challenge', text: 'Same packs, same picks — beat my deck.' }
      : { title: 'My Draft Practice result', text: 'Here is how my draft of this pod turned out.' };
    try {
      if (navigator.share) {
        await navigator.share({ ...payload, url });
      } else {
        await navigator.clipboard.writeText(url);
      }
      setFailed(false);
      setDone(kind);
    } catch {
      // Partage annulé ou clipboard refusé : on affiche le lien à copier à la main.
      setFailed(true);
    }
  };

  return (
    <div className="rounded-2xl border border-indigo-500/25 bg-indigo-500/[0.06] p-5">
      <h4 className="text-[10px] font-black uppercase tracking-widest text-indigo-200 flex items-center gap-1.5">
        <Share2 size={13} /> Share this draft
      </h4>
      <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
        Everything travels in the link — nothing is stored.
      </p>
      <input
        value={name}
        onChange={(e) => { setName(e.target.value.slice(0, 24)); setDone(null); setFailed(false); }}
        placeholder="Your name"
        className="w-full mt-3 px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-[12px] text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500/60"
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
        <button onClick={() => share('challenge')}
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-[11px] font-black uppercase tracking-widest transition-all">
          {done === 'challenge' ? <><Check size={14} /> Link copied</> : <><Swords size={14} /> Challenge a friend</>}
        </button>
        <button onClick={() => share('result')}
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-[11px] font-black uppercase tracking-widest transition-all">
          {done === 'result' ? <><Check size={14} /> Link copied</> : <><Share2 size={14} /> Share result</>}
        </button>
      </div>
      <p className="text-[10px] text-slate-500 mt-2.5 leading-relaxed">
        <span className="font-bold text-indigo-300">Challenge</span> — they redraft the same pod blind, then compare with you.{' '}
        <span className="font-bold text-emerald-300">Result</span> — they land straight on this final screen: your picks, your deck and the player's.
      </p>
      {failed && link && (
        <div className="mt-3">
          <p className="text-[10px] font-bold uppercase tracking-widest text-amber-300 mb-1">Copy this link manually</p>
          <textarea readOnly value={link} rows={2}
            onClick={(e) => (e.target as HTMLTextAreaElement).select()}
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-[10px] text-slate-400 font-mono break-all" />
        </div>
      )}
    </div>
  );
};

const CompareView: React.FC<{
  analyzing: boolean;
  analysis: DeckAnalyses | null;
  rankLabel: string;
  proDeckAvailable: boolean;
  /** Nom de l'ami quand un défi est en cours et exploitable, sinon null. */
  friendName: string | null;
  friendRecap: Recap | null;
  yourRecap: Recap | null;
  canShare: boolean;
  buildShareUrl: (name: string) => string;
  buildResultUrl: (name: string) => string;
  /** Consultation d'un résultat partagé : lecture seule, "You" devient un nom. */
  sharedView?: boolean;
  youName?: string;
  onTakeOver?: () => void;
  onBack: () => void; onRetry: () => void; onNew: (() => void) | null; onClose: () => void;
}> = ({ analyzing, analysis, rankLabel, proDeckAvailable, friendName, friendRecap, yourRecap, canShare, buildShareUrl, buildResultUrl, sharedView = false, youName = 'You', onTakeOver, onBack, onRetry, onNew, onClose }) => {
  const [showDecks, setShowDecks] = useState(false);
  const youScore = analysis?.you ? scoreDeckAnalysis(analysis.you) : null;
  const proScore = analysis?.pro ? scoreDeckAnalysis(analysis.pro) : null;
  const friendScore = analysis?.friend ? scoreDeckAnalysis(analysis.friend) : null;

  // Pas de verdict en mode défi (les trois scores et le duel parlent d'eux-mêmes)
  // ni en lecture d'un résultat partagé (il s'adresserait au mauvais joueur).
  const verdict = (() => {
    if (!youScore || friendName || sharedView) return null;
    if (!proScore) return { t: 'Your deck is locked in', d: "We couldn't score the player's deck for this replay — but yours holds up on its own.", tone: 'text-sky-300' };
    const diff = youScore.score - proScore.score;
    if (diff >= 3) return { t: 'Different path, better deck', d: 'You drafted differently from the player — and your deck scores higher. Trusting your read paid off.', tone: 'text-emerald-300' };
    if (diff >= -3) return { t: 'Neck and neck', d: 'A different draft, yet a deck just as strong. Several roads lead to a trophy.', tone: 'text-sky-300' };
    return { t: 'The player edged it', d: 'Their deck scores higher this time — study where their picks built more synergy.', tone: 'text-amber-300' };
  })();

  return (
    <motion.div key="compare" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      className="absolute inset-0 overflow-y-auto">
      <div className="px-4 md:px-6 py-8 space-y-6">
        {/* Bloc étroit : titre + verdict + scores */}
        <div className="max-w-3xl mx-auto space-y-6">
          {sharedView && (
            <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-black uppercase tracking-widest text-emerald-200 flex items-center gap-1.5">
                  <Share2 size={13} /> Shared result
                </p>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  <strong className="font-black text-white">{youName}</strong> drafted this pod and shared the outcome. Same packs are waiting for you.
                </p>
              </div>
              {onTakeOver && (
                <button onClick={onTakeOver}
                  className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-[11px] font-black uppercase tracking-widest transition-all flex-shrink-0">
                  <Swords size={14} /> Draft this pod
                </button>
              )}
            </div>
          )}

          <div className="text-center">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Deck comparison</p>
            <h3 className="text-xl md:text-2xl font-black text-white tracking-tight mt-1">
              {sharedView
                ? (friendName ? `${youName} vs ${friendName}` : `${youName}'s deck vs ${rankLabel}`)
                : (friendName ? `Your deck vs ${friendName}` : `Your deck vs ${rankLabel}`)}
            </h3>
            <p className="text-[10px] text-slate-600 mt-1">Same engine as “Test my deck” — scored against trophy-deck skeletons.</p>
          </div>

          {analyzing ? (
            <div className="flex flex-col items-center justify-center gap-4 py-20">
              <Loader2 className="animate-spin text-indigo-400" size={36} />
              <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest animate-pulse">Scoring both decks…</p>
            </div>
          ) : (
            <>
              {verdict && (
                <div className="rounded-2xl border border-slate-800 bg-gradient-to-b from-slate-900/80 to-slate-950 p-5 text-center">
                  <p className={`text-lg font-black ${verdict.tone}`}>{verdict.t}</p>
                  <p className="text-[12px] text-slate-400 mt-1.5 leading-relaxed max-w-md mx-auto">{verdict.d}</p>
                </div>
              )}

              <div className={`grid grid-cols-1 gap-3 ${friendName ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                <DeckScoreCard title={youName} accent="text-indigo-300" analysis={analysis?.you ?? null} score={youScore} />
                {friendName && (
                  <DeckScoreCard title={friendName} accent="text-fuchsia-300" analysis={analysis?.friend ?? null} score={friendScore} />
                )}
                <DeckScoreCard title="Player" accent="text-amber-300" analysis={analysis?.pro ?? null} score={proScore} />
              </div>

              {/* Duel des drafts : mêmes packs, trois lectures différentes. */}
              {friendName && yourRecap && friendRecap && (
                <div className="rounded-2xl border border-fuchsia-500/25 bg-fuchsia-500/[0.05] p-5 space-y-3">
                  <h4 className="text-[10px] font-black uppercase tracking-widest text-fuchsia-200 flex items-center gap-1.5">
                    <Users size={13} /> Draft duel · {sharedView ? youName : 'you'} vs {friendName}
                  </h4>
                  <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest pb-1 border-b border-slate-800/60">
                    <span className="flex-1" />
                    <span className="w-16 text-right text-indigo-300 truncate">{youName}</span>
                    <span className="w-16 text-right text-fuchsia-300 truncate">{friendName}</span>
                    <span className="w-16 text-right text-amber-300/80">Player</span>
                  </div>
                  {/* Colonne "Player" vide ici : l'accord du joueur mythic avec
                      lui-même vaut 100% par construction, l'afficher n'apprend rien. */}
                  <DuelRow label="Agreement with the mythic player" you={yourRecap.agreement * 100} friend={friendRecap.agreement * 100} suffix="%" />
                  {yourRecap.userQuality != null && friendRecap.userQuality != null && (
                    <DuelRow label="Took the best-WR card available" you={yourRecap.userQuality * 100} friend={friendRecap.userQuality * 100}
                      pro={yourRecap.proQuality != null ? yourRecap.proQuality * 100 : null} suffix="%" />
                  )}
                  {yourRecap.userAvgWr != null && friendRecap.userAvgWr != null && (
                    <DuelRow label="Avg win rate of picks" you={yourRecap.userAvgWr} friend={friendRecap.userAvgWr} pro={yourRecap.proAvgWr} suffix="%" />
                  )}
                  {yourRecap.synergyAvailable && (
                    <DuelRow label="Synergy between picks" you={yourRecap.userSynergy} friend={friendRecap.userSynergy} pro={yourRecap.proSynergy} decimals={1} />
                  )}
                  <p className="text-[10px] text-slate-500">
                    Same {yourRecap.n} picks, same packs — {friendName} picked differently on {yourRecap.details.filter((d, i) => d.your !== friendRecap.details[i]?.your).length} of them.
                  </p>
                </div>
              )}

              {/* Rappel des choix : toi / l'ami / le joueur mythic, pick par pick. */}
              {yourRecap && (
                <PickByPickList details={yourRecap.details} youName={youName}
                  friendName={friendName} friendDetails={friendRecap?.details ?? null} />
              )}

              {(analysis?.you || analysis?.pro) && (
                <button onClick={() => setShowDecks((v) => !v)}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
                  <Layers size={14} /> {showDecks ? 'Hide all decks' : 'View all decks'}
                  <ChevronRight size={14} className={`transition-transform ${showDecks ? 'rotate-90' : ''}`} />
                </button>
              )}
            </>
          )}
        </div>

        {/* Bloc large : decklists visuelles (beaucoup plus grandes sur desktop) */}
        {!analyzing && (
          <AnimatePresence initial={false}>
            {showDecks && (
              <motion.div
                initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25 }} className="overflow-hidden">
                <div className="max-w-6xl mx-auto space-y-4">
                  {analysis?.you && <DeckBoard title={sharedView ? `${youName}'s deck` : 'Your deck'} accent="text-indigo-300" analysis={analysis.you} />}
                  {friendName && analysis?.friend && (
                    <DeckBoard title={`${friendName}'s deck`} accent="text-fuchsia-300" analysis={analysis.friend} />
                  )}
                  {analysis?.pro && <DeckBoard title={`Player's deck`} accent="text-amber-300" analysis={analysis.pro} />}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        )}

        {/* Bloc étroit : partage + note + actions */}
        {!analyzing && (
          <div className="max-w-3xl mx-auto space-y-6">
            {canShare && <ShareCard buildShareUrl={buildShareUrl} buildResultUrl={buildResultUrl} />}

            {!proDeckAvailable && (
              <p className="text-[10px] text-slate-600 text-center">The player's final deck wasn't captured for this older replay. Newer replays include it.</p>
            )}

            {/* En lecture d'un résultat partagé, rien n'est modifiable : on ne
                propose que de drafter le pod à son tour, ou de fermer. */}
            {sharedView ? (
              <div className="flex flex-col sm:flex-row gap-3 pb-4">
                {onTakeOver && (
                  <button onClick={onTakeOver} className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-[11px] font-black uppercase tracking-widest transition-all">
                    <Swords size={14} /> Draft this pod yourself
                  </button>
                )}
                <button onClick={onClose} className="flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
                  Done
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-3 pb-4">
                <button onClick={onBack} className="flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
                  <ChevronLeft size={14} /> Tweak deck
                </button>
                {onNew && (
                  <button onClick={onNew} className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-[11px] font-black uppercase tracking-widest transition-all">
                    <Shuffle size={14} /> New opponent
                  </button>
                )}
                <button onClick={onRetry} className="flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
                  <RotateCcw size={14} /> Redraft
                </button>
                <button onClick={onClose} className="flex items-center justify-center gap-1.5 px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-black uppercase tracking-widest transition-colors">
                  Done
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
};
