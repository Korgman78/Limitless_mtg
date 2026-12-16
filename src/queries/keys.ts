export const queryKeys = {
  sets: ['sets'] as const,
  decks: (set: string, format: string) => ['decks', set, format] as const,
  cards: (set: string, format: string, archetype: string) =>
    ['cards', set, format, archetype] as const,
  cardImages: (set: string) => ['cardImages', set] as const,
  formatFlex: (set: string, format: string) =>
    ['formatFlex', set, format] as const,
  formatNiche: (set: string, format: string) =>
    ['formatNiche', set, format] as const,
  formatContexts: (set: string, format: string) =>
    ['formatContexts', set, format] as const,
  archetypeCards: (set: string, format: string, colors: string) =>
    ['archetypeCards', set, format, colors] as const,
  cardCrossPerf: (set: string, format: string, cardName: string) =>
    ['cardCrossPerf', set, format, cardName] as const,
  formatComparison: (set: string, mode: string) =>
    ['formatComparison', set, mode] as const,
  playerLevelComparison: (set: string, format: string) =>
    ['playerLevelComparison', set, format] as const,
  compareSamples: (set: string, subject: string, formatA: string, formatB: string) =>
    ['compareSamples', set, subject, formatA, formatB] as const,
  articles: (setFilter: string) => ['articles', setFilter] as const,
  article: (id: string | number) => ['article', id] as const,
  formatBalance: (set: string) => ['formatBalance', set] as const,
  skeletons: (set: string, format: string) => ['skeletons', set, format] as const,
  cardSynergies: (set: string, format: string, cardName: string) =>
    ['cardSynergies', set, format, cardName] as const,
  metagamePulse: (set: string, format: string, window: string) =>
    ['metagamePulse', set, format, window] as const,
  trophyDeckMap: (set: string, format: string) =>
    ['trophyDeckMap', set, format] as const,
  trophyDeck: (aggregateId: string) =>
    ['trophyDeck', aggregateId] as const,
  cardMap: (set: string, format: string) =>
    ['cardMap', set, format] as const,
  draftPracticeList: (set: string, format: string) =>
    ['draftPracticeList', set, format] as const,
  draftPractice: (aggregateId: string) =>
    ['draftPractice', aggregateId] as const,
  draftDrillPool: (set: string, format: string, seed: number) =>
    ['draftDrillPool', set, format, seed] as const,
  draftFormatBlueprints: (format: string) =>
    ['draftFormatBlueprints', format] as const,
  formatSynergies: (set: string, format: string) =>
    ['formatSynergies', set, format] as const,
  topFormatSynergies: (set: string, format: string, limit: number) =>
    ['topFormatSynergies', set, format, limit] as const,
}
