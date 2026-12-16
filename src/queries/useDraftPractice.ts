import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'
import { buildPairMap, type SynergyRow } from '../utils/deckAnalysisCore'

export type PairMap = Record<string, Record<string, number>>

export interface DraftPick {
  pack: number
  pick: number
  options: string[]
  taken: string
}

/** Métadonnées légères d'une session (sans les picks) pour la sélection. */
export interface DraftSessionMeta {
  aggregate_id: string
  colors: string | null
  rank: string | null
  mythic_rank: number | null
  mythic_pct: number | null
  wins: number | null
  losses: number | null
}

export interface DraftSession extends DraftSessionMeta {
  set_code: string
  format: string
  picks: DraftPick[]
  /** Maindeck final du joueur {nom: qté} — peut être null (deck non récupéré). */
  cardlist: Record<string, number> | null
}

/**
 * Liste légère des replays de draft mythic disponibles pour un set/format
 * (sans les picks), triée du meilleur joueur au moins bon. Sert à choisir une
 * session à rejouer dans Draft Practice.
 */
export function useDraftPracticeSessions(activeSet: string, activeFormat: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.draftPracticeList(activeSet, activeFormat),
    queryFn: async (): Promise<DraftSessionMeta[]> => {
      if (!activeSet) return []
      const { data, error } = await supabase
        .from('trophy_draft_picks')
        .select('aggregate_id, colors, rank, mythic_rank, mythic_pct, wins, losses')
        .eq('set_code', activeSet)
        .eq('format', activeFormat)
      if (error) throw error
      const rows = (data || []) as DraftSessionMeta[]
      // Meilleur d'abord : leaderboard #N croissant (nulls en dernier), puis percentile décroissant
      return rows.sort((a, b) => {
        const la = a.mythic_rank ?? Number.POSITIVE_INFINITY
        const lb = b.mythic_rank ?? Number.POSITIVE_INFINITY
        if (la !== lb) return la - lb
        return (b.mythic_pct ?? 0) - (a.mythic_pct ?? 0)
      })
    },
    enabled: enabled && !!activeSet,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  })
}

/**
 * Seuil de lift au-delà duquel une paire compte comme une vraie synergie.
 * `synergy_scores` contient aussi, depuis le rattrapage "confidence" de l'ETL,
 * des paires à faible lift (deux staples qui se croisent souvent sans se
 * chercher) : les inclure gonflerait artificiellement toute mesure de cohésion.
 */
export const MIN_SIGNIFICANT_LIFT = 1.2

/**
 * Charge toutes les synergies (lift par paire) d'un set/format et renvoie une
 * matrice paire→score. Sert à mesurer la *cohésion* d'un pool dans le recap
 * (synergie moyenne entre les cartes piochées, en complément du WR).
 *
 * `column` choisit le lift : `synergy_score` (global, celui du scoring de
 * pool) ou `lift_score` (par archétype, celui qu'on affiche comme synergie).
 */
export function useFormatSynergies(
  activeSet: string,
  activeFormat: string,
  enabled = true,
  column: 'synergy_score' | 'lift_score' = 'synergy_score',
) {
  return useQuery({
    queryKey: [...queryKeys.formatSynergies(activeSet, activeFormat), column],
    queryFn: async (): Promise<PairMap> => {
      if (!activeSet) return {}
      const PAGE = 1000
      const rows: SynergyRow[] = []
      for (let offset = 0; ; offset += PAGE) {
        const { data, error } = await supabase
          .from('synergy_scores')
          // Alias : buildPairMap lit toujours `synergy_score`.
          .select(column === 'synergy_score' ? 'card_a, card_b, synergy_score' : 'card_a, card_b, synergy_score:lift_score')
          .eq('set_code', activeSet)
          .eq('format', activeFormat)
          .gte(column, MIN_SIGNIFICANT_LIFT)
          .order('card_a', { ascending: true })
          .range(offset, offset + PAGE - 1)
        if (error) throw error
        const batch = (data || []) as SynergyRow[]
        rows.push(...batch)
        if (batch.length < PAGE) break
      }
      return buildPairMap(rows)
    },
    enabled: enabled && !!activeSet,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  })
}

export interface DraftCardMeta {
  colors: string | null
  cmc: number
  isCreature: boolean
  /** Ligne de type brute (repérage des terres dans le builder). */
  type: string | null
  /** Coût mana ("{1}{W}") — sert au calcul de manabase (Auto lands). */
  cost: string | null
  /** Couleurs produites par la carte (terres non-base, dorks, artefacts). */
  producedColours: string | null
  isManaProducer: boolean
}

type CardListMetaRow = {
  card_name: string
  card_type: string | null
  card_cmc: number | null
  colors: string | null
  card_cost?: string | null
  produced_colours?: string | null
  is_mana_producer?: boolean | null
}

const FULL_META_COLS = 'card_name, card_type, card_cmc, colors, card_cost, produced_colours, is_mana_producer'
const BASE_META_COLS = 'card_name, card_type, card_cmc, colors'

/**
 * Méta des cartes d'un set pour le builder de deck : tri (couleur/CMC/type) et
 * calcul de la manabase (coût, production de mana). Une seule requête
 * `card_list` (~250 lignes), cachée. Les colonnes mana n'existent pas sur les
 * anciens schémas → fallback sur les colonnes de base. `enabled` permet de
 * rendre la requête paresseuse (chargée seulement en phase build).
 */
export function useDraftCardMeta(activeSet: string, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.cards(activeSet, '', 'meta'), 'draftBuilder'],
    queryFn: async (): Promise<Record<string, DraftCardMeta>> => {
      if (!activeSet) return {}
      const full = await supabase.from('card_list').select(FULL_META_COLS).eq('set_code', activeSet)
      const fallback = full.error
        ? await supabase.from('card_list').select(BASE_META_COLS).eq('set_code', activeSet)
        : null
      const rows = (full.error ? fallback?.data : full.data) as CardListMetaRow[] | null | undefined
      const error = full.error ? fallback?.error : null
      if (error) throw error
      const m: Record<string, DraftCardMeta> = {}
      for (const r of rows || []) {
        m[r.card_name] = {
          colors: r.colors ?? null,
          cmc: Number(r.card_cmc ?? 0),
          isCreature: typeof r.card_type === 'string' && r.card_type.toLowerCase().includes('creature'),
          type: r.card_type ?? null,
          cost: r.card_cost ?? null,
          producedColours: r.produced_colours ?? null,
          isManaProducer: r.is_mana_producer ?? false,
        }
      }
      return m
    },
    enabled: enabled && !!activeSet,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  })
}

/** Charge une session complète (avec la séquence de picks) à la demande. */
export function useDraftPracticeSession(aggregateId: string | null) {
  return useQuery({
    queryKey: queryKeys.draftPractice(aggregateId || ''),
    queryFn: async (): Promise<DraftSession | null> => {
      if (!aggregateId) return null
      const { data, error } = await supabase
        .from('trophy_draft_picks')
        .select('aggregate_id, set_code, format, colors, rank, mythic_rank, mythic_pct, wins, losses, picks, cardlist')
        .eq('aggregate_id', aggregateId)
        .single()
      if (error) throw error
      if (!data) return null
      const picks = ((data.picks as DraftPick[]) || [])
        .slice()
        .sort((a, b) => (a.pack - b.pack) || (a.pick - b.pick))
      return { ...(data as any), picks } as DraftSession
    },
    enabled: !!aggregateId,
    staleTime: 30 * 60_000,
  })
}

export interface DraftDrillCandidate extends DraftSessionMeta {
  /** Pack 1 picks 1..8 only (0-indexed pack === 0, pick <= 7) to keep payload & memory tiny. */
  pack1Picks: DraftPick[]
}

/** Deterministic PRNG (mulberry32) so a sprint seed picks a reproducible batch of drafts. */
function seededShuffle<T>(arr: T[], seed: number): T[] {
  const out = arr.slice()
  let s = (seed | 0) || 1
  const next = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const DRILL_BATCH_SIZE = 28

/**
 * Fetches a lightweight batch of up to 28 Mythic trophy drafts (omitting `cardlist`)
 * and keeps only Pack 1 picks 1..8 (`pack === 0 && pick <= 7`) to power Key Pick Drills
 * (P1P1 Tough Openers and P1P5-P1P8 Read the Signals).
 */
export function useDraftDrillPool(
  activeSet: string,
  activeFormat: string,
  sessions: DraftSessionMeta[],
  seed: number,
  enabled: boolean,
) {
  const ids = useMemo(
    () => (sessions.length > 0 ? seededShuffle(sessions, seed).slice(0, DRILL_BATCH_SIZE).map((s) => s.aggregate_id) : []),
    [sessions, seed],
  )

  return useQuery({
    queryKey: [...queryKeys.draftDrillPool(activeSet, activeFormat, seed), sessions.length],
    queryFn: async (): Promise<DraftDrillCandidate[]> => {
      if (!activeSet || ids.length === 0) return []
      const { data, error } = await supabase
        .from('trophy_draft_picks')
        .select('aggregate_id, colors, rank, mythic_rank, mythic_pct, wins, losses, picks')
        .in('aggregate_id', ids)
      if (error) throw error
      const rows = (data || []) as Array<DraftSessionMeta & { picks: DraftPick[] | null }>
      return rows
        .map((row) => {
          const pack1Picks = ((row.picks as DraftPick[]) || [])
            .filter((p) => p.pack === 0 && p.pick <= 7 && Array.isArray(p.options) && p.options.length >= 2)
            .sort((a, b) => a.pick - b.pick)
          return {
            aggregate_id: row.aggregate_id,
            colors: row.colors,
            rank: row.rank,
            mythic_rank: row.mythic_rank,
            mythic_pct: row.mythic_pct,
            wins: row.wins,
            losses: row.losses,
            pack1Picks,
          }
        })
        .filter((d) => d.pack1Picks.length > 0)
    },
    enabled: enabled && !!activeSet && ids.length > 0,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  })
}
