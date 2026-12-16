import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { queryKeys } from './keys'

export interface MaindeckBlueprint {
  cmc12: number
  cmc3: number
  cmc4: number
  cmc5p: number
  creatures: number
  nonCreatures: number
  removals: number
  fixers: number
  hybridOnColor: number
}

export interface TopCohortV2 {
  n: number
  trueSplashRate: number
  wheelPlayables: number
  wheelMdRate: number
  offColorSignalTakeRate: number
  p1p1PlayRate: number | null
  p1p1RmRate: number | null
  p1p1CuRate: number | null
  p2p3BombTakeRate: number | null
  p2p3BombPlayRate: number | null
  lockCurveP1P8: number[]
  maindeck: MaindeckBlueprint
}

export interface AvgCohortV2 {
  n: number
  trueSplashRate: number
  wheelPlayables: number
  wheelMdRate: number
  offColorSignalTakeRate: number
  p1p1PlayRate: number | null
  lockCurveP1P8: number[]
  maindeck: MaindeckBlueprint
}

export interface DraftEdgesV2 {
  cardEvalWrDelta: number
  offColorSignalDelta: number
  p2p3BombTakeDelta: number | null
  priorityShifts: {
    fixers: number | null
    twoDrops: number | null
    removals: number | null
    rares: number | null
  }
}

export interface PairOverIndexItem {
  pair: string
  topShare: number
  avgShare: number
  delta: number
}

export interface DraftFormatMetricsV2 {
  version: number
  formatMeanWr: number
  top: TopCohortV2
  avg: AvgCohortV2
  edges: DraftEdgesV2
  pairOverIndex: PairOverIndexItem[]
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
  metrics: DraftFormatMetricsV2
}

export interface MetricRange {
  min: number
  minSet: string
  max: number
  maxSet: string
  avg: number
}

export interface DraftFormatBlueprintsSummary {
  formats: DraftFormatBlueprintRow[]
  totalDrafts: number
  totalTopDrafts: number
  totalAvgDrafts: number
  avgTop: TopCohortV2 | null
  avgAvg: AvgCohortV2 | null
  avgEdges: {
    cardEvalWrDelta: number
    offColorSignalDelta: number
    p2p3BombTakeDelta: number | null
  } | null
  ranges: {
    cmc12: MetricRange | null
    trueSplashRate: MetricRange | null
    wheelPlayables: MetricRange | null
    offColorSignalTakeRate: MetricRange | null
    creatures: MetricRange | null
    removals: MetricRange | null
    fixers: MetricRange | null
    p2p3BombTakeRate: MetricRange | null
  }
}

function mean(nums: number[], digits = 1): number {
  if (!nums.length) return 0
  const m = nums.reduce((s, v) => s + v, 0) / nums.length
  const p = 10 ** digits
  return Math.round(m * p) / p
}

function meanNullable(nums: Array<number | null | undefined>, digits = 1): number | null {
  const valid = nums.filter((v): v is number => v != null && Number.isFinite(v))
  if (!valid.length) return null
  return mean(valid, digits)
}

function buildRange(
  formats: DraftFormatBlueprintRow[],
  getter: (f: DraftFormatBlueprintRow) => number | null | undefined,
  digits = 1,
): MetricRange | null {
  const pts: Array<{ setCode: string; val: number }> = []
  for (const f of formats) {
    const v = getter(f)
    if (v != null && Number.isFinite(v)) pts.push({ setCode: f.setCode, val: v })
  }
  if (!pts.length) return null
  let minPt = pts[0]
  let maxPt = pts[0]
  let sum = 0
  for (const p of pts) {
    sum += p.val
    if (p.val < minPt.val) minPt = p
    if (p.val > maxPt.val) maxPt = p
  }
  const factor = 10 ** digits
  return {
    min: minPt.val,
    minSet: minPt.setCode,
    max: maxPt.val,
    maxSet: maxPt.setCode,
    avg: Math.round((sum / pts.length) * factor) / factor,
  }
}

function averageMaindeck(list: MaindeckBlueprint[]): MaindeckBlueprint {
  return {
    cmc12: mean(list.map((m) => m.cmc12), 2),
    cmc3: mean(list.map((m) => m.cmc3), 2),
    cmc4: mean(list.map((m) => m.cmc4), 2),
    cmc5p: mean(list.map((m) => m.cmc5p), 2),
    creatures: mean(list.map((m) => m.creatures), 1),
    nonCreatures: mean(list.map((m) => m.nonCreatures), 1),
    removals: mean(list.map((m) => m.removals), 2),
    fixers: mean(list.map((m) => m.fixers), 2),
    hybridOnColor: mean(list.map((m) => m.hybridOnColor), 1),
  }
}

function averageCurve(curves: number[][]): number[] {
  return Array.from({ length: 8 }, (_, idx) =>
    mean(
      curves
        .map((c) => c?.[idx])
        .filter((v): v is number => v != null && Number.isFinite(v)),
      1,
    ),
  )
}

export function useDraftFormatBlueprints(format = 'PremierDraft', enabled = true) {
  return useQuery({
    queryKey: queryKeys.draftFormatBlueprints(format),
    queryFn: async (): Promise<DraftFormatBlueprintsSummary> => {
      const { data, error } = await supabase
        .from('draft_format_blueprints')
        .select('set_code, format, set_name, release_date, dataset_updated_at, total_drafts, top_drafts, avg_drafts, metrics')
        .eq('format', format)
        .order('release_date', { ascending: false, nullsFirst: false })

      if (error) throw error

      const formats: DraftFormatBlueprintRow[] = (data || [])
        .filter((r: any) => r?.metrics?.version === 2 && r?.metrics?.top?.maindeck && r?.metrics?.edges)
        .map((r: any) => ({
          setCode: r.set_code,
          format: r.format,
          setName: r.set_name || r.set_code,
          releaseDate: r.release_date ?? null,
          datasetUpdatedAt: r.dataset_updated_at ?? null,
          totalDrafts: Number(r.total_drafts || 0),
          topDrafts: Number(r.top_drafts || 0),
          avgDrafts: Number(r.avg_drafts || 0),
          metrics: r.metrics as DraftFormatMetricsV2,
        }))

      const totalDrafts = formats.reduce((s, f) => s + f.totalDrafts, 0)
      const totalTopDrafts = formats.reduce((s, f) => s + f.topDrafts, 0)
      const totalAvgDrafts = formats.reduce((s, f) => s + f.avgDrafts, 0)

      const tops = formats.map((f) => f.metrics.top)
      const avgs = formats.map((f) => f.metrics.avg)
      const edges = formats.map((f) => f.metrics.edges)

      const avgTop: TopCohortV2 | null =
        tops.length > 0
          ? {
              n: totalTopDrafts,
              trueSplashRate: mean(tops.map((t) => t.trueSplashRate), 1),
              wheelPlayables: mean(tops.map((t) => t.wheelPlayables), 2),
              wheelMdRate: mean(tops.map((t) => t.wheelMdRate), 1),
              offColorSignalTakeRate: mean(tops.map((t) => t.offColorSignalTakeRate), 1),
              p1p1PlayRate: meanNullable(tops.map((t) => t.p1p1PlayRate), 1),
              p1p1RmRate: meanNullable(tops.map((t) => t.p1p1RmRate), 1),
              p1p1CuRate: meanNullable(tops.map((t) => t.p1p1CuRate), 1),
              p2p3BombTakeRate: meanNullable(tops.map((t) => t.p2p3BombTakeRate), 1),
              p2p3BombPlayRate: meanNullable(tops.map((t) => t.p2p3BombPlayRate), 1),
              lockCurveP1P8: averageCurve(tops.map((t) => t.lockCurveP1P8)),
              maindeck: averageMaindeck(tops.map((t) => t.maindeck)),
            }
          : null

      const avgAvg: AvgCohortV2 | null =
        avgs.length > 0
          ? {
              n: totalAvgDrafts,
              trueSplashRate: mean(avgs.map((a) => a.trueSplashRate), 1),
              wheelPlayables: mean(avgs.map((a) => a.wheelPlayables), 2),
              wheelMdRate: mean(avgs.map((a) => a.wheelMdRate), 1),
              offColorSignalTakeRate: mean(avgs.map((a) => a.offColorSignalTakeRate), 1),
              p1p1PlayRate: meanNullable(avgs.map((a) => a.p1p1PlayRate), 1),
              lockCurveP1P8: averageCurve(avgs.map((a) => a.lockCurveP1P8)),
              maindeck: averageMaindeck(avgs.map((a) => a.maindeck)),
            }
          : null

      const avgEdges =
        edges.length > 0
          ? {
              cardEvalWrDelta: mean(edges.map((e) => e.cardEvalWrDelta), 2),
              offColorSignalDelta: mean(edges.map((e) => e.offColorSignalDelta), 1),
              p2p3BombTakeDelta: meanNullable(edges.map((e) => e.p2p3BombTakeDelta), 1),
            }
          : null

      return {
        formats,
        totalDrafts,
        totalTopDrafts,
        totalAvgDrafts,
        avgTop,
        avgAvg,
        avgEdges,
        ranges: {
          cmc12: buildRange(formats, (f) => f.metrics.top.maindeck.cmc12, 2),
          trueSplashRate: buildRange(formats, (f) => f.metrics.top.trueSplashRate, 1),
          wheelPlayables: buildRange(formats, (f) => f.metrics.top.wheelPlayables, 2),
          offColorSignalTakeRate: buildRange(formats, (f) => f.metrics.top.offColorSignalTakeRate, 1),
          creatures: buildRange(formats, (f) => f.metrics.top.maindeck.creatures, 1),
          removals: buildRange(formats, (f) => f.metrics.top.maindeck.removals, 2),
          fixers: buildRange(formats, (f) => f.metrics.top.maindeck.fixers, 2),
          p2p3BombTakeRate: buildRange(formats, (f) => f.metrics.top.p2p3BombTakeRate, 1),
        },
      }
    },
    enabled,
    staleTime: 60 * 60_000,
    gcTime: 2 * 60 * 60_000,
  })
}
