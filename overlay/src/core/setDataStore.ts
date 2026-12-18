/**
 * Supabase SetContext Loader + Local Cache + Combat Tricks / Instant Radar Query.
 *
 * Mirrors `load_set_context()` in `backend/draft-assistant/feature_extractor.py`
 * (including Empirical-Bayes shrinkage SHRINK_K = 400 and exact `card_cost` hybrid mana),
 * plus `arena_id`, `card_type`, `oracle_text`, and `img_count` for live Arena tracking.
 */

import {
  PAIRS,
  WUBRG,
  WUBRG_SET,
  SetContextV2,
  parseManaPips,
  type CardInfo,
  type RawCardMeta,
  type RawSetContext,
} from './draftEngineV2.ts'

export interface SetCacheAdapter {
  read(setCode: string): Promise<RawSetContext | null>
  write(setCode: string, payload: RawSetContext): Promise<void>
}

export interface SupabaseConfig {
  url: string
  anonKey: string
}

const SHRINK_K = 400.0
const WUBRG_ORDER = 'WUBRG'

function extractColors(raw: string | null | undefined): string[] {
  if (!raw) return []
  const uniq = new Set<string>()
  for (const ch of raw.toUpperCase()) {
    if (WUBRG_SET.has(ch)) uniq.add(ch)
  }
  return Array.from(uniq).sort((a, b) => WUBRG_ORDER.indexOf(a) - WUBRG_ORDER.indexOf(b))
}

function canonicalPair(raw: string | null | undefined): string | null {
  const cols = extractColors(raw)
  if (cols.length !== 2) return null
  const key = cols.join('')
  return (PAIRS as readonly string[]).includes(key) ? key : null
}

function maxSingleColorPips(cardCost: string | null | undefined): number {
  if (!cardCost) return 1
  const counts: Record<string, number> = {}
  const re = /\{([WUBRG])\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(cardCost.toUpperCase())) !== null) {
    counts[m[1]] = (counts[m[1]] ?? 0) + 1
  }
  const vals = Object.values(counts)
  return vals.length > 0 ? Math.max(...vals) : 0
}

async function supabaseGetPaged<T>(
  cfg: SupabaseConfig,
  table: string,
  query: string,
): Promise<T[]> {
  const rows: T[] = []
  let start = 0
  const pageSize = 1000
  while (true) {
    const res = await fetch(`${cfg.url}/rest/v1/${table}?${query}`, {
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        Range: `${start}-${start + pageSize - 1}`,
      },
    })
    if (!res.ok) {
      throw new Error(`Supabase ${table} HTTP ${res.status}: ${await res.text()}`)
    }
    const page = (await res.json()) as T[]
    rows.push(...page)
    if (page.length < pageSize) break
    start += pageSize
  }
  return rows
}

export async function fetchSetContextFromSupabase(
  setCode: string,
  cfg: SupabaseConfig,
  format = 'PremierDraft',
): Promise<RawSetContext> {
  const code = setCode.toUpperCase()
  const [cardList, archRows, cardStats, synRows] = await Promise.all([
    supabaseGetPaged<Record<string, unknown>>(
      cfg,
      'card_list',
      `set_code=eq.${code}&select=card_name,arena_id,colors,rarity,card_cmc,card_type,card_cost,oracle_text,is_removal,is_mana_producer,produced_colours,support_tags`,
    ),
    supabaseGetPaged<Record<string, unknown>>(
      cfg,
      'archetype_stats',
      `set_code=eq.${code}&format=eq.${format}&select=archetype_name,colors,win_rate,games_count`,
    ),
    supabaseGetPaged<Record<string, unknown>>(
      cfg,
      'card_stats',
      `set_code=eq.${code}&format=eq.${format}&select=card_name,filter_context,gih_wr,alsa,img_count,colors,rarity`,
    ),
    supabaseGetPaged<Record<string, unknown>>(
      cfg,
      'synergy_scores',
      `set_code=eq.${code}&format=eq.${format}&lift_score=gte.1.15&select=card_a,card_b,lift_score`,
    ),
  ])

  const allDecks = archRows.find((a) => a.archetype_name === 'All Decks')
  const formatMean = allDecks && Number(allDecks.win_rate) > 0 ? Number(allDecks.win_rate) : 55.0

  const pairBaseline: Record<string, number> = {}
  for (const a of archRows) {
    const rawCol = String(a.colors ?? '')
    if (rawCol.includes('Splash')) continue
    const pair = canonicalPair(rawCol)
    if (pair && Number(a.win_rate) > 0) pairBaseline[pair] = Number(a.win_rate)
  }

  const globalWr: Record<string, number> = {}
  const globalAlsa: Record<string, number> = {}
  const globalImgCount: Record<string, number> = {}
  const fallbackMeta: Record<string, { colors: string[]; rarity: string }> = {}
  const rawPairStats: Record<string, Record<string, { wr: number; n: number }>> = {}

  for (const r of cardStats) {
    const name = String(r.card_name ?? '')
    if (!name) continue
    const ctx = String(r.filter_context ?? '')
    const wr = r.gih_wr != null ? Number(r.gih_wr) : null
    const alsa = r.alsa != null ? Number(r.alsa) : null
    const games = Number(r.img_count ?? 0)

    if (ctx === 'Global') {
      if (wr !== null && wr > 0) globalWr[name] = wr
      if (alsa !== null && alsa > 0) globalAlsa[name] = alsa
      if (games > 0) globalImgCount[name] = games
      fallbackMeta[name] = {
        colors: extractColors(String(r.colors ?? '')),
        rarity: String(r.rarity ?? 'common').toLowerCase(),
      }
    } else {
      const pair = canonicalPair(ctx)
      if (pair && wr !== null && wr > 0 && games >= 40) {
        if (!rawPairStats[name]) rawPairStats[name] = {}
        rawPairStats[name][pair] = { wr, n: games }
      }
    }
  }

  const metaByName = new Map<string, Record<string, unknown>>()
  for (const c of cardList) {
    if (c.card_name) metaByName.set(String(c.card_name), c)
  }

  const allNames = new Set<string>([...metaByName.keys(), ...Object.keys(globalWr)])
  const cardsOut: Record<string, RawCardMeta> = {}
  const arenaIdMap: Record<string, string> = {}
  const cuImgCounts: number[] = []

  for (const name of allNames) {
    const m = metaByName.get(name) ?? {}
    const fb = fallbackMeta[name] ?? { colors: [], rarity: 'common' }
    const cols = extractColors(String(m.colors ?? ''))
    const finalCols = cols.length > 0 ? cols : fb.colors
    const rar = String(m.rarity ?? fb.rarity ?? 'common').toLowerCase()
    const ctype = String(m.card_type ?? '')
    const ctypeLow = ctype.toLowerCase()
    const isLand = ctypeLow.includes('land')
    const isCreature = ctypeLow.includes('creature')
    const isRemoval = Boolean(m.is_removal)
    const prod = extractColors(String(m.produced_colours ?? ''))
    const supTags = Array.isArray(m.support_tags) ? (m.support_tags as string[]) : []
    const isFixer = (Boolean(m.is_mana_producer) && prod.length >= 2) || supTags.includes('land_search')
    const cmc = Number(m.card_cmc ?? 0)
    const cardCost = String(m.card_cost ?? '')
    const maxPips = maxSingleColorPips(cardCost)
    const gwr = globalWr[name] ?? formatMean - 3.0
    const imgCount = globalImgCount[name] ?? null

    if ((rar === 'common' || rar === 'uncommon') && imgCount !== null) {
      cuImgCounts.push(imgCount)
    }

    const arenaId = m.arena_id != null && Number.isFinite(Number(m.arena_id)) ? Number(m.arena_id) : null
    if (arenaId !== null) arenaIdMap[String(arenaId)] = name

    const pairWr: Record<string, number> = {}
    for (const [pair, st] of Object.entries(rawPairStats[name] ?? {})) {
      const alpha = st.n / (st.n + SHRINK_K)
      pairWr[pair] = Math.round((alpha * st.wr + (1.0 - alpha) * gwr) * 1000) / 1000
    }

    cardsOut[name] = {
      colors: finalCols,
      card_cost: cardCost,
      card_type: ctype,
      oracle_text: m.oracle_text ? String(m.oracle_text) : null,
      arena_id: arenaId,
      img_count: imgCount,
      rarity: rar,
      cmc,
      is_land: isLand,
      is_creature: isCreature,
      is_removal: isRemoval,
      is_fixer: isFixer,
      produced: prod,
      max_pips: maxPips,
      wr_global: Math.round(gwr * 1000) / 1000,
      alsa: globalAlsa[name] !== undefined ? Math.round(globalAlsa[name] * 1000) / 1000 : null,
      pair_wr: pairWr,
    }
  }

  const synergy: Record<string, Record<string, number>> = {}
  for (const s of synRows) {
    const a = String(s.card_a ?? '')
    const b = String(s.card_b ?? '')
    const lift = Number(s.lift_score ?? 1.0)
    if (!a || !b || lift <= 1.15) continue
    if (!synergy[a]) synergy[a] = {}
    if (!synergy[b]) synergy[b] = {}
    const rounded = Math.round(lift * 1000) / 1000
    synergy[a][b] = rounded
    synergy[b][a] = rounded
  }

  cuImgCounts.sort((a, b) => a - b)
  const medianImgCount = cuImgCounts.length > 0 ? cuImgCounts[Math.floor(cuImgCounts.length / 2)] : 0

  return {
    set_code: code,
    format_mean: Math.round(formatMean * 1000) / 1000,
    pair_baseline: pairBaseline,
    cards: cardsOut,
    synergy,
    arena_id_map: arenaIdMap,
    median_img_count: medianImgCount,
  }
}

export class SetDataStore {
  private readonly memory = new Map<string, SetContextV2>()
  private readonly cfg: SupabaseConfig | null
  private readonly cache: SetCacheAdapter | null

  constructor(cfg: SupabaseConfig | null, cache: SetCacheAdapter | null = null) {
    this.cfg = cfg
    this.cache = cache
  }

  seedRaw(raw: RawSetContext): SetContextV2 {
    const ctx = new SetContextV2(raw)
    this.memory.set(ctx.setCode, ctx)
    return ctx
  }

  async getSetContext(setCode: string, forceRefresh = false): Promise<SetContextV2> {
    const code = setCode.toUpperCase()
    if (!forceRefresh && this.memory.has(code)) {
      return this.memory.get(code)!
    }

    if (!forceRefresh && this.cache) {
      const cached = await this.cache.read(code)
      if (cached && Object.keys(cached.cards || {}).length > 0) {
        const ctx = new SetContextV2(cached)
        this.memory.set(code, ctx)
        return ctx
      }
    }

    if (!this.cfg || !this.cfg.url || !this.cfg.anonKey) {
      throw new Error(`No Supabase config or cached context available for set ${code}`)
    }

    const raw = await fetchSetContextFromSupabase(code, this.cfg)
    if (this.cache) {
      await this.cache.write(code, raw).catch(() => {})
    }
    const ctx = new SetContextV2(raw)
    this.memory.set(code, ctx)
    return ctx
  }
}

// ─── Combat Tricks & Instant-Speed Radar (for Match Phase) ────────────────────

export interface ThreatRadarCard {
  card: CardInfo
  category: 'removal' | 'trick' | 'counter' | 'flash'
  alreadySeenCount: number
}

/**
 * Filter all instant-speed / flash cards in the set that the opponent could cast right now
 * given their observed colors & open untapped mana, ranked by format relevance (WR & ALSA).
 */
export function getOpponentInstantRadar(
  ctx: SetContextV2,
  opponentColors: ReadonlySet<string>,
  openManaTotal: number,
  openManaByColor: Readonly<Record<string, number>>,
  seenCardCounts: ReadonlyMap<string, number>,
): ThreatRadarCard[] {
  if (openManaTotal <= 0) return []
  const allowedCols = opponentColors.size > 0 ? opponentColors : new Set<string>(WUBRG)

  const results: ThreatRadarCard[] = []
  for (const card of ctx.cards.values()) {
    if (card.isLand || !card.isInstantOrFlash) continue
    if (card.cmc > openManaTotal) continue

    // Check color compatibility against opponent's detected colors
    const pips = parseManaPips(card.cardCost, card.colors)
    const castableInColors = pips.every((pip) => {
      for (const c of pip) {
        if (allowedCols.has(c)) return true
      }
      return false
    })
    if (!castableInColors) continue

    // If we know exact untapped colors, verify at least 1 pip per color can be paid
    const hasExactOpenColors = Object.values(openManaByColor).some((v) => v > 0)
    if (hasExactOpenColors && pips.length > 0) {
      // Quick greedy check: every pip must have at least one matching open color
      const canPayPips = pips.every((pip) => {
        for (const c of pip) {
          if ((openManaByColor[c] ?? 0) > 0) return true
        }
        return false
      })
      if (!canPayPips) continue
    }

    // Filter out unplayable F-tier cards unless opponent already showed one
    const seenCnt = seenCardCounts.get(card.name) ?? 0
    if (seenCnt === 0 && card.wrGlobal < ctx.formatMean - 4.0) continue

    const text = card.oracleText.toLowerCase()
    let category: ThreatRadarCard['category'] = 'flash'
    if (card.isRemoval) category = 'removal'
    else if (text.includes('counter target')) category = 'counter'
    else if (
      card.cardType.toLowerCase().includes('instant') &&
      (text.includes('gets +') || text.includes('indestructible') || text.includes('hexproof') || text.includes('untap') || text.includes('damage'))
    ) {
      category = 'trick'
    } else if (!card.isCreature) {
      category = 'trick'
    }

    results.push({ card, category, alreadySeenCount: seenCnt })
  }

  // Sort: already-seen first, then removal/tricks/counters by ALSA (most played) & WR
  results.sort((a, b) => {
    if (a.alreadySeenCount !== b.alreadySeenCount) return b.alreadySeenCount - a.alreadySeenCount
    const alsaA = a.card.alsa ?? 10
    const alsaB = b.card.alsa ?? 10
    return alsaA - alsaB || b.card.wrGlobal - a.card.wrGlobal
  })

  return results.slice(0, 14)
}
