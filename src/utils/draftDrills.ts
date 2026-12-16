import type { DraftDrillCandidate } from '../queries/useDraftPractice'
import { extractColors } from './helpers'

export type DrillMode = 'p1p1' | 'signals'

export interface DrillCardStats {
  name: string
  wr: number | null
  alsa: number | null
  colors: string
  rarity: string
}

export interface LateSignalInfo {
  name: string
  wr: number
  alsa: number
  /** How many picks past average ALSA this card is still in the pack (> 0 = late). */
  picksLate: number
  isOffColor: boolean
}

export interface DrillSpot {
  id: string
  aggregateId: string
  mode: DrillMode
  /** 1-based pack & pick numbers for display (e.g. Pack 1 · Pick 6). */
  packNumber: number
  pickNumber: number
  /** Cards available to choose from in this pack. */
  options: string[]
  /** Mythic player's actual pick (reference point, not an absolute grade). */
  mythicPick: string
  /** Mythic player's earlier picks in Pack 1 (empty for P1P1; 4-7 cards for Read the Signals). */
  priorPicks: string[]
  /** Mythic player's final trophy deck colors (revealed ONLY after picking). */
  finalColors: string | null
  rankLabel: string
  recordLabel: string | null
  /** Highest global GIH WR card in the pack (null if no WR data). */
  topWrCard: string | null
  topWr: number | null
  secondWr: number | null
  /** Gap between #1 and #2 WR in the pack (pp). */
  wrGap: number | null
  /** Strong cards seen noticeably past their average ALSA (mainly for Read the Signals). */
  lateSignals: LateSignalInfo[]
  /** Dominant 1-2 colors of priorPicks (for signals mode). */
  seatColors: string[]
}

/**
 * Pure deterministic detector for late draft signals in a pack.
 * Reusable both in Key Pick Drills (offline training) and live draft assistants.
 *
 * A card qualifies as a late signal when:
 *   1. its global GIH WR is at least `globalMeanWr + minWrAboveMean` (genuinely good card),
 *   2. `pickNumber - alsa >= minPicksLate` (seen meaningfully later than tables usually take it).
 */
export function detectLateSignals(
  options: string[],
  pickNumber: number,
  cardsByName: Map<string, DrillCardStats>,
  globalMeanWr: number,
  seatColors: string[] = [],
  minPicksLate = 1.5,
  minWrAboveMean = 1.5,
): LateSignalInfo[] {
  const out: LateSignalInfo[] = []
  const seen = new Set<string>()
  for (const name of options) {
    if (seen.has(name)) continue
    seen.add(name)
    const stat = cardsByName.get(name)
    if (!stat || stat.wr == null || stat.alsa == null || stat.alsa <= 0) continue
    const picksLate = pickNumber - stat.alsa
    if (picksLate < minPicksLate) continue
    if (stat.wr < globalMeanWr + minWrAboveMean) continue
    const cardColors = [...extractColors(stat.colors)]
    const isOffColor =
      seatColors.length > 0 &&
      cardColors.length > 0 &&
      cardColors.every((c) => !seatColors.includes(c))
    out.push({
      name,
      wr: stat.wr,
      alsa: stat.alsa,
      picksLate: Math.round(picksLate * 10) / 10,
      isOffColor,
    })
  }
  return out.sort((a, b) => (b.picksLate + (b.wr - globalMeanWr) * 0.25) - (a.picksLate + (a.wr - globalMeanWr) * 0.25))
}

function dominantColors(cardNames: string[], cardsByName: Map<string, DrillCardStats>): string[] {
  const counts = new Map<string, number>()
  for (const n of cardNames) {
    const stat = cardsByName.get(n)
    if (!stat) continue
    for (const c of extractColors(stat.colors)) {
      counts.set(c, (counts.get(c) || 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([c]) => c)
}

function formatRank(d: DraftDrillCandidate): string {
  if (d.rank) return d.rank
  if (d.mythic_rank != null) return `Mythic #${d.mythic_rank}`
  if (d.mythic_pct != null) return `Mythic ${d.mythic_pct}%`
  return 'Mythic'
}

function packTopTwoWr(options: string[], cardsByName: Map<string, DrillCardStats>) {
  const ranked: { name: string; wr: number }[] = []
  const seen = new Set<string>()
  for (const name of options) {
    if (seen.has(name)) continue
    seen.add(name)
    const wr = cardsByName.get(name)?.wr
    if (wr != null) ranked.push({ name, wr })
  }
  ranked.sort((a, b) => b.wr - a.wr)
  const top1 = ranked[0] ?? null
  const top2 = ranked[1] ?? null
  return {
    topWrCard: top1?.name ?? null,
    topWr: top1?.wr ?? null,
    secondWr: top2?.wr ?? null,
    wrGap: top1 && top2 ? Math.round((top1.wr - top2.wr) * 10) / 10 : null,
  }
}

/** Deterministic light jitter from string id + seed so repeat sprints vary while staying clean. */
function hashJitter(key: string, seed: number): number {
  let h = seed | 0
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 2654435761)
  }
  return (((h ^ (h >>> 16)) >>> 0) % 1000) / 1000
}

/**
 * Selects up to `targetCount` (default 10) high-leverage drill spots from a batch of Mythic drafts.
 *
 * - `p1p1` (Tough Openers): rejects trivial bombs (`top1_wr - top2_wr >= 3.0pp`) and prioritizes
 *   genuinely close decisions (`<= 1.8pp`) with strong top cards — purely on decision closeness,
 *   NEVER biasing toward packs where the Mythic player deviated from raw WR.
 * - `signals` (Read the Signals, P1P5–P1P8): requires prior picks context and prioritizes spots
 *   with a strong late card (`pick - alsa >= 1.5`), especially off-color pivot vs stay-in-lane spots.
 */
export function buildDrillSpots(
  candidates: DraftDrillCandidate[],
  cardsByName: Map<string, DrillCardStats>,
  globalMeanWr: number,
  mode: DrillMode,
  seed: number,
  targetCount = 10,
): DrillSpot[] {
  if (candidates.length === 0) return []

  if (mode === 'p1p1') {
    const scored: { spot: DrillSpot; tier: number; score: number }[] = []

    for (const draft of candidates) {
      const p0 = draft.pack1Picks.find((p) => p.pick === 0)
      if (!p0 || p0.options.length < 4) continue
      const { topWrCard, topWr, secondWr, wrGap } = packTopTwoWr(p0.options, cardsByName)
      if (topWr == null || secondWr == null || wrGap == null) continue

      // Tier 2: ideal close opener (<= 1.8pp gap, strong card >= mean + 1.5)
      // Tier 1: non-trivial opener (< 3.0pp gap)
      // Tier 0: fallback only for tiny sets (SOS) if not enough non-trivial packs exist
      const tier =
        wrGap <= 1.8 && topWr >= globalMeanWr + 1.5
          ? 2
          : wrGap < 3.0
            ? 1
            : 0

      // Purely closeness + top-card strength + light jitter (zero Mythic-deviation bias!)
      const closeness = Math.max(0, 3.0 - wrGap)
      const strength = Math.max(0, topWr - globalMeanWr)
      const score = closeness * 2.0 + strength * 0.35 + hashJitter(draft.aggregate_id, seed) * 0.6

      scored.push({
        tier,
        score,
        spot: {
          id: `${draft.aggregate_id}-p1p1`,
          aggregateId: draft.aggregate_id,
          mode: 'p1p1',
          packNumber: 1,
          pickNumber: 1,
          options: p0.options,
          mythicPick: p0.taken,
          priorPicks: [],
          finalColors: draft.colors,
          rankLabel: formatRank(draft),
          recordLabel: draft.wins != null ? `${draft.wins}-${draft.losses ?? 0}` : null,
          topWrCard,
          topWr,
          secondWr,
          wrGap,
          lateSignals: [],
          seatColors: [],
        },
      })
    }

    scored.sort((a, b) => (b.tier - a.tier) || (b.score - a.score))
    return scored.slice(0, targetCount).map((s) => s.spot)
  }

  // mode === 'signals' (P1P5–P1P8, 0-indexed pick 4..7)
  // Pick at most ONE highest-signal spot per draft so all 10 spots come from distinct pods.
  const bestPerDraft: { spot: DrillSpot; tier: number; score: number }[] = []

  for (const draft of candidates) {
    let bestForThisDraft: { spot: DrillSpot; tier: number; score: number } | null = null

    for (const p of draft.pack1Picks) {
      if (p.pick < 4 || p.pick > 7 || p.options.length < 3) continue
      const priorPicks = draft.pack1Picks
        .filter((prev) => prev.pick < p.pick)
        .map((prev) => prev.taken)
      if (priorPicks.length < 4) continue

      const pickNumber = p.pick + 1 // 5..8
      const seatColors = dominantColors(priorPicks, cardsByName)
      const strictSignals = detectLateSignals(p.options, pickNumber, cardsByName, globalMeanWr, seatColors, 1.5, 1.5)
      const relaxedSignals = strictSignals.length > 0
        ? strictSignals
        : detectLateSignals(p.options, pickNumber, cardsByName, globalMeanWr, seatColors, 1.0, 0.8)

      const { topWrCard, topWr, secondWr, wrGap } = packTopTwoWr(p.options, cardsByName)
      const hasOffColorSignal = strictSignals.some((s) => s.isOffColor)

      // Count distinct colors with solid cards (>= globalMeanWr + 1.0)
      const solidColors = new Set<string>()
      for (const opt of p.options) {
        const st = cardsByName.get(opt)
        if (st && st.wr != null && st.wr >= globalMeanWr + 1.0) {
          for (const c of extractColors(st.colors)) solidColors.add(c)
        }
      }

      const tier =
        strictSignals.length > 0 && hasOffColorSignal
          ? 3
          : strictSignals.length > 0
            ? 2
            : relaxedSignals.length > 0
              ? 1
              : 0

      const topSig = relaxedSignals[0]
      const signalScore = topSig ? topSig.picksLate * 1.4 + (topSig.wr - globalMeanWr) * 0.45 : 0
      const multiColorBonus = solidColors.size >= 2 ? 0.8 : 0
      const closeBonus = wrGap != null && wrGap <= 2.0 ? 0.5 : 0
      const score = signalScore + multiColorBonus + closeBonus + hashJitter(`${draft.aggregate_id}-${p.pick}`, seed) * 0.5

      const entry = {
        tier,
        score,
        spot: {
          id: `${draft.aggregate_id}-p1p${pickNumber}`,
          aggregateId: draft.aggregate_id,
          mode: 'signals' as const,
          packNumber: 1,
          pickNumber,
          options: p.options,
          mythicPick: p.taken,
          priorPicks,
          finalColors: draft.colors,
          rankLabel: formatRank(draft),
          recordLabel: draft.wins != null ? `${draft.wins}-${draft.losses ?? 0}` : null,
          topWrCard,
          topWr,
          secondWr,
          wrGap,
          lateSignals: relaxedSignals,
          seatColors,
        },
      }

      if (!bestForThisDraft || entry.tier > bestForThisDraft.tier || (entry.tier === bestForThisDraft.tier && entry.score > bestForThisDraft.score)) {
        bestForThisDraft = entry
      }
    }

    if (bestForThisDraft) bestPerDraft.push(bestForThisDraft)
  }

  bestPerDraft.sort((a, b) => (b.tier - a.tier) || (b.score - a.score))
  return bestPerDraft.slice(0, targetCount).map((s) => s.spot)
}

/**
 * Computes a card's WR percentile within its pack (0..100).
 * 100 = tied for highest GIH WR in the pack, 0 = lowest.
 */
export function packWrPercentile(
  cardName: string,
  options: string[],
  cardsByName: Map<string, DrillCardStats>,
): number | null {
  const targetWr = cardsByName.get(cardName)?.wr
  if (targetWr == null) return null
  const wrs = options
    .map((o) => cardsByName.get(o)?.wr)
    .filter((w): w is number => w != null)
  if (wrs.length < 2) return 100
  const min = Math.min(...wrs)
  const max = Math.max(...wrs)
  if (max - min < 0.05) return 100
  return Math.round(((targetWr - min) / (max - min)) * 100)
}
