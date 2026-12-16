import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'

export type CohortMode = 'bySkill' | 'byOutcome'

export interface CohortV4 {
  n: number
  pickEdgeCurveP1P10: Array<number | null>
  top2PackRate: number
  passWeakRareRate: number | null
  offColorSignalTake: number | null
  goodWheelShare: number
  p23PickWr: number
  trapCardsMd: number
  trueSplashRate: number
}

export interface ThreeFamilySplit {
  top: CohortV4
  mid: CohortV4
  bot: CohortV4
}

export interface DraftFormatMetricsV4 {
  version: number
  formatMeanWr: number
  bySkill: ThreeFamilySplit
  byOutcome: ThreeFamilySplit
}

export interface DraftFormatBlueprintRow {
  setCode: string
  format: string
  setName: string
  releaseDate: string | null
  datasetUpdatedAt: string | null
  totalDrafts: number
  topDrafts: number
  avgDrafts: number
  metrics: DraftFormatMetricsV4
}

export interface DraftFormatBlueprintsV4Result {
  formats: DraftFormatBlueprintRow[]
  totalDrafts: number
  avgBySkill: ThreeFamilySplit | null
  avgByOutcome: ThreeFamilySplit | null
}

function mean(nums: number[], digits = 1): number {
  if (!nums.length) return 0
  const p = 10 ** digits
  return Math.round((nums.reduce((s, v) => s + v, 0) / nums.length) * p) / p
}

function meanNull(nums: Array<number | null | undefined>, digits = 1): number | null {
  const valid = nums.filter((v): v is number => v != null && Number.isFinite(v))
  return valid.length ? mean(valid, digits) : null
}

function averageCohortV4(list: CohortV4[]): CohortV4 {
  const curve = Array.from({ length: 10 }, (_, idx) =>
    meanNull(
      list.map((c) => c.pickEdgeCurveP1P10?.[idx]),
      2,
    ),
  )
  return {
    n: list.reduce((s, c) => s + (c.n || 0), 0),
    pickEdgeCurveP1P10: curve,
    top2PackRate: mean(list.map((c) => c.top2PackRate), 1),
    passWeakRareRate: meanNull(list.map((c) => c.passWeakRareRate), 1),
    offColorSignalTake: meanNull(list.map((c) => c.offColorSignalTake), 1),
    goodWheelShare: mean(list.map((c) => c.goodWheelShare), 1),
    p23PickWr: mean(list.map((c) => c.p23PickWr), 2),
    trapCardsMd: mean(list.map((c) => c.trapCardsMd), 2),
    trueSplashRate: mean(list.map((c) => c.trueSplashRate), 1),
  }
}

function averageSplit(splits: ThreeFamilySplit[]): ThreeFamilySplit | null {
  if (!splits.length) return null
  return {
    top: averageCohortV4(splits.map((s) => s.top)),
    mid: averageCohortV4(splits.map((s) => s.mid)),
    bot: averageCohortV4(splits.map((s) => s.bot)),
  }
}

export function useDraftFormatBlueprints(format = 'PremierDraft', enabled = true) {
  return useQuery({
    queryKey: queryKeys.draftFormatBlueprints(format),
    queryFn: async (): Promise<DraftFormatBlueprintsV4Result> => {
      const { data, error } = await supabase
        .from('draft_format_blueprints')
        .select('set_code, format, set_name, release_date, dataset_updated_at, total_drafts, top_drafts, avg_drafts, metrics')
        .eq('format', format)
        .order('release_date', { ascending: false, nullsFirst: false })

      if (error) throw error

      const formats: DraftFormatBlueprintRow[] = (data || [])
        .filter((r: any) => r?.metrics?.version === 4 && r?.metrics?.bySkill?.top && r?.metrics?.byOutcome?.top)
        .map((r: any) => ({
          setCode: r.set_code,
          format: r.format,
          setName: r.set_name || r.set_code,
          releaseDate: r.release_date ?? null,
          datasetUpdatedAt: r.dataset_updated_at ?? null,
          totalDrafts: Number(r.total_drafts || 0),
          topDrafts: Number(r.top_drafts || 0),
          avgDrafts: Number(r.avg_drafts || 0),
          metrics: r.metrics as DraftFormatMetricsV4,
        }))

      return {
        formats,
        totalDrafts: formats.reduce((s, f) => s + f.totalDrafts, 0),
        avgBySkill: averageSplit(formats.map((f) => f.metrics.bySkill)),
        avgByOutcome: averageSplit(formats.map((f) => f.metrics.byOutcome)),
      }
    },
    enabled,
    staleTime: 60 * 60_000,
    gcTime: 2 * 60 * 60_000,
  })
}
