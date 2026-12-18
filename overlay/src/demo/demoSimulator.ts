/**
 * Built-in Interactive Demo & Replay Generator (works 100% without MTG Arena installed).
 *
 * Uses the real V2 weights + a compact curated TRK card catalog (with real GIH WR, ALSA,
 * hybrid mana costs, removals, fixers, synergies & instant-speed combat tricks) so every
 * single Overlay mode (Draft, Sealed/Deckbuilding, Match + Radar, Post-Draft Review) can
 * be demonstrated, clicked through, and visually QA'd in seconds.
 */

import { SetContextV2, type RawSetContext } from '../core/draftEngineV2'
import type { ArenaStateMachine } from '../core/arenaStateMachine'
import type { DeckCardQty } from '../core/deckOptimizerBridge'

export function buildDemoRawContext(): RawSetContext {
  // Compact realistic TRK subset (48 cards spanning all 5 colors, hybrids, duals, removals & instants)
  const cards: RawSetContext['cards'] = {
    'MACO Strike Team': { colors: ['G'], card_cost: '{G}', card_type: 'Creature — Human Soldier', oracle_text: 'Trample', arena_id: 91001, img_count: 14200, rarity: 'uncommon', cmc: 1, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 58.5, alsa: 3.1, pair_wr: { BG: 59.8, WG: 58.9, RG: 58.2 } },
    'Sylvia Tilly, Joy of Discovery': { colors: ['G'], card_cost: '{2}{G}', card_type: 'Legendary Creature — Human', oracle_text: 'Draw a card when you explore.', arena_id: 91002, img_count: 8600, rarity: 'rare', cmc: 3, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 61.2, alsa: 1.9, pair_wr: { BG: 62.5, UG: 61.8, WG: 60.4 } },
    'Xenobotanist': { colors: ['G'], card_cost: '{1}{G}', card_type: 'Creature — Elf Scientist', oracle_text: 'Tap: Add one mana of any color.', arena_id: 91003, img_count: 18500, rarity: 'common', cmc: 2, is_land: false, is_creature: true, is_removal: false, is_fixer: true, produced: ['W', 'U', 'B', 'R', 'G'], max_pips: 1, wr_global: 59.1, alsa: 3.6, pair_wr: { BG: 60.2, UG: 59.9 } },
    'Mugato': { colors: ['G'], card_cost: '{3}{G}', card_type: 'Creature — Ape Beast', oracle_text: 'Menace, reach', arena_id: 91004, img_count: 16200, rarity: 'common', cmc: 4, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 57.6, alsa: 4.5, pair_wr: { BG: 58.4, RG: 57.9 } },
    'Culber and Stamets, Star-Crossed': { colors: ['G'], card_cost: '{2}{G}', card_type: 'Legendary Creature', oracle_text: 'Whenever another creature enters, gain 1 life.', arena_id: 91005, img_count: 9100, rarity: 'uncommon', cmc: 3, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 56.8, alsa: 4.8, pair_wr: { BG: 58.1, WG: 56.4 } },
    'Photosynthetic Physician': { colors: ['G'], card_cost: '{4}{G}', card_type: 'Creature — Plant Cleric', oracle_text: 'Flash. When this enters, target creature gets +2/+2.', arena_id: 91006, img_count: 13400, rarity: 'common', cmc: 5, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 56.2, alsa: 6.1, pair_wr: { BG: 57.4 } },
    'Wild Frontier Growth': { colors: ['G'], card_cost: '{1}{G}', card_type: 'Instant', oracle_text: 'Target creature gets +3/+3 and trample until end of turn.', arena_id: 91007, img_count: 15100, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 55.4, alsa: 7.4, pair_wr: { BG: 56.0, RG: 56.3 } },
    "He's Dead, Jim": { colors: ['B'], card_cost: '{1}{B}', card_type: 'Instant', oracle_text: 'Destroy target creature with mana value 4 or less.', arena_id: 91008, img_count: 21000, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 59.4, alsa: 2.6, pair_wr: { BG: 60.6, UB: 59.8, BR: 59.1 } },
    'Moopsy': { colors: ['B'], card_cost: '{1}{B}', card_type: 'Creature — Beast', oracle_text: 'Deathtouch. Whenever Moopsy deals combat damage, draw a card.', arena_id: 91009, img_count: 9800, rarity: 'rare', cmc: 2, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 62.4, alsa: 1.6, pair_wr: { BG: 63.3, UB: 62.0 } },
    'Obsidian Order Operative': { colors: ['B'], card_cost: '{3}{B}', card_type: 'Creature — Rogue', oracle_text: 'Flash. Deathtouch.', arena_id: 91010, img_count: 14800, rarity: 'common', cmc: 4, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 56.9, alsa: 5.2, pair_wr: { BG: 57.5, UB: 57.8 } },
    'Tal Shiar Operative': { colors: ['B'], card_cost: '{2}{B}', card_type: 'Creature — Spy', oracle_text: 'When this enters, surveil 2.', arena_id: 91011, img_count: 16500, rarity: 'common', cmc: 3, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 56.5, alsa: 5.8, pair_wr: { BG: 57.2, UB: 57.6 } },
    'Dominion Assault Force': { colors: ['B'], card_cost: '{4}{B}', card_type: 'Creature — Soldier', oracle_text: 'Menace. When this enters, each opponent loses 2 life.', arena_id: 91012, img_count: 12100, rarity: 'uncommon', cmc: 5, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 57.8, alsa: 4.1, pair_wr: { BG: 58.6, BR: 58.2 } },
    'A Good Day to Die': { colors: ['B'], card_cost: '{B}', card_type: 'Instant', oracle_text: 'Target creature gets +2/+0 and gains indestructible until end of turn.', arena_id: 91013, img_count: 11200, rarity: 'common', cmc: 1, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 54.6, alsa: 8.2, pair_wr: { BG: 55.2, BR: 55.5 } },
    'Zero, Incorporeal Sensate': { colors: ['W', 'B'], card_cost: '{1}{W/B}{W/B}', card_type: 'Legendary Creature — Spirit', oracle_text: 'Flying, lifelink.', arena_id: 91014, img_count: 10900, rarity: 'uncommon', cmc: 3, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 2, wr_global: 58.9, alsa: 3.3, pair_wr: { BG: 59.5, WB: 59.9, WG: 58.4 } },
    'Worf, Honor-Bound Warrior': { colors: ['B', 'G'], card_cost: '{2}{B}{G}', card_type: 'Legendary Creature — Klingon Warrior', oracle_text: 'When Worf enters, fight up to one target creature.', arena_id: 91015, img_count: 8900, rarity: 'uncommon', cmc: 4, is_land: false, is_creature: true, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 60.4, alsa: 2.9, pair_wr: { BG: 62.1 } },
    'Gul Dukat, Colonial Prefect': { colors: ['B'], card_cost: '{4}{B}{B}{B}', card_type: 'Legendary Creature', oracle_text: 'At the beginning of combat, sacrifice a creature to draw 2.', arena_id: 91016, img_count: 5400, rarity: 'rare', cmc: 7, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 3, wr_global: 51.8, alsa: 3.4, pair_wr: { BG: 52.1 } },
    'Eject the Warp Core': { colors: ['R'], card_cost: '{1}{R}', card_type: 'Instant', oracle_text: 'Eject the Warp Core deals 3 damage to any target.', arena_id: 91017, img_count: 22000, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 58.8, alsa: 2.8, pair_wr: { BR: 59.5, RG: 59.2, UR: 59.1 } },
    'Planetary Bombardment': { colors: ['R'], card_cost: '{4}{R}', card_type: 'Sorcery', oracle_text: 'Deal 5 damage to target creature and 2 to its controller.', arena_id: 91018, img_count: 15800, rarity: 'common', cmc: 5, is_land: false, is_creature: false, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 56.4, alsa: 5.5, pair_wr: { BR: 57.1, RG: 56.8 } },
    "La'An Noonien-Singh, Security": { colors: ['R'], card_cost: '{2}{R}{R}', card_type: 'Legendary Creature', oracle_text: 'First strike, haste.', arena_id: 91019, img_count: 9200, rarity: 'rare', cmc: 4, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 2, wr_global: 59.6, alsa: 2.3, pair_wr: { BR: 60.2, WR: 60.0 } },
    'Dahar Master': { colors: ['R'], card_cost: '{3}{R}', card_type: 'Creature — Klingon', oracle_text: 'Whenever this attacks, target creature gets +2/+0.', arena_id: 91020, img_count: 14100, rarity: 'common', cmc: 4, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 54.4, alsa: 7.9, pair_wr: { BR: 55.0 } },
    'Set Phasers to Stun': { colors: ['R'], card_cost: '{R}', card_type: 'Instant', oracle_text: 'Deal 2 damage to target creature. Target creature cannot block this turn.', arena_id: 91021, img_count: 16400, rarity: 'common', cmc: 1, is_land: false, is_creature: false, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 57.1, alsa: 4.4, pair_wr: { BR: 57.9, RG: 57.5 } },
    'Scotty, Miracle Worker': { colors: ['U'], card_cost: '{1}{U}{U}', card_type: 'Legendary Creature — Engineer', oracle_text: 'Artifacts you cast cost 1 less.', arena_id: 91022, img_count: 9400, rarity: 'rare', cmc: 3, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 2, wr_global: 58.2, alsa: 2.9, pair_wr: { WU: 59.4, UB: 58.5 } },
    'Consider the Prime Directive': { colors: ['U'], card_cost: '{1}{U}', card_type: 'Instant', oracle_text: 'Counter target spell unless its controller pays {2}.', arena_id: 91023, img_count: 17100, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 55.8, alsa: 6.4, pair_wr: { UB: 56.7, WU: 56.2 } },
    'Pattern Buffer Preservation': { colors: ['U'], card_cost: '{U}', card_type: 'Instant', oracle_text: 'Target creature gains hexproof and phases out.', arena_id: 91024, img_count: 13800, rarity: 'common', cmc: 1, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 54.9, alsa: 8.1, pair_wr: { UB: 55.6 } },
    'Constable Odo': { colors: ['W', 'U'], card_cost: '{3}{W/U}{W/U}', card_type: 'Legendary Creature — Shapeshifter', oracle_text: 'Flash. Copy target creature.', arena_id: 91025, img_count: 10200, rarity: 'rare', cmc: 5, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 2, wr_global: 59.0, alsa: 2.7, pair_wr: { WU: 60.4, UB: 59.1 } },
    'Shields Up!': { colors: ['W'], card_cost: '{1}{W}', card_type: 'Instant', oracle_text: 'Creatures you control get +1/+2 and vigilance until end of turn.', arena_id: 91026, img_count: 14500, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 55.7, alsa: 6.8, pair_wr: { WG: 56.5, WR: 56.1 } },
    'Test of Conviction': { colors: ['W'], card_cost: '{1}{W}', card_type: 'Instant', oracle_text: 'Exile target attacking or blocking creature.', arena_id: 91027, img_count: 19200, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: true, is_fixer: false, produced: [], max_pips: 1, wr_global: 57.9, alsa: 3.5, pair_wr: { WG: 58.6, WB: 58.4 } },
    'The Doctor, EMH': { colors: ['W', 'G'], card_cost: '{3}{G/W}{G/W}', card_type: 'Legendary Creature — Hologram', oracle_text: 'When this enters, return target creature card from your graveyard to your hand.', arena_id: 91028, img_count: 11600, rarity: 'uncommon', cmc: 5, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 2, wr_global: 58.1, alsa: 3.9, pair_wr: { BG: 58.7, WG: 59.2 } },
    'Overgrown Tomb': { colors: [], card_cost: '', card_type: 'Land — Swamp Forest', oracle_text: 'Tap: Add {B} or {G}.', arena_id: 91029, img_count: 10500, rarity: 'rare', cmc: 0, is_land: true, is_creature: false, is_removal: false, is_fixer: true, produced: ['B', 'G'], max_pips: 0, wr_global: 56.4, alsa: 3.7, pair_wr: { BG: 58.2 } },
    'Tricorder': { colors: [], card_cost: '{2}', card_type: 'Artifact', oracle_text: 'Tap: Add one mana of any color. Sacrifice: Draw a card.', arena_id: 91030, img_count: 17800, rarity: 'common', cmc: 2, is_land: false, is_creature: false, is_removal: false, is_fixer: true, produced: ['W', 'U', 'B', 'R', 'G'], max_pips: 0, wr_global: 56.1, alsa: 5.4, pair_wr: { BG: 56.8, UG: 57.1 } },
    'Rogue Artificial Intelligence': { colors: [], card_cost: '{5}', card_type: 'Artifact Creature — Construct', oracle_text: 'Flying, ward {2}.', arena_id: 91031, img_count: 12000, rarity: 'uncommon', cmc: 5, is_land: false, is_creature: true, is_removal: false, is_fixer: false, produced: [], max_pips: 0, wr_global: 53.2, alsa: 8.8, pair_wr: {} },
    'Subspace Distortion': { colors: ['U'], card_cost: '{3}{U}', card_type: 'Sorcery', oracle_text: 'Mill 4 cards. Draw a card.', arena_id: 91032, img_count: 9500, rarity: 'common', cmc: 4, is_land: false, is_creature: false, is_removal: false, is_fixer: false, produced: [], max_pips: 1, wr_global: 49.4, alsa: 11.2, pair_wr: {} },
  }

  const arenaIdMap: Record<string, string> = {
    '80001': 'Swamp',
    '80002': 'Forest',
    '80003': 'Mountain',
    '80004': 'Plains',
    '80005': 'Island',
  }
  for (const [name, c] of Object.entries(cards)) {
    if (c.arena_id != null) arenaIdMap[String(c.arena_id)] = name
  }

  return {
    set_code: 'TRK',
    format_mean: 55.0,
    pair_baseline: { BG: 57.2, UB: 56.4, WG: 55.8, BR: 55.5, UG: 55.9, WR: 55.2, RG: 54.8, WB: 55.4, WU: 54.6, UR: 54.3 },
    cards,
    synergy: {
      'Worf, Honor-Bound Warrior': { 'Sylvia Tilly, Joy of Discovery': 1.62, 'Xenobotanist': 1.48, "He's Dead, Jim": 1.35, 'Moopsy': 1.44 },
      'Sylvia Tilly, Joy of Discovery': { 'Worf, Honor-Bound Warrior': 1.62, 'Xenobotanist': 1.55, 'Mugato': 1.38 },
      'Xenobotanist': { 'Sylvia Tilly, Joy of Discovery': 1.55, 'Worf, Honor-Bound Warrior': 1.48, 'The Doctor, EMH': 1.41, 'Zero, Incorporeal Sensate': 1.36 },
      "He's Dead, Jim": { 'Moopsy': 1.46, 'Worf, Honor-Bound Warrior': 1.35, 'Obsidian Order Operative': 1.32 },
      'Moopsy': { "He's Dead, Jim": 1.46, 'Worf, Honor-Bound Warrior': 1.44, 'Tal Shiar Operative': 1.34 },
      'Zero, Incorporeal Sensate': { 'Xenobotanist': 1.36, 'The Doctor, EMH': 1.45, 'Overgrown Tomb': 1.31 },
      'The Doctor, EMH': { 'Zero, Incorporeal Sensate': 1.45, 'Xenobotanist': 1.41, 'Moopsy': 1.39 },
    },
    arena_id_map: arenaIdMap,
    median_img_count: 14500,
  }
}

export const DEMO_PACKS: Array<{ pack: number; pick: number; options: string[] }> = [
  {
    pack: 0,
    pick: 0,
    options: [
      'Sylvia Tilly, Joy of Discovery',
      'Gul Dukat, Colonial Prefect',
      "He's Dead, Jim",
      'Eject the Warp Core',
      'Xenobotanist',
      'Zero, Incorporeal Sensate',
      'Test of Conviction',
      'Overgrown Tomb',
      'Obsidian Order Operative',
      'Consider the Prime Directive',
      'Wild Frontier Growth',
      'Subspace Distortion',
    ],
  },
  {
    pack: 0,
    pick: 1,
    options: [
      'Moopsy',
      'MACO Strike Team',
      'Worf, Honor-Bound Warrior',
      'Constable Odo',
      'Set Phasers to Stun',
      'Tal Shiar Operative',
      'Tricorder',
      'Dahar Master',
      'Pattern Buffer Preservation',
      'A Good Day to Die',
      'Rogue Artificial Intelligence',
    ],
  },
  {
    pack: 0,
    pick: 4,
    options: [
      'Worf, Honor-Bound Warrior',
      'Zero, Incorporeal Sensate',
      'The Doctor, EMH',
      'Dominion Assault Force',
      'Mugato',
      'Planetary Bombardment',
      'Shields Up!',
      'Wild Frontier Growth',
    ],
  },
  {
    pack: 0,
    pick: 8, // P1P9 — 'Overgrown Tomb', 'Obsidian Order Operative', 'Wild Frontier Growth' WHEEL from P1P1!
    options: [
      'Overgrown Tomb',
      'Obsidian Order Operative',
      'Wild Frontier Growth',
      'Subspace Distortion',
      'Dahar Master',
      'A Good Day to Die',
    ],
  },
]

/** Kick off an interactive Demo Draft at P1P5 (with 4 realistic picks already in pool) or P1P1. */
export function startInteractiveDemoDraft(sm: ArenaStateMachine, ctx: SetContextV2): void {
  sm.startDraftSession('demo-trk-live', ctx, 'PremierDraft')
  // Open P1P1 -> pick Sylvia Tilly, P1P2 -> pick Moopsy, then pause live on P1P5 (signal/wheel decision!)
  sm.openPackByNames(DEMO_PACKS[0].options, 0, 0)
  sm.recordPickByName('Sylvia Tilly, Joy of Discovery')
  sm.openPackByNames(DEMO_PACKS[1].options, 0, 1)
  sm.recordPickByName('Moopsy')
  // Add 2 more realistic picks so Soft-Lock is alive and kicking
  sm.openPackByNames(['Xenobotanist', 'Mugato', 'Test of Conviction', 'Dahar Master', 'Tricorder'], 0, 2)
  sm.recordPickByName('Xenobotanist')
  sm.openPackByNames(["He's Dead, Jim", 'Tal Shiar Operative', 'Eject the Warp Core', 'Shields Up!'], 0, 3)
  sm.recordPickByName('Tal Shiar Operative') // Intentional slight divergence for Post-Draft review!
  // Now present P1P5 live for user interaction
  sm.openPackByNames(DEMO_PACKS[2].options, 0, 4)
}

/** Seed a realistic Demo Sealed/Deckbuilding + Active Match state so all 4 tabs can be explored immediately. */
export async function launchFullDemoShowcase(sm: ArenaStateMachine, ctx: SetContextV2): Promise<void> {
  startInteractiveDemoDraft(sm, ctx)

  // Also pre-populate a realistic 40-card BG deck + live Match Tour 4 so user can click any tab (Draft / Deck / Match / Bilan)
  const bgDeck: DeckCardQty[] = [
    { name: 'MACO Strike Team', qty: 2 },
    { name: 'Xenobotanist', qty: 2 },
    { name: 'Moopsy', qty: 1 },
    { name: "He's Dead, Jim", qty: 2 },
    { name: 'Sylvia Tilly, Joy of Discovery', qty: 1 },
    { name: 'Zero, Incorporeal Sensate', qty: 1 },
    { name: 'Tal Shiar Operative', qty: 2 },
    { name: 'Culber and Stamets, Star-Crossed', qty: 2 },
    { name: 'Worf, Honor-Bound Warrior', qty: 2 },
    { name: 'Mugato', qty: 2 },
    { name: 'Obsidian Order Operative', qty: 2 },
    { name: 'Dominion Assault Force', qty: 1 },
    { name: 'The Doctor, EMH', qty: 1 },
    { name: 'Wild Frontier Growth', qty: 1 },
    { name: 'Tricorder', qty: 1 },
  ]

  const deckIds: Array<{ cardId: number; quantity: number }> = []
  const poolIds: number[] = []
  for (const d of bgDeck) {
    const id = ctx.getCard(d.name).arenaId
    if (id) {
      deckIds.push({ cardId: id, quantity: d.qty })
      for (let k = 0; k < d.qty; k++) poolIds.push(id)
    }
  }
  // Add sideboard cards to reach realistic pool size
  for (const name of [
    'Eject the Warp Core',
    'Set Phasers to Stun',
    'Planetary Bombardment',
    "La'An Noonien-Singh, Security",
    'Test of Conviction',
    'Shields Up!',
    'Constable Odo',
    'Scotty, Miracle Worker',
    'Consider the Prime Directive',
    'Overgrown Tomb',
    'Photosynthetic Physician',
    'A Good Day to Die',
    'Gul Dukat, Colonial Prefect',
    'Dahar Master',
    'Rogue Artificial Intelligence',
    'Subspace Distortion',
  ]) {
    const id = ctx.getCard(name).arenaId
    if (id) {
      poolIds.push(id)
      poolIds.push(id)
    }
  }

  // Feed a realistic Course line (populates Deckbuilding + Match maindeck silently without overriding Draft view yet)
  const course = {
    Courses: [
      {
        InternalEventName: 'PremierDraft_TRK_20261218',
        CurrentWins: 4,
        CurrentLosses: 1,
        CardPool: poolIds,
        CourseDeck: {
          MainDeck: [...deckIds, { cardId: 91029, quantity: 1 }, { cardId: 80001, quantity: 8 }, { cardId: 80002, quantity: 8 }],
          Sideboard: [],
        },
      },
    ],
  }
  await sm.processLine(`[UnityCrossThreadLogger] ${JSON.stringify(course)}`)

  // Feed a realistic Turn 4 Match state (opponent in BR with 2 untapped mana -> Swamp + Mountain open!)
  const matchRoom = {
    matchGameRoomStateChangedEvent: {
      gameRoomInfo: {
        gameRoomConfig: {
          matchId: 'demo-match-trk-1',
          reservedPlayers: [
            { playerName: 'Raphael', systemSeatId: 1, teamId: 1, eventId: 'PremierDraft_TRK_20261218' },
            { playerName: 'MythicOpp_77', systemSeatId: 2, teamId: 2, eventId: 'PremierDraft_TRK_20261218' },
          ],
        },
      },
    },
  }
  await sm.processLine(JSON.stringify(matchRoom))

  const greState = {
    greToClientEvent: {
      greToClientMessages: [
        {
          systemSeatIds: [1],
          gameStateMessage: {
            turnInfo: { turnNumber: 4 },
            zones: [
              { zoneId: 1, type: 'ZoneType_Hand', ownerSeatId: 1 },
              { zoneId: 2, type: 'ZoneType_Battlefield' },
              { zoneId: 3, type: 'ZoneType_Graveyard', ownerSeatId: 1 },
              { zoneId: 4, type: 'ZoneType_Graveyard', ownerSeatId: 2 },
            ],
            gameObjects: [
              // Our hand + battlefield (10 cards drawn so 30 remain in library)
              { instanceId: 1, grpId: 91001, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 2 },
              { instanceId: 2, grpId: 91003, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 2 },
              { instanceId: 3, grpId: 91008, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 3 },
              { instanceId: 4, grpId: 91002, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 1 },
              { instanceId: 5, grpId: 91015, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 1 },
              { instanceId: 6, grpId: 91029, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], ownerSeatId: 1, zoneId: 2 },
              { instanceId: 7, grpId: 80001, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Swamp'], ownerSeatId: 1, zoneId: 2 },
              { instanceId: 8, grpId: 80001, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Swamp'], ownerSeatId: 1, zoneId: 2 },
              { instanceId: 9, grpId: 80002, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Forest'], ownerSeatId: 1, zoneId: 2 },
              { instanceId: 10, grpId: 91011, type: 'GameObjectType_Card', ownerSeatId: 1, zoneId: 1 },
              // Opponent revealed cards (BR): 1 tapped Swamp, 1 untapped Swamp, 1 untapped Mountain -> 2 open BR mana!
              { instanceId: 21, grpId: 91019, type: 'GameObjectType_Card', ownerSeatId: 2, zoneId: 2 },
              { instanceId: 22, grpId: 91017, type: 'GameObjectType_Card', ownerSeatId: 2, zoneId: 4 },
              { instanceId: 23, grpId: 91020, type: 'GameObjectType_Card', ownerSeatId: 2, zoneId: 2 },
              { instanceId: 24, grpId: 80001, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Swamp'], ownerSeatId: 2, zoneId: 2, isTapped: true },
              { instanceId: 25, grpId: 80001, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Swamp'], ownerSeatId: 2, zoneId: 2, isTapped: false },
              { instanceId: 26, grpId: 80003, type: 'GameObjectType_Card', cardTypes: ['CardType_Land'], subtypes: ['SubType_Mountain'], ownerSeatId: 2, zoneId: 2, isTapped: false },
            ],
          },
        },
      ],
    },
  }
  await sm.processLine(JSON.stringify(greState))

  // Finish with an active Draft booster P1P5 so the default opening showcase is the crisp Live Draft V2 view
  sm.openPackByNames(DEMO_PACKS[2].options, 0, 4)
}
