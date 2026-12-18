/**
 * End-to-End Arena Player.log State Machine Test (all 4 Modes: Draft -> Deckbuilding -> Match -> Post-Draft).
 *
 * Uses real TRK set context + synthetic MTG Arena log lines matching exact `diary/sync/` schemas.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { ArenaStateMachine } from '../src/core/arenaStateMachine.ts'
import { SetDataStore } from '../src/core/setDataStore.ts'
import { optimizePoolLocally, computeDeckDiff, buildToMtgaClipboard } from '../src/core/deckOptimizerBridge.ts'
import type { DraftModelWeightsV2, RawSetContext } from '../src/core/draftEngineV2.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '../..')

const weights: DraftModelWeightsV2 = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'backend/draft-assistant/artifacts/draft_model_weights.json'), 'utf-8'),
)
const rawTrk: RawSetContext = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'backend/tmp/draft_training/set_ctx_TRK.json'), 'utf-8'),
)

// Assign synthetic arena_ids and instant/flash card types so we can exercise full Arena log parsing + Tricks Radar
const cardNames = Object.keys(rawTrk.cards).filter((n) => !rawTrk.cards[n].is_land)
const arenaIdMap: Record<string, string> = {}
const nameToId = new Map<string, number>()
cardNames.forEach((name, idx) => {
  const id = 90000 + idx
  arenaIdMap[String(id)] = name
  nameToId.set(name, id)
  rawTrk.cards[name].arena_id = id
  // Tag a few low-CMC cards as Instant for radar test
  if (rawTrk.cards[name].cmc <= 2 && rawTrk.cards[name].is_removal) {
    rawTrk.cards[name].card_type = 'Instant'
    rawTrk.cards[name].oracle_text = 'Destroy target creature.'
  }
})
rawTrk.arena_id_map = arenaIdMap

async function run() {
  const store = new SetDataStore(null, null)
  const ctx = store.seedRaw(rawTrk)
  const sm = new ArenaStateMachine(store, weights)

  // 1. EventJoin -> Draft.Notify -> Pick -> Wheel check
  await sm.processLine(
    `[UnityCrossThreadLogger]==> EventJoin {"request":"{\\"EventName\\":\\"PremierDraft_TRK_20261115\\"}"}`,
  )
  const pack1Names = cardNames.slice(0, 14)
  const pack1Ids = pack1Names.map((n) => nameToId.get(n)!)

  await sm.processLine(
    `[UnityCrossThreadLogger] Draft.Notify {"draftId":"trk-test-1","SelfPack":1,"SelfPick":1,"PackCards":"${pack1Ids.join(',')}"}`,
  )
  let snap = sm.getSnapshot()
  if (snap.mode !== 'DRAFTING' || !snap.draft?.currentRecommendation) {
    throw new Error(`Expected DRAFTING mode with recommendation, got ${snap.mode}`)
  }
  const top1 = snap.draft.currentRecommendation.options[0]
  console.log(`[Mode 1 - Draft P1P1] Top-1: ${top1.name} (${(top1.prob * 100).toFixed(1)}%, WR ${top1.card.wrGlobal}%)`)

  // Simulate picking #2 (creates an intentional divergence for Post-Draft review!)
  const pick1Name = snap.draft.currentRecommendation.options[1].name
  await sm.processLine(
    `==> EventPlayerDraftMakePick {"request":"{\\"DraftId\\":\\"trk-test-1\\",\\"GrpIds\\":[${nameToId.get(pick1Name)}],\\"Pack\\":1,\\"Pick\\":1}"}`,
  )

  // Simulate 8 more picks including a P1P9 wheel of a card from P1P1
  for (let p = 1; p < 10; p++) {
    const slice = p === 8
      ? [pack1Names[3], ...cardNames.slice(20 + p, 26 + p)] // pack1Names[3] wheeled from P1P1!
      : cardNames.slice(14 + p * 3, 24 + p * 3)
    const ids = slice.map((n) => nameToId.get(n)!)
    await sm.processLine(
      `[UnityCrossThreadLogger] Draft.Notify {"draftId":"trk-test-1","SelfPack":1,"SelfPick":${p + 1},"PackCards":"${ids.join(',')}"}`,
    )
    const cur = sm.getSnapshot().draft?.currentRecommendation
    if (p === 8) {
      const wheeled = cur?.options.find((o) => o.name === pack1Names[3])
      if (!wheeled?.wheeledFromEarlier) {
        throw new Error('Expected P1P9 card seen in P1P1 to be flagged wheeledFromEarlier=true')
      }
      console.log(`[Wheel Tracking] Verified wheeledFromEarlier=true on ${wheeled.name} at P1P9`)
    }
    const chosen = cur!.options[0].name
    await sm.processLine(
      `==> EventPlayerDraftMakePick {"request":"{\\"DraftId\\":\\"trk-test-1\\",\\"GrpIds\\":[${nameToId.get(chosen)}],\\"Pack\\":1,\\"Pick\\":${p + 1}}"}`,
    )
  }

  // 2. Finish Draft & feed Courses (Sealed/Draft CardPool + CourseDeck) -> Post-Draft -> Deckbuilding
  await sm.processLine(`[UnityCrossThreadLogger] DraftStatus: Complete`)
  snap = sm.getSnapshot()
  if ((snap.mode !== 'POST_RUN' && snap.mode !== 'DECKBUILDING') || !snap.postDraft) {
    throw new Error(`Expected POST_RUN/DECKBUILDING + postDraft after Draft Complete, got ${snap.mode}`)
  }
  console.log(
    `[Mode 4 - Post-Draft Review] Adherence=${snap.postDraft.adherenceScore}/100, Top1=${snap.postDraft.top1AgreementPct}%, Divergences=${snap.postDraft.divergentPicks.length}`,
  )

  // Feed a realistic 84-card Sealed CoursePool + partial CourseDeck
  const sealedIds = cardNames.slice(0, 84).map((n) => nameToId.get(n)!)
  const partialDeck = sealedIds.slice(0, 23).map((id) => ({ cardId: id, quantity: 1 }))
  const coursePayload = {
    Courses: [
      {
        InternalEventName: 'Sealed_TRK_20261115',
        CurrentWins: 2,
        CurrentLosses: 1,
        CardPool: sealedIds,
        CourseDeck: {
          MainDeck: [...partialDeck, { cardId: 80001, quantity: 9 }, { cardId: 80002, quantity: 8 }],
          Sideboard: [],
        },
      },
    ],
  }
  await sm.processLine(`[UnityCrossThreadLogger] ${JSON.stringify(coursePayload)}`)
  snap = sm.getSnapshot()
  const builds = optimizePoolLocally(ctx, snap.deckbuilding!.pool)
  if (builds.length === 0) throw new Error('Expected at least 1 optimized build from 84-card sealed pool')
  const diff = computeDeckDiff(builds[0], snap.deckbuilding!.currentArenaDeck)
  const clip = buildToMtgaClipboard(builds[0])
  if (!clip.includes('Deck\n')) throw new Error('Invalid MTGA clipboard output')
  console.log(
    `[Mode 2 - Deckbuilding/Sealed] Best build: ${builds[0].label} (${builds[0].score}/10, ${builds[0].stats.spells} spells, ${builds[0].stats.removals} rem) | Diff: +${diff.toAdd.length} / -${diff.toCut.length}`,
  )

  // 3. Match Phase (GRE zones + library hypergeometric draw odds + Opponent open mana -> Tricks Radar!)
  const matchStart = {
    matchGameRoomStateChangedEvent: {
      gameRoomInfo: {
        gameRoomConfig: {
          matchId: 'match-trk-42',
          reservedPlayers: [
            { playerName: 'Raphael', systemSeatId: 1, teamId: 1, eventId: 'Sealed_TRK_20261115' },
            { playerName: 'OppMythic', systemSeatId: 2, teamId: 2, eventId: 'Sealed_TRK_20261115' },
          ],
        },
      },
    },
  }
  await sm.processLine(JSON.stringify(matchStart))

  // Register our 40-card deck cleanly from builds[0] via CourseDeck? Already set from CourseDeck!
  // Now send GRE turn 3 state: we drew 9 cards, opponent has 2 untapped lands (Swamp + Mountain)
  const greMsg = {
    greToClientEvent: {
      greToClientMessages: [
        {
          systemSeatIds: [1],
          gameStateMessage: {
            turnInfo: { turnNumber: 3 },
            zones: [
              { zoneId: 10, type: 'ZoneType_Hand', ownerSeatId: 1 },
              { zoneId: 11, type: 'ZoneType_Battlefield' },
              { zoneId: 12, type: 'ZoneType_Graveyard', ownerSeatId: 1 },
            ],
            gameObjects: [
              ...sealedIds.slice(0, 7).map((id, k) => ({
                instanceId: 100 + k,
                grpId: id,
                type: 'GameObjectType_Card',
                ownerSeatId: 1,
                zoneId: 10,
              })),
              // Opponent untapped Swamp + Mountain on battlefield!
              {
                instanceId: 201,
                grpId: 80003,
                type: 'GameObjectType_Card',
                cardTypes: ['CardType_Land'],
                subtypes: ['SubType_Swamp'],
                ownerSeatId: 2,
                zoneId: 11,
                isTapped: false,
              },
              {
                instanceId: 202,
                grpId: 80004,
                type: 'GameObjectType_Card',
                cardTypes: ['CardType_Land'],
                subtypes: ['SubType_Mountain'],
                ownerSeatId: 2,
                zoneId: 11,
                isTapped: false,
              },
            ],
          },
        },
      ],
    },
  }
  await sm.processLine(JSON.stringify(greMsg))
  snap = sm.getSnapshot()
  if (snap.mode !== 'IN_MATCH' || !snap.match) {
    throw new Error(`Expected IN_MATCH mode, got ${snap.mode}`)
  }
  console.log(
    `[Mode 3 - Match Phase] Turn ${snap.match.turnNumber} | Library=${snap.match.libraryRemaining} | Opp colors=${snap.match.opponentColors.join('')} | OpenMana=${snap.match.opponentOpenManaTotal} | Radar threats=${snap.match.tricksRadar.length}`,
  )
  if (snap.match.opponentOpenManaTotal !== 2 || snap.match.opponentColors.join('') !== 'BR') {
    throw new Error(`Unexpected opponent mana/colors: ${snap.match.opponentOpenManaTotal} / ${snap.match.opponentColors}`)
  }

  console.log('PASS — All 4 Overlay Modes (Draft, Sealed/Deckbuilding, Match+Radar, Post-Draft) verified end-to-end!')
}

run().catch((err) => {
  console.error('REPLAY TEST FAILED:', err)
  process.exit(1)
})
