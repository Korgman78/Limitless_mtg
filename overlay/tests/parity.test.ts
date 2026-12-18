/**
 * Strict 1:1 Python <-> TypeScript Parity Verification against all 24 real picks
 * in `backend/draft-assistant/artifacts/parity_fixtures.json`.
 *
 * Checks seat_weights, pool_strength, all 18 features, raw scores, softmax probs,
 * and top_recommendation to < 1e-4 absolute tolerance.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  SetContextV2,
  PoolStateV2,
  extractPackFeaturesV2,
  getPhaseWeightVector,
  phaseOfPick,
  type DraftModelWeightsV2,
  type RawSetContext,
} from '../src/core/draftEngineV2.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '../..')

const weightsPath = path.join(REPO_ROOT, 'backend/draft-assistant/artifacts/draft_model_weights.json')
const fixturesPath = path.join(REPO_ROOT, 'backend/draft-assistant/artifacts/parity_fixtures.json')
const cacheDir = path.join(REPO_ROOT, 'backend/tmp/draft_training')

interface ParityFixture {
  set_code: string
  draft_id: string
  pack: number
  pick: number
  phase: number
  pool: string[]
  options: string[]
  taken: string
  seat_weights: number[]
  pool_strength: number
  color_openness: number[]
  p1_packs_seen: number
  features: number[][]
  scores: number[]
  probs: number[]
  top_recommendation: string
}

const weights: DraftModelWeightsV2 = JSON.parse(fs.readFileSync(weightsPath, 'utf-8'))
const fixtures: ParityFixture[] = JSON.parse(fs.readFileSync(fixturesPath, 'utf-8'))

const ctxCache = new Map<string, SetContextV2>()
function getCtx(setCode: string): SetContextV2 {
  let ctx = ctxCache.get(setCode)
  if (!ctx) {
    const raw: RawSetContext = JSON.parse(
      fs.readFileSync(path.join(cacheDir, `set_ctx_${setCode}.json`), 'utf-8'),
    )
    ctx = new SetContextV2(raw)
    ctxCache.set(setCode, ctx)
  }
  return ctx
}

const TOL = 1e-4
let maxSeatErr = 0
let maxFeatErr = 0
let maxScoreErr = 0
let maxProbErr = 0
let failures = 0

for (let i = 0; i < fixtures.length; i++) {
  const fx = fixtures[i]
  const ctx = getCtx(fx.set_code)
  const pool = new PoolStateV2(ctx, weights.seat_softmax_tau, weights.pool_strength_sat ?? 35.0)
  for (const card of fx.pool) pool.add(card)
  pool.setOpennessState(fx.color_openness, fx.p1_packs_seen)

  const { weights: seatW, poolStrength } = pool.seatWeights()
  const ph = phaseOfPick(fx.pack, fx.pick)
  if (ph !== fx.phase) {
    console.error(`[FAIL #${i}] Phase mismatch: TS=${ph}, Py=${fx.phase}`)
    failures++
  }

  for (let pi = 0; pi < 10; pi++) {
    const err = Math.abs(seatW[pi] - fx.seat_weights[pi])
    if (err > maxSeatErr) maxSeatErr = err
  }
  const strErr = Math.abs(poolStrength - fx.pool_strength)
  if (strErr > maxSeatErr) maxSeatErr = strErr

  const feats = extractPackFeaturesV2(ctx, pool, fx.options, fx.pack, fx.pick)
  const wVec = getPhaseWeightVector(weights, ph)
  const scores = feats.map((row) => row.reduce((acc, v, j) => acc + v * wVec[j], 0))
  const maxS = Math.max(...scores)
  const exps = scores.map((s) => Math.exp(s - maxS))
  const sumE = exps.reduce((a, b) => a + b, 0)
  const probs = exps.map((e) => e / sumE)

  let bestIdx = 0
  for (let k = 1; k < scores.length; k++) if (scores[k] > scores[bestIdx]) bestIdx = k
  const topRec = fx.options[bestIdx]

  for (let r = 0; r < fx.options.length; r++) {
    for (let c = 0; c < 18; c++) {
      const err = Math.abs(feats[r][c] - fx.features[r][c])
      if (err > maxFeatErr) maxFeatErr = err
      if (err > TOL) {
        console.error(
          `[FAIL #${i} ${fx.set_code} P${fx.pack + 1}P${fx.pick + 1}] opt=${fx.options[r]} feat[${c}] TS=${feats[r][c]} Py=${fx.features[r][c]}`,
        )
        failures++
      }
    }
    const sErr = Math.abs(scores[r] - fx.scores[r])
    const pErr = Math.abs(probs[r] - fx.probs[r])
    if (sErr > maxScoreErr) maxScoreErr = sErr
    if (pErr > maxProbErr) maxProbErr = pErr
  }

  if (topRec !== fx.top_recommendation) {
    console.error(`[FAIL #${i}] Top rec mismatch: TS=${topRec}, Py=${fx.top_recommendation}`)
    failures++
  }
}

console.log(`=== Python <-> TypeScript Parity Check (${fixtures.length} real picks across 6 sets) ===`)
console.log(`  maxSeatErr  = ${maxSeatErr.toExponential(3)}`)
console.log(`  maxFeatErr  = ${maxFeatErr.toExponential(3)}`)
console.log(`  maxScoreErr = ${maxScoreErr.toExponential(3)}`)
console.log(`  maxProbErr  = ${maxProbErr.toExponential(3)}`)

if (failures > 0 || maxSeatErr > TOL || maxFeatErr > TOL || maxScoreErr > TOL || maxProbErr > TOL) {
  console.error(`PARITY FAILED (${failures} errors)`)
  process.exit(1)
} else {
  console.log(`PASS — 24/24 fixtures matched within < ${TOL}!`)
}
