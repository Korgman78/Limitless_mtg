import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'

export interface PlayerLevelPivotRow {
  card_name: string
  rarity: string | null
  colors: string | null
  card_wr_top?: number | null
  card_wr_middle?: number | null
  card_wr_bottom?: number | null
  card_wr_global?: number | null
  card_alsa_top?: number | null
  card_alsa_middle?: number | null
  card_alsa_bottom?: number | null
  card_alsa_global?: number | null
  img_count_top?: number | null
  img_count_middle?: number | null
  img_count_bottom?: number | null
  img_count_global?: number | null
}

const PAGE_SIZE = 1000

async function fetchAllPlayerLevelStats(activeSet: string, format: string) {
  const rows: any[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('card_player_level_stats')
      .select('card_name, rarity, colors, player_level, gih_wr, alsa, img_count')
      .eq('set_code', activeSet)
      .eq('format', format)
      .order('card_name', { ascending: true })
      .order('player_level', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    const page = data ?? []
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
  }
  return rows
}

/**
 * Comparaison des cartes par niveau de joueur (top / middle / bottom / global)
 * pour un set et un format donnés. Lit `card_player_level_stats` (WR + ALSA +
 * img_count) et `card_stats` (Global) pour exposer à la fois le tableau comparatif,
 * le filtre d'échantillon et le quadrant Skill-Gap (ALSA vs WR).
 */
export function usePlayerLevelComparison(activeSet: string, format: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.playerLevelComparison(activeSet, format),
    queryFn: async (): Promise<PlayerLevelPivotRow[]> => {
      const [levelRows, globalRes] = await Promise.all([
        fetchAllPlayerLevelStats(activeSet, format),
        supabase
          .from('card_stats')
          .select('card_name, rarity, colors, gih_wr, alsa, img_count')
          .eq('set_code', activeSet)
          .eq('format', format)
          .eq('filter_context', 'Global'),
      ])
      if (globalRes.error) throw globalRes.error

      const byCard = new Map<string, PlayerLevelPivotRow>()
      const getOrCreate = (name: string, rarity: string | null, colors: string | null): PlayerLevelPivotRow => {
        let row = byCard.get(name)
        if (!row) {
          row = { card_name: name, rarity, colors }
          byCard.set(name, row)
        } else {
          if (!row.rarity && rarity) row.rarity = rarity
          if (!row.colors && colors) row.colors = colors
        }
        return row
      }

      for (const r of globalRes.data ?? []) {
        if (!r.card_name) continue
        const row = getOrCreate(r.card_name, r.rarity ?? null, r.colors ?? null)
        row.card_wr_global = r.gih_wr ?? null
        row.card_alsa_global = r.alsa ?? null
        row.img_count_global = r.img_count ?? null
      }

      for (const r of levelRows) {
        if (!r.card_name) continue
        const lvl = String(r.player_level || '').toLowerCase()
        if (lvl !== 'top' && lvl !== 'middle' && lvl !== 'bottom') continue
        const row = getOrCreate(r.card_name, r.rarity ?? null, r.colors ?? null)
        ;(row as any)[`card_wr_${lvl}`] = r.gih_wr ?? null
        ;(row as any)[`card_alsa_${lvl}`] = r.alsa ?? null
        ;(row as any)[`img_count_${lvl}`] = r.img_count ?? null
      }

      return [...byCard.values()]
    },
    enabled: enabled && !!activeSet,
    staleTime: 5 * 60_000,
  })
}
