import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'

// ── Types ──────────────────────────────────────────────────────────────────────

export type PulseTimeWindow = '3d' | '1w' | '3w' | 'start'

export interface ArchetypePulseItem {
  name: string
  colors: string
  wr: number
  wrDelta: number
  history: number[]
}

export type HeatedTag = 'over_contested' | 'still_elite' | 'priced_up'

export interface CardPulseItem {
  name: string
  rarity: string
  colors: string
  wr: number
  wrDelta: number
  alsa: number | null
  alsaDelta: number | null
  wrHistory: number[]
  alsaHistory: number[]
  imgCount: number
  /** Contextual label for the Heated bucket (Draft Market Correction). */
  heatedTag?: HeatedTag
}

export interface TrophyPulseItem {
  name: string
  freq: number
  delta: number
}

export interface MetagamePulseData {
  archetypes: { rising: ArchetypePulseItem[]; falling: ArchetypePulseItem[] }
  cards: {
    risingByWr: CardPulseItem[]
    fallingByWr: CardPulseItem[]
    risingByAlsa: CardPulseItem[]
    fallingByAlsa: CardPulseItem[]
  }
  market: {
    /** Picked noticeably earlier now (ΔALSA <= -threshold), tagged Still Elite vs Over-Contested. */
    heated: CardPulseItem[]
    /** Picked noticeably later now (ΔALSA >= +threshold) while still winning >= format average. */
    discounts: CardPulseItem[]
    /** High WR (>= baseline + 1.8pp), still late (ALSA >= 4.5), and table hasn't moved up yet. */
    underpriced: CardPulseItem[]
    /** True when enough daily history points exist (>= 4) to read market pricing shifts. */
    ready: boolean
    historyDays: number
    formatBaselineWr: number
    alsaThreshold: number
    minCardGames: number
  }
  trophyMovers: { gaining: TrophyPulseItem[]; losing: TrophyPulseItem[] }
  sampleSize: { trophyDecks: number; totalGames: number }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const BASIC_LANDS = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'])

/** Archetypes below this share of the metagame are too noisy to rank. */
export const MIN_META_SHARE = 0.01

/** Minimum GIH games scaled by format & time window so 3d/1w and TradDraft/early sets stay populated without small-sample noise. */
export const MIN_CARD_GAMES = 500

const MIN_GAMES_BY_WINDOW: Record<'premier' | 'trad' | 'sealed', Record<PulseTimeWindow, number>> = {
  premier: { '3d': 150, '1w': 250, '3w': 400, 'start': 500 },
  trad:    { '3d': 75,  '1w': 125, '3w': 200, 'start': 250 },
  sealed:  { '3d': 50,  '1w': 75,  '3w': 100, 'start': 100 },
}

/** Minimum daily snapshots required before Draft ALSA market shifts are shown (avoids Day 1-3 noise). */
export const MIN_MARKET_DAYS = 4

/**
 * Calibrated cumulative ALSA shift noise floor by time window.
 * Because 17Lands card_stats are cumulative since set start, a 1-pick real pick-order shift
 * in week 3 only moves the cumulative average by ~0.03–0.04 over 3d and ~0.08–0.14 over 1w.
 */
const ALSA_SHIFT_THRESHOLD: Record<PulseTimeWindow, number> = {
  '3d': 0.02,
  '1w': 0.04,
  '3w': 0.12,
  'start': 0.25,
}

/** Calibrated cumulative WR drop floor to flag a Heated card as Over-Contested. */
const OVER_CONTESTED_WR_FLOOR: Record<PulseTimeWindow, number> = {
  '3d': -0.25,
  '1w': -0.40,
  '3w': -0.60,
  'start': -0.80,
}

/** Rollup rows in archetype_stats — they aggregate other rows, never a real deck. */
const AGGREGATE_ARCHETYPES = [
  'All Decks',
  'Two-color', 'Two-color + Splash',
  'Three-color', 'Three-color + Splash',
  'Mono-color', 'Mono-color + Splash',
  'Four-color', 'Four-color + Splash',
  'Five-color', 'Five-color + Splash',
]

/** "BGW" / "BGW + Splash" → a real archetype. "Three-color" → a rollup. */
const REAL_ARCHETYPE_COLORS = /^[WUBRG]+( \+ Splash)?$/

/** Pure 2-3 color archetypes, the only ones the pulse ranks. */
const PURE_PAIR_OR_TRIO_COLORS = /^[WUBRG]{2,3}$/

const LOOKBACK: Record<PulseTimeWindow, number> = {
  '3d': 3,
  '1w': 7,
  '3w': 21,
  'start': Infinity, // handled specially
}

function deltaFromHistory(history: number[] | null, lookback: number): number | null {
  if (!history || history.length < 2) return null
  const current = history[history.length - 1]
  if (lookback === Infinity) {
    // "since start" — compare last vs first
    return Math.round((current - history[0]) * 100) / 100
  }
  const idx = Math.max(0, history.length - 1 - lookback)
  const previous = history[idx]
  return Math.round((current - previous) * 100) / 100
}

function previousValueFromHistory(history: number[] | null, lookback: number): number | null {
  if (!history || history.length < 2) return null
  if (lookback === Infinity) return history[0]
  const idx = Math.max(0, history.length - 1 - lookback)
  return history[idx]
}

function subDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() - days)
  return d
}

function computeTrophyFreqs(trophies: any[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const t of trophies) {
    let cardlist = t.cardlist
    if (typeof cardlist === 'string') {
      try { cardlist = JSON.parse(cardlist) } catch { cardlist = {} }
    }
    if (!cardlist || typeof cardlist !== 'object') continue
    for (const name of Object.keys(cardlist)) {
      if (BASIC_LANDS.has(name)) continue
      counts.set(name, (counts.get(name) || 0) + 1)
    }
  }
  const total = trophies.length
  if (total === 0) return counts
  const freqs = new Map<string, number>()
  for (const [name, count] of counts) {
    freqs.set(name, count / total)
  }
  return freqs
}

// ── Supabase fetchers ──────────────────────────────────────────────────────────

async function fetchQueryData(query: any) {
  const { data, error } = await query
  if (error) throw error
  return data || []
}

const TROPHY_PAGE_SIZE = 1000
const TROPHY_MAX_PAGES = 15

async function fetchTrophyDecks(
  setCode: string,
  format: string,
  from: Date,
  to: Date,
): Promise<any[]> {
  const allRows: any[] = []
  const fromIso = from.toISOString()
  const toIso = to.toISOString()

  for (let page = 0; page < TROPHY_MAX_PAGES; page++) {
    const offset = page * TROPHY_PAGE_SIZE
    const { data, error } = await supabase
      .from('trophy_decks')
      .select('cardlist')
      .eq('set_code', setCode)
      .eq('format', format)
      .gte('trophy_time', fromIso)
      .lt('trophy_time', toIso)
      .order('id', { ascending: true })
      .range(offset, offset + TROPHY_PAGE_SIZE - 1)
    if (error) throw error
    const rows = data || []
    allRows.push(...rows)
    if (rows.length < TROPHY_PAGE_SIZE) break
  }

  return allRows
}

// ── Main hook ──────────────────────────────────────────────────────────────────

export function useMetagamePulse(
  activeSet: string,
  activeFormat: string,
  timeWindow: PulseTimeWindow,
) {
  return useQuery({
    queryKey: queryKeys.metagamePulse(activeSet, activeFormat, timeWindow),
    queryFn: async (): Promise<MetagamePulseData> => {
      const now = new Date()
      const isDraft = activeFormat === 'PremierDraft' || activeFormat === 'TradDraft'
      const lookback = LOOKBACK[timeWindow]

      // ── 1. Compute trophy time windows ────────────────────────────────────

      let currentFrom: Date
      let previousFrom: Date
      let previousTo: Date
      let startDate: string | null = null

      if (timeWindow === 'start') {
        // Fetch set start_date
        const { data: setData } = await supabase
          .from('sets')
          .select('start_date')
          .eq('code', activeSet)
          .single()
        startDate = setData?.start_date || null
        const setStart = startDate ? new Date(startDate) : subDays(now, 90)
        const midpoint = new Date((setStart.getTime() + now.getTime()) / 2)
        previousFrom = setStart
        previousTo = midpoint
        currentFrom = midpoint
      } else {
        const days = { '3d': 3, '1w': 7, '3w': 21 }[timeWindow]
        currentFrom = subDays(now, days)
        previousFrom = subDays(now, days * 2)
        previousTo = currentFrom
      }

      // ── 2. Parallel data fetch ────────────────────────────────────────────

      const [archetypesRaw, cardsRaw, currentTrophies, previousTrophies] =
        await Promise.all([
          // Archetypes
          fetchQueryData(
            supabase
              .from('archetype_stats')
              .select('archetype_name, colors, win_rate, win_rate_history, games_count, initial_wr')
              .eq('set_code', activeSet)
              .eq('format', activeFormat),
          ),
          // Cards — commons & uncommons, Global context only
          fetchQueryData(
            supabase
              .from('card_stats')
              .select('card_name, rarity, colors, gih_wr, win_rate_history, alsa, alsa_history, initial_wr, initial_alsa, img_count')
              .eq('set_code', activeSet)
              .eq('format', activeFormat)
              .eq('filter_context', 'Global')
              .in('rarity', ['common', 'uncommon']),
          ),
          // Trophy decks — current window
          fetchTrophyDecks(activeSet, activeFormat, currentFrom, now),
          // Trophy decks — previous window
          fetchTrophyDecks(activeSet, activeFormat, previousFrom, previousTo),
        ])

      // ── 3. Archetypes pulse ───────────────────────────────────────────────

      // Meta share denominator = the whole metagame, i.e. every real archetype
      // row (mono, pairs, trios, 4-5c, and their + Splash variants — these
      // buckets partition the format). Ranking only pure pairs/trios must NOT
      // shrink the denominator, otherwise every share is inflated: on MSH that
      // was x1.92, pushing Abzan from 0.67% to 1.29% and past the 1% gate.
      const allDecksRow = archetypesRaw.find((a: any) => a.archetype_name === 'All Decks')
      const totalGames =
        allDecksRow?.games_count ||
        archetypesRaw.reduce(
          (sum: number, a: any) =>
            sum +
            (a.colors && REAL_ARCHETYPE_COLORS.test(a.colors) ? a.games_count || 0 : 0),
          0,
        )

      // Ranked population: pure 2-3 color archetypes, rollup rows excluded
      const validArchetypes = archetypesRaw.filter(
        (a: any) =>
          a.colors &&
          PURE_PAIR_OR_TRIO_COLORS.test(a.colors) &&
          !AGGREGATE_ARCHETYPES.includes(a.archetype_name),
      )

      const sliceWindow = (h: number[]) =>
        lookback === Infinity ? h : h.slice(-(lookback + 1))

      const archetypePulseItems: ArchetypePulseItem[] = validArchetypes
        .map((a: any) => {
          // Drop archetypes below MIN_META_SHARE of the metagame
          const metaShare = totalGames > 0 ? (a.games_count || 0) / totalGames : 0
          if (metaShare < MIN_META_SHARE) return null

          const history: number[] = a.win_rate_history || []
          const wr = a.win_rate || 0

          let wrDelta: number | null
          if (timeWindow === 'start' && a.initial_wr != null) {
            wrDelta = Math.round((wr - a.initial_wr) * 100) / 100
          } else {
            wrDelta = deltaFromHistory(history, lookback)
          }
          if (wrDelta == null) return null

          // Filter false positives: exclude if previous value was 0 or null
          if (timeWindow === 'start') {
            if (a.initial_wr == null || a.initial_wr === 0) return null
          } else {
            const prev = previousValueFromHistory(history, lookback)
            if (prev == null || prev === 0) return null
          }

          return {
            name: a.archetype_name,
            colors: a.colors,
            wr: Math.round(wr * 100) / 100,
            wrDelta,
            history: sliceWindow(history),
          }
        })
        .filter(Boolean) as ArchetypePulseItem[]

      const sortedArchRising = [...archetypePulseItems]
        .filter((a) => a.wrDelta > 0)
        .sort((a, b) => b.wrDelta - a.wrDelta)
        .slice(0, 3)

      const sortedArchFalling = [...archetypePulseItems]
        .filter((a) => a.wrDelta < 0)
        .sort((a, b) => a.wrDelta - b.wrDelta)
        .slice(0, 3)

      // ── 4. Cards pulse & Market Correction ────────────────────────────────

      const formatBucket =
        activeFormat === 'PremierDraft'
          ? 'premier'
          : activeFormat === 'TradDraft'
            ? 'trad'
            : 'sealed'
      const minCardGames = MIN_GAMES_BY_WINDOW[formatBucket][timeWindow]

      const cardPulseItems: CardPulseItem[] = cardsRaw
        .map((c: any) => {
          const wr = c.gih_wr
          if (!wr || wr <= 0) return null
          const imgCount = Number(c.img_count || 0)
          if (imgCount < minCardGames) return null

          const wrHistory: number[] = c.win_rate_history || []
          const alsaHistory: number[] = c.alsa_history || []

          let wrDelta: number | null
          if (timeWindow === 'start' && c.initial_wr != null) {
            wrDelta = Math.round((wr - c.initial_wr) * 100) / 100
          } else {
            wrDelta = deltaFromHistory(wrHistory, lookback)
          }
          if (wrDelta == null) return null

          // False positive filter for WR
          if (timeWindow === 'start') {
            if (c.initial_wr == null || c.initial_wr === 0) return null
          } else {
            const prev = previousValueFromHistory(wrHistory, lookback)
            if (prev == null || prev === 0) return null
          }

          let alsaDelta: number | null = null
          if (isDraft && c.alsa != null && c.alsa > 0) {
            if (timeWindow === 'start' && c.initial_alsa != null) {
              alsaDelta = Math.round((c.alsa - c.initial_alsa) * 100) / 100
            } else {
              alsaDelta = deltaFromHistory(alsaHistory, lookback)
            }
            // Filter false positive for ALSA
            if (timeWindow === 'start') {
              if (c.initial_alsa == null || c.initial_alsa === 0) alsaDelta = null
            } else {
              const prevAlsa = previousValueFromHistory(alsaHistory, lookback)
              if (prevAlsa == null || prevAlsa === 0) alsaDelta = null
            }
          }

          return {
            name: c.card_name,
            rarity: (c.rarity || 'common').charAt(0).toUpperCase(),
            colors: c.colors || '',
            wr: Math.round(wr * 100) / 100,
            wrDelta,
            alsa: isDraft ? c.alsa : null,
            alsaDelta,
            wrHistory: sliceWindow(wrHistory),
            alsaHistory: sliceWindow(alsaHistory),
            imgCount,
          }
        })
        .filter(Boolean) as CardPulseItem[]

      const risingByWr = [...cardPulseItems]
        .filter((c) => c.wrDelta > 0)
        .sort((a, b) => b.wrDelta - a.wrDelta)
        .slice(0, 5)

      const fallingByWr = [...cardPulseItems]
        .filter((c) => c.wrDelta < 0)
        .sort((a, b) => a.wrDelta - b.wrDelta)
        .slice(0, 5)

      // For ALSA: lower = picked earlier = positive signal → rising = negative alsaDelta
      const withAlsa = cardPulseItems.filter((c) => c.alsaDelta != null && c.alsa != null)
      const risingByAlsa = [...withAlsa]
        .filter((c) => c.alsaDelta! < 0)
        .sort((a, b) => a.alsaDelta! - b.alsaDelta!)
        .slice(0, 5)

      const fallingByAlsa = [...withAlsa]
        .filter((c) => c.alsaDelta! > 0)
        .sort((a, b) => b.alsaDelta! - a.alsaDelta!)
        .slice(0, 5)

      // Format baseline WR (All Decks WR, or mean of eligible C/U cards as fallback)
      const formatBaselineWr =
        allDecksRow?.win_rate && allDecksRow.win_rate > 0
          ? Math.round(allDecksRow.win_rate * 100) / 100
          : cardPulseItems.length > 0
            ? Math.round((cardPulseItems.reduce((s, c) => s + c.wr, 0) / cardPulseItems.length) * 100) / 100
            : 55.0

      const historyDays = cardsRaw.reduce((m: number, c: any) => Math.max(m, (c.alsa_history || []).length), 0)
      const alsaThreshold = ALSA_SHIFT_THRESHOLD[timeWindow]
      const marketReady = isDraft && historyDays >= MIN_MARKET_DAYS

      const overContestedFloor = OVER_CONTESTED_WR_FLOOR[timeWindow]

      const heated: CardPulseItem[] = marketReady
        ? [...withAlsa]
            .filter((c) => c.alsaDelta! <= -alsaThreshold)
            .sort((a, b) => a.alsaDelta! - b.alsaDelta!)
            .slice(0, 5)
            .map((c) => {
              let heatedTag: HeatedTag = 'priced_up'
              if (c.wrDelta <= overContestedFloor) heatedTag = 'over_contested'
              else if (c.wr >= formatBaselineWr + 1.5) heatedTag = 'still_elite'
              return { ...c, heatedTag }
            })
        : []

      const discounts: CardPulseItem[] = marketReady
        ? [...withAlsa]
            .filter((c) => c.alsaDelta! >= alsaThreshold && c.wr >= formatBaselineWr)
            .sort((a, b) => (b.alsaDelta! + (b.wr - formatBaselineWr) * 0.15) - (a.alsaDelta! + (a.wr - formatBaselineWr) * 0.15))
            .slice(0, 5)
        : []

      const discountNames = new Set(discounts.map((d) => d.name))
      const underpriced: CardPulseItem[] = marketReady
        ? [...withAlsa]
            .filter(
              (c) =>
                !discountNames.has(c.name) &&
                c.wr >= formatBaselineWr + 1.8 &&
                c.alsa! >= 4.5 &&
                c.alsaDelta! > -alsaThreshold &&
                c.alsaDelta! < alsaThreshold,
            )
            .sort((a, b) => (b.wr - formatBaselineWr) + (b.alsa! - 4.5) * 0.6 - ((a.wr - formatBaselineWr) + (a.alsa! - 4.5) * 0.6))
            .slice(0, 5)
        : []

      // ── 5. Trophy decks pulse ─────────────────────────────────────────────

      const currentFreqs = computeTrophyFreqs(currentTrophies)
      const previousFreqs = computeTrophyFreqs(previousTrophies)

      const allTrophyDeltas: TrophyPulseItem[] = []
      for (const [name, freq] of currentFreqs) {
        const prevFreq = previousFreqs.get(name) || 0
        // Filter false positive: card must exist in previous period
        if (prevFreq === 0) continue
        const delta = Math.round((freq - prevFreq) * 10000) / 10000
        if (delta !== 0) {
          allTrophyDeltas.push({ name, freq, delta })
        }
      }

      const trophyGaining = [...allTrophyDeltas]
        .filter((t) => t.delta > 0)
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 5)

      const trophyLosing = [...allTrophyDeltas]
        .filter((t) => t.delta < 0)
        .sort((a, b) => a.delta - b.delta)
        .slice(0, 5)

      // ── 6. Return ─────────────────────────────────────────────────────────

      return {
        archetypes: { rising: sortedArchRising, falling: sortedArchFalling },
        cards: { risingByWr, fallingByWr, risingByAlsa, fallingByAlsa },
        market: {
          heated,
          discounts,
          underpriced,
          ready: marketReady,
          historyDays,
          formatBaselineWr,
          alsaThreshold,
          minCardGames,
        },
        trophyMovers: { gaining: trophyGaining, losing: trophyLosing },
        sampleSize: {
          trophyDecks: currentTrophies.length,
          totalGames,
        },
      }
    },
    enabled: !!activeSet,
    staleTime: 5 * 60 * 1000, // 5 min
  })
}
