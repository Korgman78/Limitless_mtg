/**
 * Limitless MTG Draft Engine V2 — Pure deterministic TypeScript port.
 *
 * 1:1 mirror of `backend/draft-assistant/feature_extractor.py` (V2: 18 pruned features,
 * 4 phases, Soft-Lock tau=3.0, exact Hybrid Mana parsing, causal Pack-1 table openness,
 * smooth EV-safe wheel scarcity).
 *
 * Verified to < 1e-5 parity against `backend/draft-assistant/artifacts/parity_fixtures.json`.
 */

export const PAIRS = ['WU', 'WB', 'WR', 'WG', 'UB', 'UR', 'UG', 'BR', 'BG', 'RG'] as const
export type ColorPair = (typeof PAIRS)[number]
export const WUBRG = ['W', 'U', 'B', 'R', 'G'] as const
export type ManaColor = (typeof WUBRG)[number]

export const WUBRG_SET = new Set<string>(WUBRG)
export const WUBRG_IDX: Record<string, number> = { W: 0, U: 1, B: 2, R: 3, G: 4 }
export const PAIR_SETS: ReadonlyArray<ReadonlySet<string>> = PAIRS.map((p) => new Set(p.split('')))

export const PHASES = [
  { name: 'P1P1-P1P4', pickMin: 0, pickMax: 3 },
  { name: 'P1P5-P1P10', pickMin: 4, pickMax: 9 },
  { name: 'P1P11-P2P6', pickMin: 10, pickMax: 19 },
  { name: 'P2P7-P3P14', pickMin: 20, pickMax: 44 },
] as const

export const FEATURE_NAMES = [
  'wr_global',
  'wr_in_seat',
  'wr_trap',
  'on_color_fit',
  'equity_match',
  'color_flex',
  'is_gold',
  'is_land',
  'is_fixing',
  'fixing_splash_need',
  'synergy_pool',
  'curve_need',
  'removal_need',
  'playables_pressure',
  'duplicate_pen',
  'table_openness',
  'wheel_scarcity',
  'wheel_x_wr',
] as const

export type FeatureName = (typeof FEATURE_NAMES)[number]
export const N_FEATURES = FEATURE_NAMES.length

export const TARGET_CURVE = [7.5, 5.5, 4.5, 3.5] as const // CMC <=2, 3, 4, 5+
export const SEAT_SOFTMAX_TAU = 3.0
export const POOL_STRENGTH_SAT = 35.0

// ─── Raw serialized schemas (match Python `set_ctx_*.json` & `draft_model_weights.json`) ───

export interface RawCardMeta {
  colors: string[]
  card_cost?: string
  card_type?: string
  oracle_text?: string | null
  arena_id?: number | null
  img_count?: number | null
  rarity: string
  cmc: number
  is_land: boolean
  is_creature: boolean
  is_removal: boolean
  is_fixer: boolean
  produced: string[]
  max_pips: number
  wr_global: number
  alsa: number | null
  pair_wr: Record<string, number>
}

export interface RawSetContext {
  set_code: string
  format_mean: number
  pair_baseline: Record<string, number>
  cards: Record<string, RawCardMeta>
  synergy: Record<string, Record<string, number>>
  /** Optional arenaId -> card_name index (populated by live Supabase setDataStore) */
  arena_id_map?: Record<string, string>
  /** Median img_count across commons/uncommons (for Day 0–2 confidence badge) */
  median_img_count?: number
}

export interface DraftModelWeightsV2 {
  version: number
  format: string
  trained_at: string
  trained_sets: string[]
  seat_softmax_tau: number
  pool_strength_sat?: number
  feature_names: string[]
  phases: Array<{
    name: string
    pick_min: number
    pick_max: number
    weights: Record<string, number>
  }>
  cv_summary?: Record<string, unknown>
}

// ─── Compiled runtime CardInfo & SetContext ───────────────────────────────────

export interface CardInfo {
  name: string
  colors: string[]
  colorSet: ReadonlySet<string>
  cardCost: string
  cardType: string
  oracleText: string
  arenaId: number | null
  imgCount: number | null
  isHybrid: boolean
  rarity: string
  isRm: boolean
  cmc: number
  cmcBucket: number
  isLand: boolean
  isCreature: boolean
  isRemoval: boolean
  isFixer: boolean
  isInstantOrFlash: boolean
  produced: ReadonlySet<string>
  maxPips: number
  wrGlobal: number
  alsa: number | null
  pairWr: Record<string, number>
  pairWrArr: number[]    // length 10 aligned with PAIRS
  pairCompat: number[]   // length 10: 1.0 clean/hybrid, 0.25 1-color 1-pip splash, 0.0 off
  pairClean: number[]    // length 10: 1.0 cleanly castable
  colorFlex: number
}

export function phaseOfPick(pack: number, pick: number, packSize = 14): number {
  const overall = pack * packSize + pick
  for (let i = 0; i < PHASES.length; i++) {
    if (overall >= PHASES[i].pickMin && overall <= PHASES[i].pickMax) return i
  }
  return PHASES.length - 1
}

export function parseManaPips(manaCost: string | undefined | null, fallbackColors: readonly string[]): Set<string>[] {
  if (manaCost && manaCost.length > 0) {
    const front = manaCost.split('//')[0]
    const pips: Set<string>[] = []
    const re = /\{([^}]+)\}/g
    let match: RegExpExecArray | null
    while ((match = re.exec(front)) !== null) {
      const tok = match[1]
      const parts = tok.split('/').map((p) => p.trim().toUpperCase())
      const cols = new Set(parts.filter((p) => WUBRG_SET.has(p)))
      if (cols.size === 0) continue
      if (tok.includes('/') && parts.some((p) => /^\d+$/.test(p) || p === 'P')) continue
      pips.push(cols)
    }
    return pips
  }
  const out: Set<string>[] = []
  for (const c of fallbackColors) {
    if (WUBRG_SET.has(c)) out.push(new Set([c]))
  }
  return out
}

export function minMissingColors(pips: Set<string>[], allowed: ReadonlySet<string>): [number, number] {
  const missingPips: Set<string>[] = []
  for (const pip of pips) {
    let ok = false
    for (const c of pip) {
      if (allowed.has(c)) {
        ok = true
        break
      }
    }
    if (!ok) missingPips.push(pip)
  }
  if (missingPips.length === 0) return [0, 0]
  for (const c of WUBRG) {
    if (allowed.has(c)) continue
    let coversAll = true
    for (const mp of missingPips) {
      if (!mp.has(c)) {
        coversAll = false
        break
      }
    }
    if (coversAll) return [1, missingPips.length]
  }
  return [2, missingPips.length]
}

function cmcBucket(cmc: number): number {
  if (cmc <= 2) return 0
  if (cmc <= 3) return 1
  if (cmc <= 4) return 2
  return 3
}

function smoothstep(x: number, lo: number, hi: number): number {
  if (x <= lo) return 0.0
  if (x >= hi) return 1.0
  const t = (x - lo) / (hi - lo)
  return t * t * (3.0 - 2.0 * t)
}

export class SetContextV2 {
  readonly setCode: string
  readonly formatMean: number
  readonly pairBaseline: Record<string, number>
  readonly synergy: Record<string, Record<string, number>>
  readonly cards: Map<string, CardInfo>
  readonly arenaIdToName: Map<number, string>
  readonly medianImgCount: number
  private readonly fallback: CardInfo

  constructor(raw: RawSetContext) {
    this.setCode = raw.set_code.toUpperCase()
    this.formatMean = Number(raw.format_mean || 55.0)
    this.pairBaseline = raw.pair_baseline || {}
    this.synergy = raw.synergy || {}
    this.cards = new Map()
    this.arenaIdToName = new Map()
    this.medianImgCount = raw.median_img_count ?? 10000

    if (raw.arena_id_map) {
      for (const [k, v] of Object.entries(raw.arena_id_map)) {
        const id = Number(k)
        if (Number.isFinite(id) && v) this.arenaIdToName.set(id, v)
      }
    }

    for (const [name, c] of Object.entries(raw.cards || {})) {
      const cols = Array.isArray(c.colors) ? c.colors : []
      const cset = new Set(cols)
      const prod = new Set(Array.isArray(c.produced) ? c.produced : [])
      const isLand = Boolean(c.is_land)
      const isFixer = Boolean(c.is_fixer)
      const cardCost = c.card_cost || ''
      const cardType = c.card_type || ''
      const oracleText = c.oracle_text || ''
      const pips = parseManaPips(cardCost, cols)
      const isHybrid = cardCost.includes('/') && pips.some((p) => p.size >= 2)
      const gwr = Number(c.wr_global)
      const rar = (c.rarity || 'common').toLowerCase()
      const pwrMap = c.pair_wr || {}
      const pwrArr = PAIRS.map((p) => (pwrMap[p] !== undefined ? Number(pwrMap[p]) : gwr))

      const compat = new Array<number>(10).fill(0.0)
      const pClean = new Array<number>(10).fill(0.0)
      let cleanPairs = 0

      for (let pi = 0; pi < 10; pi++) {
        const pset = PAIR_SETS[pi]
        if (isLand && isFixer) {
          let overlap = 0
          for (const col of prod) if (pset.has(col)) overlap++
          if (prod.size >= 4) {
            compat[pi] = 0.85
            pClean[pi] = 0.85
            cleanPairs++
          } else if (overlap >= 2) {
            compat[pi] = 1.0
            pClean[pi] = 1.0
            cleanPairs++
          } else if (overlap === 1) {
            compat[pi] = 0.45
            pClean[pi] = 0.45
          }
        } else if (isLand) {
          let subset = true
          for (const col of cset) {
            if (!pset.has(col)) {
              subset = false
              break
            }
          }
          if (cset.size === 0 || subset) compat[pi] = 1.0
        } else {
          if (pips.length === 0) {
            compat[pi] = 1.0
            pClean[pi] = 1.0
            cleanPairs++
          } else {
            const [nMiss, nMissPips] = minMissingColors(pips, pset)
            if (nMiss === 0) {
              compat[pi] = 1.0
              pClean[pi] = 1.0
              cleanPairs++
            } else if (nMiss === 1 && nMissPips === 1) {
              compat[pi] = 0.25
            }
          }
        }
      }

      const cmc = Number(c.cmc || 0)
      const isInstantOrFlash =
        cardType.toLowerCase().includes('instant') ||
        /\bflash\b/i.test(oracleText)

      if (c.arena_id != null && Number.isFinite(Number(c.arena_id))) {
        this.arenaIdToName.set(Number(c.arena_id), name)
      }

      this.cards.set(name, {
        name,
        colors: cols,
        colorSet: cset,
        cardCost,
        cardType,
        oracleText,
        arenaId: c.arena_id ?? null,
        imgCount: c.img_count ?? null,
        isHybrid,
        rarity: rar,
        isRm: rar === 'rare' || rar === 'mythic',
        cmc,
        cmcBucket: cmcBucket(cmc),
        isLand,
        isCreature: Boolean(c.is_creature),
        isRemoval: Boolean(c.is_removal),
        isFixer,
        isInstantOrFlash,
        produced: prod,
        maxPips: Number(c.max_pips ?? 1),
        wrGlobal: gwr,
        alsa: c.alsa !== null && c.alsa !== undefined ? Number(c.alsa) : null,
        pairWr: pwrMap,
        pairWrArr: pwrArr,
        pairCompat: compat,
        pairClean: pClean,
        colorFlex: isLand ? 0.0 : cleanPairs / 10.0,
      })
    }

    this.fallback = {
      name: '__unknown__',
      colors: [],
      colorSet: new Set(),
      cardCost: '',
      cardType: '',
      oracleText: '',
      arenaId: null,
      imgCount: null,
      isHybrid: false,
      rarity: 'common',
      isRm: false,
      cmc: 3.0,
      cmcBucket: 1,
      isLand: false,
      isCreature: false,
      isRemoval: false,
      isFixer: false,
      isInstantOrFlash: false,
      produced: new Set(),
      maxPips: 1,
      wrGlobal: this.formatMean - 3.0,
      alsa: null,
      pairWr: {},
      pairWrArr: new Array<number>(10).fill(this.formatMean - 3.0),
      pairCompat: new Array<number>(10).fill(1.0),
      pairClean: new Array<number>(10).fill(1.0),
      colorFlex: 0.5,
    }
  }

  getCard(name: string): CardInfo {
    return this.cards.get(name) ?? this.fallback
  }

  resolveArenaId(arenaId: number): string | null {
    return this.arenaIdToName.get(arenaId) ?? null
  }
}

// ─── Incremental PoolStateV2 (Soft-Lock + Causal Pack-1 Table Openness) ───────

export class PoolStateV2 {
  readonly ctx: SetContextV2
  readonly tau: number
  readonly sat: number
  readonly cards: CardInfo[] = []
  readonly cardCounts: Map<string, number> = new Map()
  readonly pairEquity: number[] = new Array<number>(10).fill(0.0)
  readonly pairCurve: number[][] = Array.from({ length: 10 }, () => [0, 0, 0, 0])
  readonly pairCreatures: number[] = new Array<number>(10).fill(0.0)
  readonly pairSpells: number[] = new Array<number>(10).fill(0.0)
  readonly pairRemovals: number[] = new Array<number>(10).fill(0.0)
  fixerCount = 0
  splashPressure = 0.0
  readonly colorOpenness: number[] = [0, 0, 0, 0, 0]
  p1PacksSeen = 0

  constructor(ctx: SetContextV2, tau = SEAT_SOFTMAX_TAU, sat = POOL_STRENGTH_SAT) {
    this.ctx = ctx
    this.tau = tau
    this.sat = sat
  }

  /** Restore a causal openness state directly (used in parity tests & replay snapshots). */
  setOpennessState(colorOpenness: readonly number[], p1PacksSeen: number): void {
    for (let i = 0; i < 5; i++) this.colorOpenness[i] = colorOpenness[i] ?? 0
    this.p1PacksSeen = p1PacksSeen
  }

  /** Causal Pack-1 openness update (MUST be called AFTER scoring the current booster, mirroring Python V2). */
  observePack(options: readonly string[], pack: number, pick: number): void {
    if (pack !== 0 || pick < 2 || pick > 10) return
    this.p1PacksSeen += 1
    const pick1b = pick + 1
    const meanWr = this.ctx.formatMean
    for (let k = 0; k < 5; k++) this.colorOpenness[k] *= 0.88

    for (const name of options) {
      const c = this.ctx.getCard(name)
      if (c.isLand || c.colors.length === 0) continue
      const wrEdge = c.wrGlobal - meanWr
      const late = c.alsa !== null ? pick1b - c.alsa : 0.0
      if (wrEdge >= 1.0 || (wrEdge >= 0.0 && late >= 1.5)) {
        const sig = Math.max(0.0, wrEdge / 3.0) * (1.0 + Math.max(0.0, late / 3.0))
        const perCol = sig / c.colors.length
        for (const col of c.colors) {
          const idx = WUBRG_IDX[col]
          if (idx !== undefined) this.colorOpenness[idx] += perCol
        }
      }
    }
  }

  add(cardName: string): void {
    const c = this.ctx.getCard(cardName)
    this.cards.push(c)
    this.cardCounts.set(cardName, (this.cardCounts.get(cardName) ?? 0) + 1)

    // Always use card-intrinsic wrGlobal (zero phantom-color hallucination)
    const quality = Math.max(0.5, c.wrGlobal - (this.ctx.formatMean - 4.0))
    const scale = c.isLand ? 0.65 : 1.0
    const delta = quality * scale
    for (let pi = 0; pi < 10; pi++) {
      this.pairEquity[pi] += c.pairCompat[pi] * delta
    }

    if (!c.isLand) {
      for (let pi = 0; pi < 10; pi++) {
        if (c.pairClean[pi] >= 0.8) {
          this.pairSpells[pi] += 1.0
          this.pairCurve[pi][c.cmcBucket] += 1.0
          if (c.isCreature) this.pairCreatures[pi] += 1.0
          if (c.isRemoval) this.pairRemovals[pi] += 1.0
        }
      }
      if (c.wrGlobal >= this.ctx.formatMean + 2.0 && c.colorSet.size >= 2) {
        this.splashPressure += 1.0
      } else if (c.maxPips >= 2 && c.wrGlobal >= this.ctx.formatMean + 1.0) {
        this.splashPressure += 0.35
      }
    }
    if (c.isFixer) this.fixerCount += 1
  }

  seatWeights(): { weights: number[]; poolStrength: number } {
    if (this.cards.length === 0) {
      return { weights: new Array<number>(10).fill(0.1), poolStrength: 0.0 }
    }
    let maxEq = -Infinity
    for (let pi = 0; pi < 10; pi++) if (this.pairEquity[pi] > maxEq) maxEq = this.pairEquity[pi]
    const ex = new Array<number>(10)
    let sum = 0.0
    for (let pi = 0; pi < 10; pi++) {
      ex[pi] = Math.exp((this.pairEquity[pi] - maxEq) / this.tau)
      sum += ex[pi]
    }
    const weights = ex.map((v) => v / sum)
    const poolStrength = Math.min(1.0, maxEq / this.sat)
    return { weights, poolStrength }
  }

  /** Summary of current Soft-Lock top pairs & seat-weighted curve/removal counts for the HUD. */
  getSeatSummary(): SeatSummary {
    const { weights, poolStrength } = this.seatWeights()
    const rankedPairs = PAIRS.map((pair, pi) => ({ pair, weight: weights[pi] }))
      .sort((a, b) => b.weight - a.weight)

    const curve = [0, 0, 0, 0]
    let spells = 0
    let creatures = 0
    let removals = 0
    for (let pi = 0; pi < 10; pi++) {
      const w = weights[pi]
      spells += w * this.pairSpells[pi]
      creatures += w * this.pairCreatures[pi]
      removals += w * this.pairRemovals[pi]
      for (let b = 0; b < 4; b++) curve[b] += w * this.pairCurve[pi][b]
    }

    return {
      topPairs: rankedPairs.slice(0, 3),
      poolStrength,
      totalCards: this.cards.length,
      seatSpells: Math.round(spells * 10) / 10,
      seatCreatures: Math.round(creatures * 10) / 10,
      seatRemovals: Math.round(removals * 10) / 10,
      fixerCount: this.fixerCount,
      seatCurve: curve.map((v) => Math.round(v * 10) / 10) as [number, number, number, number],
    }
  }
}

export interface SeatSummary {
  topPairs: Array<{ pair: ColorPair; weight: number }>
  poolStrength: number
  totalCards: number
  seatSpells: number
  seatCreatures: number
  seatRemovals: number
  fixerCount: number
  seatCurve: [number, number, number, number]
}

// ─── Feature Extraction (18 V2 features) ──────────────────────────────────────

export function extractPackFeaturesV2(
  ctx: SetContextV2,
  pool: PoolStateV2,
  options: readonly string[],
  pack: number,
  pick: number,
): number[][] {
  const { weights, poolStrength } = pool.seatWeights()
  const meanWr = ctx.formatMean
  const draftProgress = Math.min(1.0, (pack * 14 + pick) / 36.0)

  const seatCurve = [0, 0, 0, 0]
  let seatSpells = 0.0
  let seatRemovals = 0.0
  for (let pi = 0; pi < 10; pi++) {
    const w = weights[pi]
    seatSpells += w * pool.pairSpells[pi]
    seatRemovals += w * pool.pairRemovals[pi]
    for (let b = 0; b < 4; b++) seatCurve[b] += w * pool.pairCurve[pi][b]
  }

  // Standardized causal Pack-1 color openness (population std ddof=0 to match np.std)
  const openNorm = [0, 0, 0, 0, 0]
  const openSum = pool.colorOpenness.reduce((a, b) => a + b, 0)
  if (pool.p1PacksSeen >= 2 && openSum > 0.2) {
    const mu = openSum / 5.0
    let varSum = 0.0
    for (let k = 0; k < 5; k++) {
      const d = pool.colorOpenness[k] - mu
      varSum += d * d
    }
    const sd = Math.max(0.5, Math.sqrt(varSum / 5.0))
    for (let k = 0; k < 5; k++) {
      openNorm[k] = Math.max(-1.5, Math.min(2.0, (pool.colorOpenness[k] - mu) / sd))
    }
  }

  // Top-3 pair indices (matching np.argsort(weights)[-3:])
  const sortedPairIdx = Array.from({ length: 10 }, (_, i) => i).sort((a, b) => weights[a] - weights[b])
  const topPairIndices = sortedPairIdx.slice(-3)
  const synPoolNames: string[] = []
  for (const pc of pool.cards) {
    let maxC = 0.0
    for (const ti of topPairIndices) {
      if (pc.pairCompat[ti] > maxC) maxC = pc.pairCompat[ti]
    }
    if (maxC >= 0.45) synPoolNames.push(pc.name)
  }

  const splashNeedMult = Math.min(1.5, 0.3 + 0.35 * pool.splashPressure)
  const shortfall = Math.max(0.0, (22.0 - seatSpells) / 10.0) * draftProgress

  const out: number[][] = []
  for (const name of options) {
    const c = ctx.getCard(name)
    const wrRel = c.wrGlobal - meanWr
    const wrGlobal = wrRel / 5.0

    let expWr = 0.0
    for (let pi = 0; pi < 10; pi++) expWr += weights[pi] * c.pairWrArr[pi]
    const wrInSeat = (expWr - meanWr) / 5.0

    const wrTrap = Math.min(0.0, wrGlobal + 0.4)

    let rawFit = 0.0
    for (let pi = 0; pi < 10; pi++) rawFit += weights[pi] * c.pairCompat[pi]

    let onColorFit: number
    if (c.isLand && !c.isFixer) {
      onColorFit = 0.25 * rawFit
    } else if (!c.isLand && c.colorSet.size === 0) {
      onColorFit = 0.75
    } else {
      onColorFit = rawFit
    }

    const equityMatch = onColorFit * poolStrength
    const colorFlex = c.colorFlex
    const isGold = !c.isLand && !c.isHybrid && c.colorSet.size >= 2 ? 1.0 : 0.0
    const isLand = c.isLand ? 1.0 : 0.0
    const isFixing = c.isFixer ? 0.4 + 0.6 * rawFit : 0.0
    const fixingSplashNeed = c.isFixer ? isFixing * splashNeedMult : 0.0

    let synVal = 0.0
    if (synPoolNames.length > 0) {
      const cSyn = ctx.synergy[c.name]
      if (cSyn) {
        const lifts: number[] = []
        for (const pn of synPoolNames) {
          if (pn in cSyn) lifts.push(cSyn[pn] - 1.0)
        }
        if (lifts.length > 0) {
          lifts.sort((a, b) => b - a)
          let sumTop5 = 0.0
          for (let k = 0; k < Math.min(5, lifts.length); k++) sumTop5 += lifts[k]
          synVal = Math.log1p(sumTop5)
        }
      }
    }

    let curveNeed = 0.0
    if (!c.isLand && onColorFit >= 0.4) {
      const targetB = TARGET_CURVE[c.cmcBucket]
      const expectedNow = targetB * Math.max(0.25, draftProgress)
      const deficit = (expectedNow - seatCurve[c.cmcBucket]) / Math.max(1.0, targetB)
      curveNeed = Math.max(-1.0, Math.min(1.0, deficit)) * (0.25 + 0.75 * draftProgress)
    }

    const removalNeed = c.isRemoval ? Math.max(0.0, 1.0 - seatRemovals / 5.0) : 0.0
    const playablesPressure = !c.isLand && pack >= 1 ? shortfall * onColorFit : 0.0

    const owned = pool.cardCounts.get(c.name) ?? 0
    let duplicatePen = 0.0
    if (owned > 0 && !c.isLand) {
      const dupScale = !c.isCreature || c.cmc >= 4.0 ? 1.0 : 0.4
      duplicatePen = Math.min(2.0, owned * dupScale)
    }

    let tblOpen = 0.0
    if (!c.isLand && c.colors.length > 0 && pool.p1PacksSeen >= 2) {
      const vals = c.colors
        .filter((col) => col in WUBRG_IDX)
        .map((col) => openNorm[WUBRG_IDX[col]])
      if (vals.length > 0) {
        tblOpen = c.isHybrid
          ? Math.max(...vals)
          : vals.reduce((a, b) => a + b, 0) / vals.length
      }
      if (wrRel < -2.5) tblOpen *= 0.2
    }

    let wheelScarcity = 0.0
    if (c.alsa !== null) {
      const scarcityRaw = Math.max(0.0, Math.min(1.4, (9.0 - c.alsa) / 6.0))
      wheelScarcity = scarcityRaw * smoothstep(wrRel, -2.0, 0.5)
    }
    const wheelXWr = wheelScarcity * Math.max(0.0, wrGlobal + 0.3)

    out.push([
      wrGlobal,
      wrInSeat,
      wrTrap,
      onColorFit,
      equityMatch,
      colorFlex,
      isGold,
      isLand,
      isFixing,
      fixingSplashNeed,
      synVal,
      curveNeed,
      removalNeed,
      playablesPressure,
      duplicatePen,
      tblOpen,
      wheelScarcity,
      wheelXWr,
    ])
  }
  return out
}

// ─── Scoring + Human-Readable Explainability Breakdown ────────────────────────

export interface ScoreContributions {
  /** Card power + anti-trap + wheel urgency */
  qualityAndWheel: number
  /** On-color fit + seat equity + color flex / gold */
  seatFit: number
  /** Pool synergy lift (with top triggering card names) */
  synergy: number
  /** Curve deficit + removal need + playables / duplicate balance */
  curveAndRemoval: number
  /** Lands, fixing & splash-need */
  fixingAndMana: number
}

export interface ScoredOption {
  name: string
  rank: number
  score: number
  prob: number
  card: CardInfo
  seatWr: number
  wrDeltaVsMean: number
  wheelStatus: 'unlikely' | 'possible' | 'likely' | 'unknown'
  wheeledFromEarlier: boolean
  synergyPartners: Array<{ name: string; lift: number }>
  contributions: ScoreContributions
  features: number[]
}

export interface PackRecommendation {
  pack: number
  pick: number
  phaseIndex: number
  phaseName: string
  seat: SeatSummary
  confidence: 'high' | 'medium' | 'low'
  options: ScoredOption[]
}

export function getPhaseWeightVector(weights: DraftModelWeightsV2, phaseIndex: number): number[] {
  const ph = weights.phases[Math.min(phaseIndex, weights.phases.length - 1)]
  return FEATURE_NAMES.map((fn) => Number(ph.weights[fn] ?? 0.0))
}

export function scorePackV2(
  ctx: SetContextV2,
  pool: PoolStateV2,
  weights: DraftModelWeightsV2,
  options: readonly string[],
  pack: number,
  pick: number,
  seenEarlierInPack?: ReadonlySet<string>,
): PackRecommendation {
  // Deduplicate identical card names in a pack while preserving order (mirrors Python)
  const uniqOpts: string[] = []
  const seen = new Set<string>()
  for (const o of options) {
    if (!seen.has(o)) {
      seen.add(o)
      uniqOpts.push(o)
    }
  }

  const phaseIndex = phaseOfPick(pack, pick)
  const wVec = getPhaseWeightVector(weights, phaseIndex)
  const feats = extractPackFeaturesV2(ctx, pool, uniqOpts, pack, pick)
  const { weights: seatW } = pool.seatWeights()

  // Linear dot-product scores + numerically stable softmax
  const scores = feats.map((row) => {
    let s = 0.0
    for (let j = 0; j < N_FEATURES; j++) s += row[j] * wVec[j]
    return s
  })
  const maxS = scores.length > 0 ? Math.max(...scores) : 0
  const exps = scores.map((s) => Math.exp(s - maxS))
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1
  const probs = exps.map((e) => e / sumExp)

  // Center each contribution group relative to pack average so explanations show WHY a card beats the pack!
  const rawGroups = feats.map((f) => ({
    qualityAndWheel:
      f[0] * wVec[0] + f[1] * wVec[1] + f[2] * wVec[2] + f[16] * wVec[16] + f[17] * wVec[17],
    seatFit:
      f[3] * wVec[3] + f[4] * wVec[4] + f[5] * wVec[5] + f[6] * wVec[6] + f[15] * wVec[15],
    synergy: f[10] * wVec[10],
    curveAndRemoval:
      f[11] * wVec[11] + f[12] * wVec[12] + f[13] * wVec[13] + f[14] * wVec[14],
    fixingAndMana: f[7] * wVec[7] + f[8] * wVec[8] + f[9] * wVec[9],
  }))

  const n = Math.max(1, rawGroups.length)
  const avgG = {
    qualityAndWheel: rawGroups.reduce((a, g) => a + g.qualityAndWheel, 0) / n,
    seatFit: rawGroups.reduce((a, g) => a + g.seatFit, 0) / n,
    synergy: rawGroups.reduce((a, g) => a + g.synergy, 0) / n,
    curveAndRemoval: rawGroups.reduce((a, g) => a + g.curveAndRemoval, 0) / n,
    fixingAndMana: rawGroups.reduce((a, g) => a + g.fixingAndMana, 0) / n,
  }

  // Compatible pool cards for synergy partner names
  const sortedPairIdx = Array.from({ length: 10 }, (_, i) => i).sort((a, b) => seatW[a] - seatW[b])
  const topPairIndices = sortedPairIdx.slice(-3)
  const compatPoolNames = Array.from(
    new Set(
      pool.cards
        .filter((pc) => topPairIndices.some((ti) => pc.pairCompat[ti] >= 0.45))
        .map((pc) => pc.name),
    ),
  )

  const pick1b = pick + 1
  const items: ScoredOption[] = uniqOpts.map((name, i) => {
    const c = ctx.getCard(name)
    let seatWr = 0.0
    for (let pi = 0; pi < 10; pi++) seatWr += seatW[pi] * c.pairWrArr[pi]

    let wheelStatus: ScoredOption['wheelStatus'] = 'unknown'
    if (c.alsa !== null && pick <= 6) {
      const wheelPick = pick1b + 8
      if (c.alsa <= wheelPick - 2.2) wheelStatus = 'unlikely'
      else if (c.alsa >= wheelPick - 0.3) wheelStatus = 'likely'
      else wheelStatus = 'possible'
    }

    const synergyPartners: Array<{ name: string; lift: number }> = []
    const cSyn = ctx.synergy[c.name]
    if (cSyn && compatPoolNames.length > 0) {
      for (const pn of compatPoolNames) {
        if (pn in cSyn) synergyPartners.push({ name: pn, lift: cSyn[pn] })
      }
      synergyPartners.sort((a, b) => b.lift - a.lift)
    }

    return {
      name,
      rank: 0,
      score: scores[i],
      prob: probs[i],
      card: c,
      seatWr: Math.round(seatWr * 10) / 10,
      wrDeltaVsMean: Math.round((c.wrGlobal - ctx.formatMean) * 10) / 10,
      wheelStatus,
      wheeledFromEarlier: Boolean(pick >= 8 && seenEarlierInPack?.has(name)),
      synergyPartners: synergyPartners.slice(0, 3),
      contributions: {
        qualityAndWheel: Math.round((rawGroups[i].qualityAndWheel - avgG.qualityAndWheel) * 100) / 100,
        seatFit: Math.round((rawGroups[i].seatFit - avgG.seatFit) * 100) / 100,
        synergy: Math.round((rawGroups[i].synergy - avgG.synergy) * 100) / 100,
        curveAndRemoval: Math.round((rawGroups[i].curveAndRemoval - avgG.curveAndRemoval) * 100) / 100,
        fixingAndMana: Math.round((rawGroups[i].fixingAndMana - avgG.fixingAndMana) * 100) / 100,
      },
      features: feats[i],
    }
  })

  items.sort((a, b) => b.score - a.score)
  items.forEach((it, idx) => {
    it.rank = idx + 1
  })

  // Day 0–2 volume confidence guardrail
  const confidence: PackRecommendation['confidence'] =
    ctx.medianImgCount >= 2000 ? 'high' : ctx.medianImgCount >= 400 ? 'medium' : 'low'

  return {
    pack,
    pick,
    phaseIndex,
    phaseName: PHASES[phaseIndex].name,
    seat: pool.getSeatSummary(),
    confidence,
    options: items,
  }
}
