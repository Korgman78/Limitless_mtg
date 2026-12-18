/**
 * Deckbuilding & Sealed Optimizer Bridge.
 *
 * 1. Primary path: calls Limitless MTG's production `sealed-optimizer` Edge Function
 *    (which runs `sealedOptimizerCore.ts` with full trophy skeletons, dependency tags,
 *    and Karsten mana math).
 * 2. Instant Local Fallback: pure deterministic TypeScript optimizer using `SetContextV2`
 *    (pair_wr, synergy lifts, curve & removal balance, Karsten basic land split) so the
 *    overlay works in < 15ms even offline or during local replay testing!
 * 3. Live Diff vs current Arena deck + 1-click MTGA clipboard export.
 */

import { PAIRS, PAIR_SETS, SetContextV2, type ColorPair } from './draftEngineV2.ts'
import type { SupabaseConfig } from './setDataStore.ts'

export interface DeckCardQty {
  name: string
  qty: number
}

export interface OptimizedBuild {
  id: string
  label: string
  mainColors: string[]
  splashColors: string[]
  score: number // 0..10 scale
  expectedWr: number
  source: 'edge-function' | 'local-engine'
  mainDeck: DeckCardQty[]
  lands: DeckCardQty[]
  sideboard: DeckCardQty[]
  stats: {
    spells: number
    creatures: number
    removals: number
    fixers: number
    avgCmc: number
    curve: [number, number, number, number] // <=2, 3, 4, 5+
  }
  topSynergies: Array<{ a: string; b: string; lift: number }>
}

export interface LiveDeckDiff {
  toAdd: DeckCardQty[]
  toCut: DeckCardQty[]
  matchedCount: number
  totalBuildSpells: number
}

const COLOR_TO_BASIC: Record<string, string> = {
  W: 'Plains',
  U: 'Island',
  B: 'Swamp',
  R: 'Mountain',
  G: 'Forest',
}

const BASIC_NAMES = new Set(Object.values(COLOR_TO_BASIC))

export function poolToMtgaText(pool: ReadonlyArray<DeckCardQty>): string {
  const lines = ['Deck']
  for (const item of pool) {
    if (item.qty > 0 && !BASIC_NAMES.has(item.name)) {
      lines.push(`${item.qty} ${item.name}`)
    }
  }
  return lines.join('\n')
}

export function buildToMtgaClipboard(build: OptimizedBuild): string {
  const lines = ['Deck']
  for (const c of build.mainDeck) lines.push(`${c.qty} ${c.name}`)
  for (const l of build.lands) lines.push(`${l.qty} ${l.name}`)
  if (build.sideboard.length > 0) {
    lines.push('', 'Sideboard')
    for (const s of build.sideboard) lines.push(`${s.qty} ${s.name}`)
  }
  return lines.join('\n')
}

export function computeDeckDiff(
  build: OptimizedBuild,
  currentArenaDeck: ReadonlyArray<DeckCardQty>,
): LiveDeckDiff {
  const target = new Map<string, number>()
  for (const c of build.mainDeck) target.set(c.name, (target.get(c.name) ?? 0) + c.qty)
  for (const l of build.lands) {
    if (!BASIC_NAMES.has(l.name)) target.set(l.name, (target.get(l.name) ?? 0) + l.qty)
  }

  const current = new Map<string, number>()
  for (const c of currentArenaDeck) {
    if (BASIC_NAMES.has(c.name)) continue
    current.set(c.name, (current.get(c.name) ?? 0) + c.qty)
  }

  const toAdd: DeckCardQty[] = []
  const toCut: DeckCardQty[] = []
  let matchedCount = 0
  let totalBuildSpells = 0

  for (const [name, tQty] of target.entries()) {
    totalBuildSpells += tQty
    const cQty = current.get(name) ?? 0
    matchedCount += Math.min(tQty, cQty)
    if (tQty > cQty) toAdd.push({ name, qty: tQty - cQty })
  }
  for (const [name, cQty] of current.entries()) {
    const tQty = target.get(name) ?? 0
    if (cQty > tQty) toCut.push({ name, qty: cQty - tQty })
  }

  toAdd.sort((a, b) => a.name.localeCompare(b.name))
  toCut.sort((a, b) => a.name.localeCompare(b.name))
  return { toAdd, toCut, matchedCount, totalBuildSpells }
}

/**
 * Call production Limitless MTG `sealed-optimizer` Edge Function (returns top 2–3 builds).
 * Falls back cleanly to `optimizePoolLocally()` if offline or timed out.
 */
export async function optimizePoolForOverlay(
  ctx: SetContextV2,
  pool: ReadonlyArray<DeckCardQty>,
  cfg: SupabaseConfig | null,
  format = 'PremierDraft',
  timeoutMs = 12000,
): Promise<OptimizedBuild[]> {
  if (cfg?.url && cfg?.anonKey) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const res = await fetch(`${cfg.url}/functions/v1/sealed-optimizer`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`,
        },
        body: JSON.stringify({
          setCode: ctx.setCode,
          format,
          poolText: poolToMtgaText(pool),
          mode: 'fast',
        }),
      })
      clearTimeout(timer)
      if (res.ok) {
        const data = (await res.json()) as {
          builds?: Array<{
            archetype?: string
            mainColors?: string[]
            splashColors?: string[]
            score?: number
            deck?: DeckCardQty[]
            lands?: DeckCardQty[]
            sideboard?: DeckCardQty[]
          }>
        }
        if (Array.isArray(data.builds) && data.builds.length > 0) {
          return data.builds.slice(0, 3).map((b, idx) => {
            const mainDeck = (b.deck ?? []).filter((c) => !ctx.getCard(c.name).isLand && !BASIC_NAMES.has(c.name))
            const lands = [
              ...(b.lands ?? []),
              ...(b.deck ?? []).filter((c) => ctx.getCard(c.name).isLand && !BASIC_NAMES.has(c.name)),
            ]
            const side = b.sideboard ?? []
            return hydrateBuildStats(ctx, {
              id: `edge-${idx}`,
              label: b.archetype ?? `${(b.mainColors ?? []).join('')}${b.splashColors?.length ? ` + ${b.splashColors.join('')}` : ''}`,
              mainColors: b.mainColors ?? [],
              splashColors: b.splashColors ?? [],
              score: Math.round((Number(b.score ?? 7.5)) * 10) / 10,
              source: 'edge-function',
              mainDeck,
              lands,
              sideboard: side,
            })
          })
        }
      }
    } catch {
      // Fall through cleanly to local engine
    }
  }
  return optimizePoolLocally(ctx, pool)
}

/** Fast (<15ms) deterministic local pool optimizer across all 10 pairs (+ disciplined single-pip splash). */
export function optimizePoolLocally(
  ctx: SetContextV2,
  pool: ReadonlyArray<DeckCardQty>,
): OptimizedBuild[] {
  const flatCards: string[] = []
  for (const item of pool) {
    if (BASIC_NAMES.has(item.name)) continue
    for (let k = 0; k < item.qty; k++) flatCards.push(item.name)
  }

  const candidates: OptimizedBuild[] = []

  for (let pi = 0; pi < 10; pi++) {
    const pair = PAIRS[pi]
    const pset = PAIR_SETS[pi]
    const mainCols = pair.split('')

    // Separate non-basic lands, clean spells, and premium 1-pip splash candidates
    const nonBasicLands: Array<{ name: string; score: number }> = []
    const cleanSpells: Array<{ name: string; score: number }> = []
    const splashSpells: Array<{ name: string; score: number; splashColor: string }> = []

    let fixerSources = 0
    for (const name of flatCards) {
      const c = ctx.getCard(name)
      const wr = c.pairWrArr[pi]
      if (c.isLand) {
        if (c.pairCompat[pi] >= 0.45) {
          nonBasicLands.push({ name, score: wr + (c.pairCompat[pi] >= 0.85 ? 2.5 : 0.5) })
          if (c.isFixer) fixerSources += c.produced.size >= 4 ? 1.0 : 0.6
        }
        continue
      }
      if (c.pairClean[pi] >= 0.8) {
        const remBonus = c.isRemoval ? 0.9 : 0
        const curveBonus = c.cmc <= 2 ? 0.5 : c.cmc >= 6 ? -0.6 : 0
        cleanSpells.push({ name, score: wr + remBonus + curveBonus })
        if (c.isFixer) fixerSources += 0.8
      } else if (c.pairCompat[pi] >= 0.2 && c.cmc >= 3 && wr >= ctx.formatMean + 2.5) {
        const offCol = c.colors.find((col) => !pset.has(col))
        if (offCol) {
          splashSpells.push({ name, score: wr - 1.8, splashColor: offCol })
        }
      }
    }

    if (cleanSpells.length < 15) continue

    cleanSpells.sort((a, b) => b.score - a.score)
    splashSpells.sort((a, b) => b.score - a.score)
    nonBasicLands.sort((a, b) => b.score - a.score)

    // Choose at most 2 splashes of 1 color if we have >= 1.5 fixing sources & splash is genuinely better than 23rd playable
    const chosenSplashes: typeof splashSpells = []
    const splashColors = new Set<string>()
    if (fixerSources >= 1.2 && splashSpells.length > 0) {
      const topSplashColor = splashSpells[0].splashColor
      const cutLine = cleanSpells[Math.min(22, cleanSpells.length - 1)]?.score ?? ctx.formatMean
      for (const sp of splashSpells) {
        if (sp.splashColor === topSplashColor && sp.score > cutLine + 1.2 && chosenSplashes.length < 2) {
          chosenSplashes.push(sp)
          splashColors.add(sp.splashColor)
        }
      }
    }

    const targetSpells = 23
    const chosenSpells = [
      ...chosenSplashes.map((s) => s.name),
      ...cleanSpells.slice(0, targetSpells - chosenSplashes.length).map((s) => s.name),
    ]

    // Pick up to 3 on-color non-basic lands, fill rest to 17 with Karsten pip-proportional basics
    const chosenNonBasics = nonBasicLands.slice(0, 3).map((l) => l.name)
    const basicsNeeded = Math.max(0, 17 - chosenNonBasics.length)

    // Count pips per color across chosen spells
    const pipCounts: Record<string, number> = {}
    for (const col of mainCols) pipCounts[col] = 1
    for (const col of splashColors) pipCounts[col] = 0
    for (const name of chosenSpells) {
      const c = ctx.getCard(name)
      for (const col of c.colors) {
        if (col in pipCounts) pipCounts[col] += Math.max(1, c.maxPips)
      }
    }

    const landCounts = new Map<string, number>()
    for (const nb of chosenNonBasics) landCounts.set(nb, (landCounts.get(nb) ?? 0) + 1)

    let remBasics = basicsNeeded
    for (const sc of splashColors) {
      const addSplashBasics = fixerSources >= 2.5 ? 1 : 2
      const alloc = Math.min(remBasics, addSplashBasics)
      if (alloc > 0) {
        const bName = COLOR_TO_BASIC[sc]
        landCounts.set(bName, (landCounts.get(bName) ?? 0) + alloc)
        remBasics -= alloc
      }
    }

    const pA = pipCounts[mainCols[0]] ?? 1
    const pB = pipCounts[mainCols[1]] ?? 1
    const nA = Math.max(5, Math.min(remBasics - 5, Math.round((remBasics * pA) / (pA + pB))))
    const nB = remBasics - nA
    if (nA > 0) landCounts.set(COLOR_TO_BASIC[mainCols[0]], (landCounts.get(COLOR_TO_BASIC[mainCols[0]]) ?? 0) + nA)
    if (nB > 0) landCounts.set(COLOR_TO_BASIC[mainCols[1]], (landCounts.get(COLOR_TO_BASIC[mainCols[1]]) ?? 0) + nB)

    // Count spells & sideboard
    const mainMap = new Map<string, number>()
    for (const n of chosenSpells) mainMap.set(n, (mainMap.get(n) ?? 0) + 1)
    const usedNonBasics = new Map<string, number>()
    for (const n of chosenNonBasics) usedNonBasics.set(n, (usedNonBasics.get(n) ?? 0) + 1)

    const sideMap = new Map<string, number>()
    for (const item of pool) {
      if (BASIC_NAMES.has(item.name)) continue
      const used = (mainMap.get(item.name) ?? 0) + (usedNonBasics.get(item.name) ?? 0)
      if (item.qty > used) sideMap.set(item.name, item.qty - used)
    }

    const mainDeck = Array.from(mainMap.entries()).map(([name, qty]) => ({ name, qty }))
    const lands = Array.from(landCounts.entries()).map(([name, qty]) => ({ name, qty }))
    const sideboard = Array.from(sideMap.entries()).map(([name, qty]) => ({ name, qty }))

    const built = hydrateBuildStats(ctx, {
      id: `local-${pair}`,
      label: splashColors.size > 0 ? `${pair} + ${Array.from(splashColors).join('')}` : pair,
      mainColors: mainCols,
      splashColors: Array.from(splashColors),
      score: 0,
      source: 'local-engine',
      mainDeck,
      lands,
      sideboard,
    })

    // Composite 0..10 score (WR + synergy + removal + curve balance - splash tax)
    const wrDelta = built.expectedWr - ctx.formatMean
    const synBonus = built.topSynergies.reduce((acc, s) => acc + Math.min(0.8, s.lift - 1.0), 0) * 0.25
    const remBonus = Math.min(5, built.stats.removals) * 0.14
    const crePen = built.stats.creatures < 12 ? (12 - built.stats.creatures) * 0.22 : 0
    const twoDropPen = built.stats.curve[0] < 5 ? (5 - built.stats.curve[0]) * 0.18 : 0
    const splashPen = splashColors.size > 0 && fixerSources < 2 ? 0.35 : 0
    built.score = Math.round(Math.max(1.0, Math.min(10.0, 6.8 + wrDelta * 0.55 + synBonus + remBonus - crePen - twoDropPen - splashPen)) * 10) / 10

    candidates.push(built)
  }

  candidates.sort((a, b) => b.score - a.score)
  return candidates.slice(0, 3)
}

function hydrateBuildStats(
  ctx: SetContextV2,
  partial: Omit<OptimizedBuild, 'expectedWr' | 'stats' | 'topSynergies'>,
): OptimizedBuild {
  const curve: [number, number, number, number] = [0, 0, 0, 0]
  let spells = 0
  let creatures = 0
  let removals = 0
  let fixers = 0
  let cmcSum = 0
  let wrSum = 0
  const pairKey = partial.mainColors.length === 2 ? partial.mainColors.join('') as ColorPair : null
  const pi = pairKey ? PAIRS.indexOf(pairKey) : -1

  const spellNames: string[] = []
  for (const item of partial.mainDeck) {
    const c = ctx.getCard(item.name)
    spells += item.qty
    if (c.isCreature) creatures += item.qty
    if (c.isRemoval) removals += item.qty
    if (c.isFixer) fixers += item.qty
    cmcSum += c.cmc * item.qty
    curve[c.cmcBucket] += item.qty
    const wr = pi >= 0 ? c.pairWrArr[pi] : c.wrGlobal
    wrSum += wr * item.qty
    spellNames.push(item.name)
  }
  for (const l of partial.lands) {
    if (ctx.getCard(l.name).isFixer) fixers += l.qty
  }

  // Top internal synergy pairs inside the deck
  const synPairs: Array<{ a: string; b: string; lift: number }> = []
  const uniqSpells = Array.from(new Set(spellNames))
  for (let i = 0; i < uniqSpells.length; i++) {
    const a = uniqSpells[i]
    const mapA = ctx.synergy[a]
    if (!mapA) continue
    for (let j = i + 1; j < uniqSpells.length; j++) {
      const b = uniqSpells[j]
      if (b in mapA && mapA[b] >= 1.25) {
        synPairs.push({ a, b, lift: mapA[b] })
      }
    }
  }
  synPairs.sort((x, y) => y.lift - x.lift)

  return {
    ...partial,
    expectedWr: spells > 0 ? Math.round((wrSum / spells) * 10) / 10 : ctx.formatMean,
    stats: {
      spells,
      creatures,
      removals,
      fixers,
      avgCmc: spells > 0 ? Math.round((cmcSum / spells) * 100) / 100 : 0,
      curve,
    },
    topSynergies: synPairs.slice(0, 5),
  }
}
