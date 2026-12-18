/**
 * Arena Player.log State Machine — Unified Driver for all 4 Overlay Modes.
 *
 * Modes:
 *   - IDLE         : Waiting for MTG Arena event / log activity
 *   - DRAFTING     : Live Premier/Quick/Trad Draft with V2 ML scoring, Soft-Lock & Wheel tracking
 *   - DECKBUILDING : Post-P3P14 Draft or Sealed CardPool (`EventGetCoursesV2`) -> Sealed Optimizer builds & Live Diff
 *   - IN_MATCH     : Live GRE library draw odds, remaining lands/removals/bombs & Opponent Tricks Radar
 *   - POST_RUN     : Post-draft V2 Adherence Score + Top 5 Divergent Picks debrief
 *
 * Reuses all verified Arena log patterns from `diary/sync/log-parser.js`, `course-tracker.js`,
 * and `match-tracker.js`. Pure TypeScript — runs identically in Electron Main, Browser Replay, or Node tests.
 */

import {
  PoolStateV2,
  SetContextV2,
  scorePackV2,
  type DraftModelWeightsV2,
  type PackRecommendation,
  type SeatSummary,
} from './draftEngineV2.ts'
import { LiveMatchTracker, type MatchSnapshot } from './matchTracker.ts'
import type { DeckCardQty } from './deckOptimizerBridge.ts'
import { SetDataStore } from './setDataStore.ts'

export type OverlayMode = 'IDLE' | 'DRAFTING' | 'DECKBUILDING' | 'IN_MATCH' | 'POST_RUN'

export interface PickReviewRecord {
  pack: number
  pick: number
  phaseName: string
  options: string[]
  playerPick: string
  playerRank: number
  playerProb: number
  modelTop1: string
  modelTop1Prob: number
  modelTop1Wr: number
  playerPickWr: number
  /** Positive gap = player chose much lower probability card than V2 #1 */
  divergence: number
  topReason: string
}

export interface PostDraftReview {
  setCode: string
  totalPicks: number
  top1AgreementPct: number
  top3AgreementPct: number
  meanLogProb: number
  /** Normalized 0..100 adherence score (calibrated around Top-player mean LL ~ -1.23) */
  adherenceScore: number
  finalSeat: SeatSummary
  divergentPicks: PickReviewRecord[]
}

export interface DraftOverlayState {
  draftId: string
  setCode: string
  format: string
  pack: number
  pick: number
  poolCards: DeckCardQty[]
  currentRecommendation: PackRecommendation | null
  lastPickName: string | null
  pickCount: number
}

export interface DeckbuildingState {
  origin: 'draft' | 'sealed'
  setCode: string
  format: string
  eventName: string
  pool: DeckCardQty[]
  currentArenaDeck: DeckCardQty[]
  wins: number
  losses: number
}

export interface OverlaySnapshot {
  mode: OverlayMode
  activeSetCode: string | null
  activeFormat: string | null
  statusMessage: string
  draft: DraftOverlayState | null
  deckbuilding: DeckbuildingState | null
  match: MatchSnapshot | null
  postDraft: PostDraftReview | null
  eventsProcessed: number
}

const KNOWN_SET_RE = /(?:PremierDraft|QuickDraft|TradDraft|Sealed|ArenaDirect_Sealed|Draft)_([A-Z0-9]{3,4})(?:_|$)/i

function extractSetAndFormat(eventName: string | null | undefined): { setCode: string | null; format: string } {
  if (!eventName) return { setCode: null, format: 'PremierDraft' }
  const m = eventName.match(KNOWN_SET_RE)
  const setCode = m ? m[1].toUpperCase() : null
  let format = 'PremierDraft'
  if (/Sealed/i.test(eventName)) format = 'Sealed'
  else if (/QuickDraft/i.test(eventName)) format = 'QuickDraft'
  else if (/TradDraft/i.test(eventName)) format = 'TradDraft'
  return { setCode, format }
}

function summarizeTopReason(rec: PackRecommendation, cardName: string): string {
  const opt = rec.options.find((o) => o.name === cardName)
  if (!opt) return ''
  const entries: Array<[string, number]> = [
    ['Qualité & Wheel', opt.contributions.qualityAndWheel],
    ['Fit Siège', opt.contributions.seatFit],
    ['Synergie Pool', opt.contributions.synergy],
    ['Courbe / Removal', opt.contributions.curveAndRemoval],
    ['Fixing / Mana', opt.contributions.fixingAndMana],
  ]
  entries.sort((a, b) => b[1] - a[1])
  const best = entries.filter((e) => e[1] > 0.15).slice(0, 2)
  if (best.length === 0) return `GIH WR ${opt.card.wrGlobal.toFixed(1)}%`
  return best.map(([k, v]) => `${k} (+${v.toFixed(1)})`).join(' · ')
}

export class ArenaStateMachine {
  private readonly store: SetDataStore
  private readonly weights: DraftModelWeightsV2
  private readonly matchTracker = new LiveMatchTracker()

  private mode: OverlayMode = 'IDLE'
  private statusMessage = 'En attente de MTG Arena (Draft, Sealed, Match)...'
  private activeSetCode: string | null = null
  private activeFormat: string | null = null
  private activeCtx: SetContextV2 | null = null
  private pendingEventName: string | null = null
  private eventsProcessed = 0

  // Draft internal state
  private draftId: string | null = null
  private poolState: PoolStateV2 | null = null
  private currentPack = 0
  private currentPick = 0
  private currentPackOptions: string[] = []
  private currentRec: PackRecommendation | null = null
  private lastPickName: string | null = null
  /** Pack 0/1/2 -> set of card names seen during picks 0..6 (for exact Wheel tagging on picks 8..13) */
  private seenEarlyByPack: Array<Set<string>> = [new Set(), new Set(), new Set()]
  private pickHistory: PickReviewRecord[] = []

  // Deckbuilding & Post-Draft state
  private deckbuilding: DeckbuildingState | null = null
  private postDraft: PostDraftReview | null = null

  private readonly listeners = new Set<(snap: OverlaySnapshot) => void>()

  constructor(store: SetDataStore, weights: DraftModelWeightsV2) {
    this.store = store
    this.weights = weights
  }

  subscribe(fn: (snap: OverlaySnapshot) => void): () => void {
    this.listeners.add(fn)
    fn(this.getSnapshot())
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    const snap = this.getSnapshot()
    for (const fn of this.listeners) fn(snap)
  }

  reset(): void {
    this.mode = 'IDLE'
    this.statusMessage = 'En attente de MTG Arena (Draft, Sealed, Match)...'
    this.draftId = null
    this.poolState = null
    this.currentPack = 0
    this.currentPick = 0
    this.currentPackOptions = []
    this.currentRec = null
    this.lastPickName = null
    this.seenEarlyByPack = [new Set(), new Set(), new Set()]
    this.pickHistory = []
    this.deckbuilding = null
    this.postDraft = null
    this.eventsProcessed = 0
    this.emit()
  }

  private async ensureContext(setCode: string | null): Promise<SetContextV2 | null> {
    if (!setCode) return this.activeCtx
    const code = setCode.toUpperCase()
    if (this.activeCtx && this.activeCtx.setCode === code) return this.activeCtx
    try {
      this.statusMessage = `Chargement des données ${code}...`
      this.emit()
      const ctx = await this.store.getSetContext(code)
      this.activeCtx = ctx
      this.activeSetCode = code
      this.matchTracker.setContext(ctx)
      return ctx
    } catch (err) {
      this.statusMessage = `Données ${code} indisponibles (${err instanceof Error ? err.message : 'erreur'})`
      this.emit()
      return null
    }
  }

  private resolveCardNames(arenaIds: readonly number[]): string[] {
    const out: string[] = []
    for (const id of arenaIds) {
      if (!Number.isFinite(id)) continue
      const name = this.activeCtx?.resolveArenaId(id)
      out.push(name ?? `Card #${id}`)
    }
    return out
  }

  private resolveEntryCounts(entries: ReadonlyArray<{ cardId?: number; quantity?: number }>): DeckCardQty[] {
    const map = new Map<string, number>()
    for (const e of entries) {
      const id = Number(e.cardId ?? 0)
      const qty = Number(e.quantity ?? 0)
      if (!id || qty <= 0) continue
      const name = this.activeCtx?.resolveArenaId(id) ?? `Card #${id}`
      map.set(name, (map.get(name) ?? 0) + qty)
    }
    return Array.from(map.entries()).map(([name, qty]) => ({ name, qty }))
  }

  /** Feed one raw line from MTG Arena `Player.log`. */
  async processLine(line: string): Promise<void> {
    if (!line || !line.trim()) return

    // 1. EventJoin (captures set code & format early)
    if (line.includes('EventJoin') && line.includes('EventName')) {
      const m = line.match(/\{.*\}/)
      if (m) {
        try {
          const data = JSON.parse(m[0])
          const req = typeof data.request === 'string' ? JSON.parse(data.request) : data.request
          const evName = String(req?.EventName ?? data.EventName ?? '')
          if (/(Draft|Sealed)/i.test(evName)) {
            this.pendingEventName = evName
            const { setCode, format } = extractSetAndFormat(evName)
            this.activeFormat = format
            if (setCode) await this.ensureContext(setCode)
            this.eventsProcessed++
            this.statusMessage = `Événement détecté : ${evName}`
            this.emit()
          }
        } catch {
          // ignore malformed line
        }
      }
      return
    }

    // 2. Draft.Notify (Premier Draft start + pack payload)
    if (line.includes('Draft.Notify') && line.includes('draftId')) {
      const m = line.match(/\{.*\}/)
      if (m) {
        try {
          const data = JSON.parse(m[0])
          await this.handleDraftNotify(data)
        } catch {
          // ignore
        }
      }
      return
    }

    // 3. HumanDraft / DraftPack / BotDraft pack opened
    if (
      (line.includes('HumanDraft') && line.includes('CardsInPack')) ||
      line.includes('DraftPack') ||
      (line.includes('Draft.') && line.includes('PackCards'))
    ) {
      const m = line.match(/\{.*\}/)
      if (m) {
        try {
          const data = JSON.parse(m[0])
          await this.handlePackOpened(data)
        } catch {
          // ignore
        }
      }
      return
    }

    // 4. Card picked (`EventPlayerDraftMakePick` or `BotDraft_DraftPick`)
    if (
      (line.includes('EventPlayerDraftMakePick') && line.includes('GrpIds')) ||
      (line.includes('BotDraft_DraftPick') && line.includes('CardId'))
    ) {
      const m = line.match(/\{.*\}/)
      if (m) {
        try {
          const data = JSON.parse(m[0])
          const req = typeof data.request === 'string' ? JSON.parse(data.request) : data.request ?? data
          const cardId = Array.isArray(req?.GrpIds) ? Number(req.GrpIds[0]) : Number(req?.CardId ?? req?.GrpId ?? 0)
          if (cardId > 0) {
            this.handleCardPicked(cardId)
          }
        } catch {
          // ignore
        }
      }
      return
    }

    // 5. Draft Complete
    if (line.includes('DraftStatus') && line.includes('Complete')) {
      this.handleDraftCompleted()
      return
    }

    // 6. Courses (`{"Courses":[...]}` -> Sealed CardPool, Draft CardPool, live CourseDeck, Wins/Losses)
    const courseIdx = line.indexOf('{"Courses":')
    if (courseIdx >= 0) {
      try {
        const payload = JSON.parse(line.slice(courseIdx))
        if (Array.isArray(payload.Courses)) {
          await this.handleCoursesUpdate(payload.Courses)
        }
      } catch {
        // ignore
      }
      return
    }

    // 7. Match Room & GRE Live Play events
    if (line.includes('matchGameRoomStateChangedEvent') || line.includes('greToClientEvent')) {
      const start = line.indexOf('{')
      if (start >= 0) {
        try {
          const payload = JSON.parse(line.slice(start))
          const room = payload?.matchGameRoomStateChangedEvent?.gameRoomInfo
          const evId = room?.gameRoomConfig?.reservedPlayers?.[0]?.eventId
          if (evId) {
            const { setCode } = extractSetAndFormat(String(evId))
            if (setCode && !this.activeCtx) await this.ensureContext(setCode)
          }
          const changed = this.matchTracker.feedPayload(payload)
          if (changed) {
            this.eventsProcessed++
            const snap = this.matchTracker.getSnapshot()
            if (snap) {
              this.mode = snap.isFinished ? (this.postDraft ? 'POST_RUN' : 'DECKBUILDING') : 'IN_MATCH'
              this.statusMessage = snap.isFinished
                ? `Match terminé (${snap.winner === 'me' ? 'Victoire' : 'Défaite'})`
                : `En partie — Tour ${snap.turnNumber} · ${snap.libraryRemaining} cartes restantes`
              this.emit()
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }

  /** Directly feed a named-card pack (used by Replay & Demo mode when arena_ids aren't needed). */
  startDraftSession(draftId: string, ctx: SetContextV2, format = 'PremierDraft'): void {
    this.activeCtx = ctx
    this.activeSetCode = ctx.setCode
    this.activeFormat = format
    this.matchTracker.setContext(ctx)
    this.draftId = draftId
    this.poolState = new PoolStateV2(ctx, this.weights.seat_softmax_tau, this.weights.pool_strength_sat ?? 35.0)
    this.currentPack = 0
    this.currentPick = 0
    this.currentPackOptions = []
    this.currentRec = null
    this.lastPickName = null
    this.seenEarlyByPack = [new Set(), new Set(), new Set()]
    this.pickHistory = []
    this.postDraft = null
    this.mode = 'DRAFTING'
    this.statusMessage = `Draft ${ctx.setCode} (${format}) en cours`
    this.emit()
  }

  openPackByNames(options: readonly string[], pack0Based: number, pick0Based: number): void {
    if (!this.activeCtx || !this.poolState || options.length === 0) return
    this.currentPack = pack0Based
    this.currentPick = pick0Based
    this.currentPackOptions = [...options]

    // Track packs 1..7 so picks 9..14 can tag exact Wheeled cards
    if (pack0Based >= 0 && pack0Based <= 2 && pick0Based <= 6) {
      for (const name of options) this.seenEarlyByPack[pack0Based].add(name)
    }

    this.currentRec = scorePackV2(
      this.activeCtx,
      this.poolState,
      this.weights,
      options,
      pack0Based,
      pick0Based,
      this.seenEarlyByPack[pack0Based],
    )
    this.mode = 'DRAFTING'
    this.eventsProcessed++
    this.statusMessage = `${this.activeCtx.setCode} · P${pack0Based + 1}P${pick0Based + 1} (${options.length} cartes)`
    this.emit()
  }

  recordPickByName(cardName: string): void {
    if (!this.activeCtx || !this.poolState) return

    // Record pick divergence for Post-Draft review BEFORE mutating PoolState
    if (this.currentRec && this.currentRec.options.length >= 2) {
      const top1 = this.currentRec.options[0]
      const chosenOpt = this.currentRec.options.find((o) => o.name === cardName)
      if (chosenOpt && top1) {
        this.pickHistory.push({
          pack: this.currentPack,
          pick: this.currentPick,
          phaseName: this.currentRec.phaseName,
          options: [...this.currentPackOptions],
          playerPick: cardName,
          playerRank: chosenOpt.rank,
          playerProb: chosenOpt.prob,
          modelTop1: top1.name,
          modelTop1Prob: top1.prob,
          modelTop1Wr: top1.card.wrGlobal,
          playerPickWr: chosenOpt.card.wrGlobal,
          divergence: Math.max(0, top1.prob - chosenOpt.prob),
          topReason: summarizeTopReason(this.currentRec, top1.name),
        })
      }
    }

    // Causal Pack-1 openness update AFTER scoring current booster (exact V2 parity)
    if (this.currentPackOptions.length >= 2) {
      this.poolState.observePack(this.currentPackOptions, this.currentPack, this.currentPick)
    }
    this.poolState.add(cardName)
    this.lastPickName = cardName
    this.eventsProcessed++
    this.emit()
  }

  finishDraft(): void {
    if (!this.activeCtx || !this.poolState) return
    const poolList: DeckCardQty[] = Array.from(this.poolState.cardCounts.entries()).map(([name, qty]) => ({
      name,
      qty,
    }))
    const totalDrafted = this.poolState.cards.length
    this.postDraft = this.computePostDraftReview()

    // Only overwrite deckbuilding pool if this is a full draft (>=20 cards);
    // otherwise preserve any richer Course CardPool and transition directly to Post-Draft Review!
    if (totalDrafted >= 20 || !this.deckbuilding) {
      this.deckbuilding = {
        origin: 'draft',
        setCode: this.activeCtx.setCode,
        format: this.activeFormat ?? 'PremierDraft',
        eventName: this.pendingEventName ?? `${this.activeFormat ?? 'PremierDraft'}_${this.activeCtx.setCode}`,
        pool: poolList,
        currentArenaDeck: this.deckbuilding?.currentArenaDeck ?? [],
        wins: this.deckbuilding?.wins ?? 0,
        losses: this.deckbuilding?.losses ?? 0,
      }
    }
    this.mode = totalDrafted >= 20 ? 'DECKBUILDING' : 'POST_RUN'
    this.statusMessage =
      totalDrafted >= 20
        ? `Draft ${this.activeCtx.setCode} terminé (${totalDrafted} cartes) — Builds prêts`
        : `Draft ${this.activeCtx.setCode} terminé (${totalDrafted} picks) — Bilan V2 prêt`
    this.emit()
  }

  private async handleDraftNotify(data: Record<string, unknown>): Promise<void> {
    const newId = String(data.draftId ?? data.Id ?? '')
    const { setCode, format } = extractSetAndFormat(
      String(data.EventName ?? this.pendingEventName ?? ''),
    )
    const ctx = await this.ensureContext(setCode ?? (data.SetCode ? String(data.SetCode) : null))
    if (!ctx) return

    if (!this.draftId || this.draftId !== newId) {
      this.startDraftSession(newId || `draft-${Date.now()}`, ctx, format)
    }

    if (data.PackCards) {
      await this.handlePackOpened(data)
    }
  }

  private async handlePackOpened(data: Record<string, unknown>): Promise<void> {
    const setFromData = data.SetCode ? String(data.SetCode).toUpperCase() : null
    const { setCode: setFromEv, format } = extractSetAndFormat(this.pendingEventName)
    const ctx = await this.ensureContext(setFromData ?? setFromEv)
    if (!ctx) return

    if (!this.draftId || !this.poolState) {
      this.startDraftSession(String(data.draftId ?? `draft-${Date.now()}`), ctx, format)
    }

    let cardIds: number[] = []
    if (typeof data.PackCards === 'string') {
      cardIds = data.PackCards.split(',').map((s) => parseInt(s.trim(), 10)).filter(Number.isFinite)
    } else if (Array.isArray(data.CardsInPack)) {
      cardIds = (data.CardsInPack as unknown[]).map(Number).filter(Number.isFinite)
    } else if (Array.isArray(data.draftPack)) {
      cardIds = (data.draftPack as unknown[]).map(Number).filter(Number.isFinite)
    }
    if (cardIds.length === 0) return

    // Arena Draft.Notify uses 1-based SelfPack/SelfPick (or PackNumber/PickNumber)
    const rawPack = Number(data.PackNumber ?? data.SelfPack ?? 1)
    const rawPick = Number(data.PickNumber ?? data.SelfPick ?? 1)
    const pack0 = rawPack >= 1 ? rawPack - 1 : rawPack
    const pick0 = rawPick >= 1 ? rawPick - 1 : rawPick

    const names = this.resolveCardNames(cardIds)
    this.openPackByNames(names, pack0, pick0)
  }

  private handleCardPicked(arenaId: number): void {
    if (!this.activeCtx || !this.poolState) return
    const name = this.activeCtx.resolveArenaId(arenaId) ?? `Card #${arenaId}`
    this.recordPickByName(name)
  }

  private handleDraftCompleted(): void {
    this.finishDraft()
  }

  private async handleCoursesUpdate(courses: Array<Record<string, unknown>>): Promise<void> {
    const limited = courses.filter((c) => /(Draft|Sealed)/i.test(String(c.InternalEventName ?? '')))
    if (limited.length === 0) return

    // Prefer the most relevant active Limited course (Sealed or active Draft)
    const course = limited[limited.length - 1]
    const evName = String(course.InternalEventName ?? '')
    const { setCode, format } = extractSetAndFormat(evName)
    const ctx = await this.ensureContext(setCode)
    if (!ctx) return

    const poolIds = Array.isArray(course.CardPool) ? (course.CardPool as unknown[]).map(Number).filter(Number.isFinite) : []
    const poolCountMap = new Map<string, number>()
    for (const name of this.resolveCardNames(poolIds)) {
      poolCountMap.set(name, (poolCountMap.get(name) ?? 0) + 1)
    }
    const poolCards = Array.from(poolCountMap.entries()).map(([name, qty]) => ({ name, qty }))

    const courseDeck = course.CourseDeck as { MainDeck?: Array<{ cardId?: number; quantity?: number }> } | undefined
    const mainEntries = this.resolveEntryCounts(courseDeck?.MainDeck ?? [])

    // Feed maindeck directly into LiveMatchTracker so Match Phase knows the exact 40-card deck!
    if (mainEntries.length > 0) {
      this.matchTracker.setMainDeck(mainEntries)
    }

    const wins = Number(course.CurrentWins ?? 0)
    const losses = Number(course.CurrentLosses ?? 0)
    const isSealed = /Sealed/i.test(evName) || poolIds.length >= 60

    if (poolCards.length >= 30) {
      this.deckbuilding = {
        origin: isSealed ? 'sealed' : 'draft',
        setCode: ctx.setCode,
        format,
        eventName: evName,
        pool: poolCards,
        currentArenaDeck: mainEntries,
        wins,
        losses,
      }
      if (this.mode === 'IDLE' || (isSealed && this.mode !== 'IN_MATCH')) {
        this.mode = 'DECKBUILDING'
        this.statusMessage = isSealed
          ? `Pool Sealed ${ctx.setCode} détecté (${poolIds.length} cartes) — Optimiseur prêt`
          : `Deck ${ctx.setCode} (${wins}-${losses}) synchronisé`
      }
      this.eventsProcessed++
      this.emit()
    }
  }

  private computePostDraftReview(): PostDraftReview | null {
    if (!this.activeCtx || !this.poolState || this.pickHistory.length === 0) return null
    const n = this.pickHistory.length
    let top1Cnt = 0
    let top3Cnt = 0
    let llSum = 0
    for (const r of this.pickHistory) {
      if (r.playerRank === 1) top1Cnt++
      if (r.playerRank <= 3) top3Cnt++
      llSum += Math.log(Math.max(1e-6, r.playerProb))
    }
    const meanLp = llSum / n
    // Map mean log-prob [-2.2 .. -0.8] smoothly to a 0..100 adherence score (Top avg ~ -1.22 -> ~75)
    const adherenceScore = Math.round(Math.max(0, Math.min(100, ((meanLp + 2.35) / 1.55) * 100)))

    const divergentPicks = this.pickHistory
      .filter((r) => r.playerRank > 1)
      .sort((a, b) => b.divergence - a.divergence)
      .slice(0, 5)

    return {
      setCode: this.activeCtx.setCode,
      totalPicks: n,
      top1AgreementPct: Math.round((top1Cnt / n) * 1000) / 10,
      top3AgreementPct: Math.round((top3Cnt / n) * 1000) / 10,
      meanLogProb: Math.round(meanLp * 1000) / 1000,
      adherenceScore,
      finalSeat: this.poolState.getSeatSummary(),
      divergentPicks,
    }
  }

  getSnapshot(): OverlaySnapshot {
    const poolCards: DeckCardQty[] = this.poolState
      ? Array.from(this.poolState.cardCounts.entries()).map(([name, qty]) => ({ name, qty }))
      : []

    return {
      mode: this.mode,
      activeSetCode: this.activeSetCode,
      activeFormat: this.activeFormat,
      statusMessage: this.statusMessage,
      draft: this.draftId
        ? {
            draftId: this.draftId,
            setCode: this.activeSetCode ?? '',
            format: this.activeFormat ?? 'PremierDraft',
            pack: this.currentPack,
            pick: this.currentPick,
            poolCards,
            currentRecommendation: this.currentRec,
            lastPickName: this.lastPickName,
            pickCount: this.poolState?.cards.length ?? 0,
          }
        : null,
      deckbuilding: this.deckbuilding,
      match: this.matchTracker.getSnapshot(),
      postDraft: this.postDraft,
      eventsProcessed: this.eventsProcessed,
    }
  }
}
