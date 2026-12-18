/**
 * Live Match Companion Tracker (GRE Zone & Hypergeometric Draw Odds + Opponent Open Mana).
 *
 * Parses MTG Arena `matchGameRoomStateChangedEvent` and `greToClientEvent` messages
 * (validated against `diary/sync/match-tracker.js` real-log patterns) to maintain:
 *  - Exact remaining cards in player's library & hypergeometric draw probabilities
 *  - Summary stats: remaining lands %, removals left, bombs left
 *  - Opponent revealed cards, colors, open untapped mana -> Combat Tricks Radar
 */

import { SetContextV2 } from './draftEngineV2.ts'
import { getOpponentInstantRadar, type ThreatRadarCard } from './setDataStore.ts'

const BASIC_SUBTYPE_TO_COLOR: Record<string, string> = {
  SubType_Plains: 'W',
  SubType_Island: 'U',
  SubType_Swamp: 'B',
  SubType_Mountain: 'R',
  SubType_Forest: 'G',
}

const BASIC_NAME_TO_COLOR: Record<string, string> = {
  Plains: 'W',
  Island: 'U',
  Swamp: 'B',
  Mountain: 'R',
  Forest: 'G',
}

/** Exact hypergeometric probability of drawing >= 1 of `k` copies in `d` draws from `N` cards. */
export function hypergeomAtLeastOne(N: number, k: number, d = 1): number {
  if (N <= 0 || k <= 0 || d <= 0) return 0
  if (k >= N || d >= N) return 1
  let probNone = 1.0
  for (let i = 0; i < d; i++) {
    probNone *= (N - k - i) / (N - i)
  }
  return Math.max(0, Math.min(1, 1.0 - probNone))
}

export interface DeckEntry {
  name: string
  qty: number
  isLand: boolean
  isRemoval: boolean
  isBomb: boolean
  cmc: number
  colors: string[]
  wrGlobal: number
}

export interface LibraryCardRow extends DeckEntry {
  remaining: number
  drawPct1: number // % to draw on next draw step
  drawPct3: number // % within next 3 draws
}

export interface MatchSnapshot {
  matchId: string
  eventName: string | null
  mySeatId: number
  oppSeatId: number
  myName: string
  oppName: string
  turnNumber: number
  gameNumber: number
  libraryRemaining: number
  totalDeckSize: number
  landsRemaining: number
  landDrawPct: number
  removalsRemaining: number
  removalDrawPct: number
  bombsRemaining: number
  bombDrawPct: number
  libraryRows: LibraryCardRow[]
  myGraveyardCount: number
  opponentColors: string[]
  opponentOpenManaTotal: number
  opponentOpenManaByColor: Record<string, number>
  opponentSeenCards: Array<{ name: string; count: number; cmc: number; colors: string[]; cardType: string; isRemoval: boolean }>
  tricksRadar: ThreatRadarCard[]
  isFinished: boolean
  winner: 'me' | 'opponent' | null
}

interface TrackedObject {
  instanceId: number
  grpId: number
  name: string
  ownerSeatId: number
  zoneId: number
  isLand: boolean
  isTapped: boolean
  subtypes: string[]
}

export class LiveMatchTracker {
  private ctx: SetContextV2 | null = null
  private matchId = ''
  private eventName: string | null = null
  private mySeatId = 1
  private oppSeatId = 2
  private myName = 'You'
  private oppName = 'Opponent'
  private turnNumber = 1
  private gameNumber = 1
  private isFinished = false
  private winner: 'me' | 'opponent' | null = null

  /** Full registered maindeck counts (name -> qty) */
  private initialDeck = new Map<string, number>()
  /** Dynamic arenaId -> basic land name learned from GRE subtypes */
  private basicIdMap = new Map<number, string>()

  /** Live GRE state */
  private zoneTypes = new Map<number, { type: string; ownerSeatId?: number }>()
  private objects = new Map<number, TrackedObject>()
  /** Distinct non-library instanceIds of our cards seen in current game */
  private myDrawnInstances = new Map<number, string>()
  /** Distinct instanceIds of opponent cards revealed in current game */
  private oppSeenInstances = new Map<number, string>()
  private oppColors = new Set<string>()
  private oppOpenManaTotal = 0
  private oppOpenManaByColor: Record<string, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 }

  setContext(ctx: SetContextV2): void {
    this.ctx = ctx
  }

  /** Provide the player's current registered 40-card maindeck (name -> qty). */
  setMainDeck(entries: ReadonlyArray<{ name: string; qty: number }>): void {
    this.initialDeck.clear()
    for (const e of entries) {
      if (!e.name || e.qty <= 0) continue
      this.initialDeck.set(e.name, (this.initialDeck.get(e.name) ?? 0) + e.qty)
    }
  }

  resetGame(): void {
    this.zoneTypes.clear()
    this.objects.clear()
    this.myDrawnInstances.clear()
    this.oppSeenInstances.clear()
    this.oppOpenManaTotal = 0
    this.oppOpenManaByColor = { W: 0, U: 0, B: 0, R: 0, G: 0 }
    this.turnNumber = 1
  }

  startMatch(
    matchId: string,
    eventName: string | null,
    players: Array<{ playerName?: string; systemSeatId?: number; teamId?: number }>,
    localPlayerName?: string | null,
  ): void {
    if (this.matchId === matchId && !this.isFinished) return
    this.matchId = matchId
    this.eventName = eventName
    this.gameNumber = 1
    this.isFinished = false
    this.winner = null
    this.oppColors.clear()
    this.resetGame()

    const p1 = players.find((p) => p.systemSeatId === 1) ?? players[0]
    const p2 = players.find((p) => p.systemSeatId === 2) ?? players[1]
    if (localPlayerName && p2?.playerName === localPlayerName) {
      this.mySeatId = p2.systemSeatId ?? 2
      this.oppSeatId = p1?.systemSeatId ?? 1
      this.myName = p2.playerName ?? 'You'
      this.oppName = p1?.playerName ?? 'Opponent'
    } else {
      this.mySeatId = p1?.systemSeatId ?? 1
      this.oppSeatId = p2?.systemSeatId ?? 2
      this.myName = p1?.playerName ?? 'You'
      this.oppName = p2?.playerName ?? 'Opponent'
    }
  }

  private resolveName(grpId: number, subtypes?: string[]): string | null {
    if (subtypes) {
      for (const st of subtypes) {
        if (st in BASIC_SUBTYPE_TO_COLOR) {
          const bName = st.replace('SubType_', '')
          if (!this.basicIdMap.has(grpId)) {
            this.basicIdMap.set(grpId, bName)
            // Retroactively rewrite any unresolved `Card #<grpId>` basic land entries in initialDeck!
            const placeholder = `Card #${grpId}`
            const phQty = this.initialDeck.get(placeholder)
            if (phQty !== undefined) {
              this.initialDeck.delete(placeholder)
              this.initialDeck.set(bName, (this.initialDeck.get(bName) ?? 0) + phQty)
            }
          }
          return bName
        }
      }
    }
    const basic = this.basicIdMap.get(grpId)
    if (basic) return basic
    return this.ctx?.resolveArenaId(grpId) ?? null
  }

  /** Feed a parsed JSON payload from `Player.log`. Returns true if match state changed. */
  feedPayload(payload: Record<string, unknown>): boolean {
    let changed = false

    // 1. Match room start / end
    const room = (payload.matchGameRoomStateChangedEvent as Record<string, unknown> | undefined)
      ?.gameRoomInfo as Record<string, unknown> | undefined
    if (room) {
      const cfg = room.gameRoomConfig as Record<string, unknown> | undefined
      const reserved = cfg?.reservedPlayers as Array<{ playerName?: string; systemSeatId?: number; teamId?: number; eventId?: string }> | undefined
      if (reserved && reserved.length >= 2) {
        const mid = String(cfg?.matchId ?? `match-${Date.now()}`)
        this.startMatch(mid, reserved[0]?.eventId ?? null, reserved)
        changed = true
      }

      const finalRes = room.finalMatchResult as { resultList?: Array<{ scope?: string; winningTeamId?: number }> } | undefined
      if (finalRes?.resultList) {
        const matchEnd = finalRes.resultList.find((r) => r.scope === 'MatchScope_Match')
        if (matchEnd) {
          this.isFinished = true
          this.winner = matchEnd.winningTeamId === this.mySeatId ? 'me' : 'opponent'
          changed = true
        }
      }
    }

    // 2. GRE messages (zones, gameObjects, turn info, seat inference)
    const gre = payload.greToClientEvent as { greToClientMessages?: Array<Record<string, unknown>> } | undefined
    if (!gre?.greToClientMessages) return changed

    for (const msg of gre.greToClientMessages) {
      // Explicit systemSeatIds tells us directly which seat is the local client!
      const seatIds = msg.systemSeatIds as number[] | undefined
      if (Array.isArray(seatIds) && seatIds.length === 1 && (seatIds[0] === 1 || seatIds[0] === 2)) {
        if (seatIds[0] !== this.mySeatId) {
          const prevMyName = this.myName
          this.mySeatId = seatIds[0]
          this.oppSeatId = seatIds[0] === 1 ? 2 : 1
          this.myName = this.oppName
          this.oppName = prevMyName
          changed = true
        }
      }

      const gsm = msg.gameStateMessage as Record<string, unknown> | undefined
      if (!gsm) continue

      const turnInfo = gsm.turnInfo as { turnNumber?: number } | undefined
      if (turnInfo?.turnNumber && turnInfo.turnNumber !== this.turnNumber) {
        if (turnInfo.turnNumber < this.turnNumber) {
          // New game in BO3 match
          this.gameNumber += 1
          this.resetGame()
        }
        this.turnNumber = turnInfo.turnNumber
        changed = true
      }

      const zones = gsm.zones as Array<{ zoneId?: number; type?: string; ownerSeatId?: number }> | undefined
      if (zones) {
        for (const z of zones) {
          if (z.zoneId != null && z.type) {
            this.zoneTypes.set(z.zoneId, { type: z.type, ownerSeatId: z.ownerSeatId })
          }
        }
      }

      const deleted = gsm.diffDeletedInstanceIds as number[] | undefined
      if (deleted) {
        for (const id of deleted) this.objects.delete(id)
      }

      const objs = gsm.gameObjects as Array<Record<string, unknown>> | undefined
      if (objs) {
        for (const obj of objs) {
          const instanceId = Number(obj.instanceId ?? 0)
          const grpId = Number(obj.grpId ?? 0)
          if (!instanceId || !grpId) continue
          const objType = String(obj.type ?? '')
          if (objType && objType !== 'GameObjectType_Card' && objType !== 'GameObjectType_SplitCard') continue

          const subtypes = Array.isArray(obj.subtypes) ? (obj.subtypes as string[]) : []
          const cardTypes = Array.isArray(obj.cardTypes) ? (obj.cardTypes as string[]) : []
          const name = this.resolveName(grpId, subtypes) ?? `Card #${grpId}`
          const ownerSeatId = Number(obj.ownerSeatId ?? 0)
          const zoneId = Number(obj.zoneId ?? 0)
          const isLand =
            cardTypes.includes('CardType_Land') ||
            subtypes.some((s) => s in BASIC_SUBTYPE_TO_COLOR) ||
            Boolean(this.ctx?.getCard(name).isLand)
          const isTapped = Boolean(obj.isTapped)

          this.objects.set(instanceId, {
            instanceId,
            grpId,
            name,
            ownerSeatId,
            zoneId,
            isLand,
            isTapped,
            subtypes,
          })

          const zone = this.zoneTypes.get(zoneId)
          const zType = zone?.type ?? ''
          const isVisibleZone =
            zType === 'ZoneType_Hand' ||
            zType === 'ZoneType_Battlefield' ||
            zType === 'ZoneType_Graveyard' ||
            zType === 'ZoneType_Exile' ||
            zType === 'ZoneType_Stack' ||
            zType === 'ZoneType_Revealed'

          if (ownerSeatId === this.mySeatId && isVisibleZone) {
            this.myDrawnInstances.set(instanceId, name)
            changed = true
          } else if (ownerSeatId === this.oppSeatId && isVisibleZone) {
            this.oppSeenInstances.set(instanceId, name)
            // Detect opponent colors from card colors + basic land subtypes
            for (const st of subtypes) {
              if (st in BASIC_SUBTYPE_TO_COLOR) this.oppColors.add(BASIC_SUBTYPE_TO_COLOR[st])
            }
            const cInfo = this.ctx?.cards.get(name)
            if (cInfo) {
              for (const col of cInfo.colors) this.oppColors.add(col)
              for (const col of cInfo.produced) this.oppColors.add(col)
            }
            changed = true
          }
        }
      }

      if (changed) this.recomputeOpponentOpenMana()
    }

    return changed
  }

  private recomputeOpponentOpenMana(): void {
    let total = 0
    const byColor: Record<string, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 }

    for (const obj of this.objects.values()) {
      if (obj.ownerSeatId !== this.oppSeatId || !obj.isLand || obj.isTapped) continue
      const z = this.zoneTypes.get(obj.zoneId)
      if (z?.type !== 'ZoneType_Battlefield') continue
      total += 1

      const produced = new Set<string>()
      for (const st of obj.subtypes) {
        if (st in BASIC_SUBTYPE_TO_COLOR) produced.add(BASIC_SUBTYPE_TO_COLOR[st])
      }
      if (obj.name in BASIC_NAME_TO_COLOR) produced.add(BASIC_NAME_TO_COLOR[obj.name])
      const cInfo = this.ctx?.cards.get(obj.name)
      if (cInfo) {
        for (const col of cInfo.produced) produced.add(col)
      }
      for (const col of produced) {
        if (col in byColor) byColor[col] += 1
      }
    }

    this.oppOpenManaTotal = total
    this.oppOpenManaByColor = byColor
  }

  getSnapshot(): MatchSnapshot | null {
    if (!this.matchId) return null

    // Count how many copies of each card we have drawn / seen outside library
    const drawnCounts = new Map<string, number>()
    for (const name of this.myDrawnInstances.values()) {
      drawnCounts.set(name, (drawnCounts.get(name) ?? 0) + 1)
    }

    // Build remaining library counts
    let totalDeckSize = 0
    let libraryRemaining = 0
    let landsRemaining = 0
    let removalsRemaining = 0
    let bombsRemaining = 0

    const formatMean = this.ctx?.formatMean ?? 55.0
    const rawRows: Array<DeckEntry & { remaining: number }> = []

    for (const [name, qty] of this.initialDeck.entries()) {
      totalDeckSize += qty
      const drawn = drawnCounts.get(name) ?? 0
      const rem = Math.max(0, qty - drawn)
      libraryRemaining += rem

      const cInfo = this.ctx?.cards.get(name)
      const isBasic = name in BASIC_NAME_TO_COLOR
      const isLand = isBasic || Boolean(cInfo?.isLand)
      const isRemoval = Boolean(cInfo?.isRemoval)
      const wrGlobal = cInfo?.wrGlobal ?? formatMean
      const isBomb = !isLand && wrGlobal >= formatMean + 4.0

      if (isLand) landsRemaining += rem
      if (isRemoval) removalsRemaining += rem
      if (isBomb) bombsRemaining += rem

      rawRows.push({
        name,
        qty,
        remaining: rem,
        isLand,
        isRemoval,
        isBomb,
        cmc: isBasic ? 0 : cInfo?.cmc ?? 0,
        colors: isBasic ? [BASIC_NAME_TO_COLOR[name]] : cInfo?.colors ?? [],
        wrGlobal,
      })
    }

    const libraryRows: LibraryCardRow[] = rawRows
      .map((r) => ({
        ...r,
        drawPct1: Math.round(hypergeomAtLeastOne(libraryRemaining, r.remaining, 1) * 1000) / 10,
        drawPct3: Math.round(hypergeomAtLeastOne(libraryRemaining, r.remaining, 3) * 1000) / 10,
      }))
      .sort((a, b) => {
        if ((a.remaining > 0) !== (b.remaining > 0)) return a.remaining > 0 ? -1 : 1
        if (a.isLand !== b.isLand) return a.isLand ? 1 : -1
        return a.cmc - b.cmc || a.name.localeCompare(b.name)
      })

    // Opponent seen card tally
    const oppMap = new Map<string, number>()
    for (const name of this.oppSeenInstances.values()) {
      oppMap.set(name, (oppMap.get(name) ?? 0) + 1)
    }
    const opponentSeenCards = Array.from(oppMap.entries())
      .map(([name, count]) => {
        const ci = this.ctx?.cards.get(name)
        return {
          name,
          count,
          cmc: ci?.cmc ?? 0,
          colors: name in BASIC_NAME_TO_COLOR ? [BASIC_NAME_TO_COLOR[name]] : ci?.colors ?? [],
          cardType: ci?.cardType ?? (name in BASIC_NAME_TO_COLOR ? 'Basic Land' : ''),
          isRemoval: Boolean(ci?.isRemoval),
        }
      })
      .sort((a, b) => Number(a.cardType.includes('Land')) - Number(b.cardType.includes('Land')) || b.cmc - a.cmc)

    let myGraveyardCount = 0
    for (const obj of this.objects.values()) {
      if (obj.ownerSeatId === this.mySeatId && this.zoneTypes.get(obj.zoneId)?.type === 'ZoneType_Graveyard') {
        myGraveyardCount++
      }
    }

    const tricksRadar = this.ctx
      ? getOpponentInstantRadar(this.ctx, this.oppColors, this.oppOpenManaTotal, this.oppOpenManaByColor, oppMap)
      : []

    return {
      matchId: this.matchId,
      eventName: this.eventName,
      mySeatId: this.mySeatId,
      oppSeatId: this.oppSeatId,
      myName: this.myName,
      oppName: this.oppName,
      turnNumber: this.turnNumber,
      gameNumber: this.gameNumber,
      libraryRemaining,
      totalDeckSize,
      landsRemaining,
      landDrawPct: Math.round(hypergeomAtLeastOne(libraryRemaining, landsRemaining, 1) * 1000) / 10,
      removalsRemaining,
      removalDrawPct: Math.round(hypergeomAtLeastOne(libraryRemaining, removalsRemaining, 1) * 1000) / 10,
      bombsRemaining,
      bombDrawPct: Math.round(hypergeomAtLeastOne(libraryRemaining, bombsRemaining, 1) * 1000) / 10,
      libraryRows,
      myGraveyardCount,
      opponentColors: Array.from(this.oppColors).sort((a, b) => 'WUBRG'.indexOf(a) - 'WUBRG'.indexOf(b)),
      opponentOpenManaTotal: this.oppOpenManaTotal,
      opponentOpenManaByColor: { ...this.oppOpenManaByColor },
      opponentSeenCards,
      tricksRadar,
      isFinished: this.isFinished,
      winner: this.winner,
    }
  }
}
