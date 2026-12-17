"""Train and cross-validate the V2 4-phase Conditional Logit Draft Pick Model.

Trains on Top-player PremierDraft runs (0-3..7-2, zero survivorship bias) across
multiple sets, runs strict Leave-One-Set-Out cross-validation with EV guardrails,
feature ablation, hard-pivot stratification, and a HistGradientBoosting ceiling.

Exports:
  - `backend/draft-assistant/artifacts/draft_model_weights.json` (version 2, ready for TS/Electron)
  - `backend/draft-assistant/artifacts/parity_fixtures.json` (24 real picks for 1:1 TS parity tests)
"""

from __future__ import annotations

import gzip
import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from sklearn.ensemble import HistGradientBoostingClassifier

from feature_extractor import (
    FEATURE_NAMES,
    N_FEATURES,
    PHASE_NAMES,
    PHASES,
    POOL_STRENGTH_SAT,
    SEAT_SOFTMAX_TAU,
    PoolState,
    SetContext,
    extract_pack_features,
    phase_of_pick,
)

HERE = Path(__file__).resolve().parent
ARTIFACTS_DIR = HERE / "artifacts"

DEFAULT_L2_REG = 5e-4
DEFAULT_SMOOTH_REG = 2e-3


@dataclass
class PackedDataset:
    """Flat, contiguous representation of draft picks for fast vectorized Conditional Logit."""

    set_code: str
    X: np.ndarray            # (total_opts, N_FEATURES) float32
    offsets: np.ndarray      # (N + 1,) int32
    chosen: np.ndarray       # (N,) int32 — index within [0, n_opts)
    phases: np.ndarray       # (N,) int8  — phase 0..3
    pack_nums: np.ndarray    # (N,) int8  — 0..2
    pick_nums: np.ndarray    # (N,) int8  — 0..13
    is_pivot_pod: np.ndarray # (N,) bool  — True if draft touched >=3 colors by P1P6
    opt_wr_rel: np.ndarray   # (total_opts,) float32 — wr_global - format_mean (for EV guardrails)
    opt_is_rm: np.ndarray    # (total_opts,) bool
    opt_is_land: np.ndarray  # (total_opts,) bool
    n_drafts: int

    @property
    def n_picks(self) -> int:
        return len(self.chosen)


def build_packed_dataset(
    set_code: str,
    jsonl_gz_path: Path,
    ctx: SetContext,
    max_drafts: int | None = None,
    collect_fixtures: int = 0,
) -> tuple[PackedDataset, list[dict]]:
    """Stream compact draft sample into a PackedDataset (and optional parity fixtures)."""
    X_chunks: list[np.ndarray] = []
    wr_chunks: list[np.ndarray] = []
    rm_chunks: list[np.ndarray] = []
    lnd_chunks: list[np.ndarray] = []
    offsets = [0]
    chosen: list[int] = []
    phases: list[int] = []
    pack_nums: list[int] = []
    pick_nums: list[int] = []
    pivot_flags: list[bool] = []
    fixtures: list[dict] = []

    n_drafts = 0
    with gzip.open(jsonl_gz_path, "rt", encoding="utf-8") as f:
        for line in f:
            if max_drafts is not None and n_drafts >= max_drafts:
                break
            d = json.loads(line)
            picks = d["picks"]
            if len(picks) < 30:
                continue
            n_drafts += 1

            early_colors: set[str] = set()
            for p in picks:
                if p["pack"] == 0 and p["pick"] < 6:
                    early_colors.update(ctx.get_card(p["taken"]).colors)
            is_pivot = len(early_colors) >= 3

            pool = PoolState(ctx)
            for p in picks:
                opts = p["options"]
                taken = p["taken"]
                if len(opts) < 2:
                    pool.add(taken)
                    continue

                uniq_opts: list[str] = []
                seen_opts: set[str] = set()
                for o in opts:
                    if o not in seen_opts:
                        seen_opts.add(o)
                        uniq_opts.append(o)
                if len(uniq_opts) < 2 or taken not in seen_opts:
                    pool.add(taken)
                    continue

                c_idx = uniq_opts.index(taken)
                feats = extract_pack_features(ctx, pool, uniq_opts, p["pack"], p["pick"])

                if collect_fixtures > len(fixtures) and p["pick"] in (0, 5, 6, 8) and p["pack"] in (0, 1):
                    w_seat, p_str = pool.seat_weights()
                    fixtures.append({
                        "set_code": set_code,
                        "draft_id": d["draft_id"],
                        "pack": p["pack"],
                        "pick": p["pick"],
                        "phase": phase_of_pick(p["pack"], p["pick"]),
                        "pool": [pc.name for pc in pool.cards],
                        "options": uniq_opts,
                        "taken": taken,
                        "seat_weights": [round(float(x), 6) for x in w_seat],
                        "pool_strength": round(float(p_str), 6),
                        "color_openness": [round(float(x), 6) for x in pool.color_openness],
                        "p1_packs_seen": pool.p1_packs_seen,
                        "features": [[round(float(v), 6) for v in row] for row in feats],
                    })

                X_chunks.append(feats.astype(np.float32))
                wr_chunks.append(np.array([ctx.get_card(o).wr_global - ctx.format_mean for o in uniq_opts], dtype=np.float32))
                rm_chunks.append(np.array([ctx.get_card(o).is_rm for o in uniq_opts], dtype=bool))
                lnd_chunks.append(np.array([ctx.get_card(o).is_land for o in uniq_opts], dtype=bool))

                offsets.append(offsets[-1] + len(uniq_opts))
                chosen.append(c_idx)
                phases.append(phase_of_pick(p["pack"], p["pick"]))
                pack_nums.append(p["pack"])
                pick_nums.append(p["pick"])
                pivot_flags.append(is_pivot)

                # Update strictly PRIOR Pack-1 table openness AFTER scoring current booster
                pool.observe_pack(uniq_opts, p["pack"], p["pick"])
                pool.add(taken)

    X = np.vstack(X_chunks) if X_chunks else np.zeros((0, N_FEATURES), dtype=np.float32)
    return (
        PackedDataset(
            set_code=set_code,
            X=X,
            offsets=np.array(offsets, dtype=np.int32),
            chosen=np.array(chosen, dtype=np.int32),
            phases=np.array(phases, dtype=np.int8),
            pack_nums=np.array(pack_nums, dtype=np.int8),
            pick_nums=np.array(pick_nums, dtype=np.int8),
            is_pivot_pod=np.array(pivot_flags, dtype=bool),
            opt_wr_rel=np.concatenate(wr_chunks) if wr_chunks else np.zeros(0, dtype=np.float32),
            opt_is_rm=np.concatenate(rm_chunks) if rm_chunks else np.zeros(0, dtype=bool),
            opt_is_land=np.concatenate(lnd_chunks) if lnd_chunks else np.zeros(0, dtype=bool),
            n_drafts=n_drafts,
        ),
        fixtures,
    )


def concat_datasets(
    datasets: list[PackedDataset],
    feature_mask: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Concatenate PackedDatasets into flat arrays for fast optimization."""
    Xs: list[np.ndarray] = []
    offs_list: list[np.ndarray] = []
    chosen_list: list[np.ndarray] = []
    phase_list: list[np.ndarray] = []
    base = 0
    for ds in datasets:
        X = ds.X if feature_mask is None else ds.X[:, feature_mask]
        Xs.append(X)
        offs_list.append(ds.offsets[:-1] + base)
        chosen_list.append(ds.chosen)
        phase_list.append(ds.phases)
        base += len(X)
    X_all = np.vstack(Xs).astype(np.float64, copy=False)
    starts = np.concatenate(offs_list)
    ends = np.append(starts[1:], len(X_all))
    chosen_all = np.concatenate(chosen_list)
    phases_all = np.concatenate(phase_list)
    return X_all, np.stack([starts, ends], axis=1), chosen_all, phases_all


def fit_conditional_logit_4phase(
    datasets: list[PackedDataset],
    feature_mask: np.ndarray | None = None,
    l2_reg: float = DEFAULT_L2_REG,
    smooth_reg: float = DEFAULT_SMOOTH_REG,
) -> np.ndarray:
    """Fit 4-phase conditional logit weights W of shape (4, K) using BLAS-vectorized L-BFGS-B."""
    X, spans, chosen, phases = concat_datasets(datasets, feature_mask)
    n_picks = len(chosen)
    k_feat = X.shape[1]
    n_phases = len(PHASES)

    starts = spans[:, 0]
    counts = spans[:, 1] - starts
    pick_ids = np.repeat(np.arange(n_picks, dtype=np.int32), counts)
    row_phases = np.repeat(phases, counts)
    chosen_rows = starts + chosen

    # Pre-group row indices per phase ONCE for direct BLAS matrix multiply (15x faster)
    ph_indices = [np.flatnonzero(row_phases == ph) for ph in range(n_phases)]
    ph_X = [X[idx] for idx in ph_indices]

    def loss_and_grad(w_flat: np.ndarray) -> tuple[float, np.ndarray]:
        W = w_flat.reshape(n_phases, k_feat)
        scores = np.empty(len(X), dtype=np.float64)
        for ph in range(n_phases):
            idx = ph_indices[ph]
            if len(idx):
                scores[idx] = ph_X[ph] @ W[ph]

        max_per_pick = np.maximum.reduceat(scores, starts)
        exp_s = np.exp(scores - max_per_pick[pick_ids])
        sum_exp = np.add.reduceat(exp_s, starts)
        probs = exp_s / sum_exp[pick_ids]

        nll = -float(np.mean(np.log(np.clip(probs[chosen_rows], 1e-12, 1.0))))

        diff = probs
        diff[chosen_rows] -= 1.0
        diff /= n_picks

        grad = np.zeros_like(W)
        for ph in range(n_phases):
            idx = ph_indices[ph]
            if len(idx):
                grad[ph] = diff[idx] @ ph_X[ph]

        nll += 0.5 * l2_reg * float(np.sum(W * W))
        grad += l2_reg * W

        if smooth_reg > 0:
            for ph in range(n_phases - 1):
                d = W[ph + 1] - W[ph]
                nll += 0.5 * smooth_reg * float(np.sum(d * d))
                grad[ph] -= smooth_reg * d
                grad[ph + 1] += smooth_reg * d

        return nll, grad.ravel()

    w0 = np.zeros(n_phases * k_feat, dtype=np.float64)
    res = minimize(loss_and_grad, w0, jac=True, method="L-BFGS-B", options={"maxiter": 160, "ftol": 1e-8})
    return res.x.reshape(n_phases, k_feat)


def evaluate_model(
    ds: PackedDataset,
    W: np.ndarray,
    feature_mask: np.ndarray | None = None,
) -> dict:
    """Evaluate Top-1, Top-3, MRR, Log-Loss AND EV Guardrails across critical draft slices."""
    X = ds.X if feature_mask is None else ds.X[:, feature_mask]
    X = X.astype(np.float64, copy=False)
    n_picks = ds.n_picks
    starts = ds.offsets[:-1]
    ends = ds.offsets[1:]
    counts = ends - starts
    pick_ids = np.repeat(np.arange(n_picks, dtype=np.int32), counts)
    row_phases = np.repeat(ds.phases, counts)

    scores = np.empty(len(X), dtype=np.float64)
    for ph in range(len(PHASES)):
        idx = np.flatnonzero(row_phases == ph)
        if len(idx):
            scores[idx] = X[idx] @ W[ph]

    max_per_pick = np.maximum.reduceat(scores, starts)
    exp_s = np.exp(scores - max_per_pick[pick_ids])
    sum_exp = np.add.reduceat(exp_s, starts)
    probs = exp_s / sum_exp[pick_ids]

    top1 = np.zeros(n_picks, dtype=bool)
    top3 = np.zeros(n_picks, dtype=bool)
    mrr = np.zeros(n_picks, dtype=np.float64)
    nll = np.zeros(n_picks, dtype=np.float64)

    # EV guardrails on model's #1 recommendation
    rec_wr_p1: list[float] = []
    pwr_opp = 0
    pwr_pass = 0
    trap_picks = 0
    spell_picks = 0

    for i in range(n_picks):
        s, e = starts[i], ends[i]
        c = ds.chosen[i]
        sc = scores[s:e]
        chosen_sc = sc[c]
        better = int(np.sum(sc > chosen_sc + 1e-12))
        rank = better + 1
        top1[i] = rank == 1
        top3[i] = rank <= 3
        mrr[i] = 1.0 / rank
        nll[i] = -math.log(max(1e-12, float(probs[s + c])))

        rec_g = s + int(np.argmax(sc))
        pk, pn = int(ds.pack_nums[i]), int(ds.pick_nums[i])
        if pk == 0 and pn <= 7:
            rec_wr_p1.append(float(ds.opt_wr_rel[rec_g]))
        if not ds.opt_is_land[rec_g] and pn <= 7:
            spell_picks += 1
            if ds.opt_wr_rel[rec_g] <= -3.0:
                trap_picks += 1
        if pn == 0:
            wrs = ds.opt_wr_rel[s:e]
            rms = ds.opt_is_rm[s:e]
            if bool(np.any(rms & (wrs <= -1.0))) and bool(np.any((~rms) & (wrs >= 1.5))):
                pwr_opp += 1
                if not (ds.opt_is_rm[rec_g] and ds.opt_wr_rel[rec_g] <= -1.0):
                    pwr_pass += 1

    def summarize(mask: np.ndarray) -> dict:
        cnt = int(np.sum(mask))
        if cnt == 0:
            return {"n": 0, "top1": 0.0, "top3": 0.0, "mrr": 0.0, "logloss": 0.0}
        return {
            "n": cnt,
            "top1": round(float(np.mean(top1[mask])) * 100, 2),
            "top3": round(float(np.mean(top3[mask])) * 100, 2),
            "mrr": round(float(np.mean(mrr[mask])), 4),
            "logloss": round(float(np.mean(nll[mask])), 4),
        }

    all_mask = np.ones(n_picks, dtype=bool)
    openers_mask = (ds.pack_nums == 0) & (ds.pick_nums <= 3)
    signals_mask = (ds.pack_nums == 0) & (ds.pick_nums >= 4) & (ds.pick_nums <= 7)
    pivots_mask = ds.is_pivot_pod & (ds.pack_nums == 0) & (ds.pick_nums >= 4) & (ds.pick_nums <= 9)
    p2p3_mask = ds.pack_nums >= 1

    return {
        "overall": summarize(all_mask),
        "openers_p1p1_4": summarize(openers_mask),
        "signals_p1p5_8": summarize(signals_mask),
        "pivot_pods_p1p5_10": summarize(pivots_mask),
        "pack2_3": summarize(p2p3_mask),
        "ev_guardrails": {
            "rec_wr_p1": round(float(np.mean(rec_wr_p1)), 2) if rec_wr_p1 else 0.0,
            "pass_weak_rare_pct": round(pwr_pass / max(1, pwr_opp) * 100, 1),
            "trap_pick_pct": round(trap_picks / max(1, spell_picks) * 100, 2),
        },
    }


def evaluate_gbdt_ceiling(
    train_sets: list[PackedDataset],
    test_ds: PackedDataset,
    max_train_rows: int = 450_000,
) -> dict:
    """Train HistGradientBoostingClassifier as a non-linear ceiling benchmark on V2 features."""
    X_tr, spans_tr, chosen_tr, phases_tr = concat_datasets(train_sets)
    starts = spans_tr[:, 0]
    counts = spans_tr[:, 1] - starts
    row_phases = np.repeat(phases_tr, counts).astype(np.float32)

    y_tr = np.zeros(len(X_tr), dtype=np.int8)
    y_tr[starts + chosen_tr] = 1
    X_tr_aug = np.column_stack([X_tr, row_phases])

    if len(X_tr_aug) > max_train_rows:
        rng = np.random.default_rng(42)
        idx = rng.choice(len(X_tr_aug), size=max_train_rows, replace=False)
        X_fit, y_fit = X_tr_aug[idx], y_tr[idx]
    else:
        X_fit, y_fit = X_tr_aug, y_tr

    clf = HistGradientBoostingClassifier(
        max_iter=140,
        max_depth=5,
        learning_rate=0.08,
        l2_regularization=1.0,
        random_state=42,
    )
    clf.fit(X_fit, y_fit)

    t_starts = test_ds.offsets[:-1]
    t_ends = test_ds.offsets[1:]
    t_counts = t_ends - t_starts
    t_row_phases = np.repeat(test_ds.phases, t_counts).astype(np.float32)
    X_te_aug = np.column_stack([test_ds.X, t_row_phases])
    raw_scores = clf.predict_proba(X_te_aug)[:, 1]

    top1 = 0
    top3 = 0
    for i in range(test_ds.n_picks):
        s, e = t_starts[i], t_ends[i]
        sc = raw_scores[s:e]
        chosen_sc = sc[test_ds.chosen[i]]
        rank = int(np.sum(sc > chosen_sc + 1e-12)) + 1
        if rank == 1:
            top1 += 1
        if rank <= 3:
            top3 += 1

    return {
        "n": test_ds.n_picks,
        "top1": round(top1 / max(1, test_ds.n_picks) * 100, 2),
        "top3": round(top3 / max(1, test_ds.n_picks) * 100, 2),
    }


def run_ablation(train_sets: list[PackedDataset], test_ds: PackedDataset) -> list[dict]:
    """Incremental ablation proving each V2 feature group earns its place."""
    stages = [
        ("0. Raw GIH WR only", ["wr_global"]),
        ("1. + Seat WR, Trap Floor & Hybrid Soft-Lock", ["wr_global", "wr_in_seat", "wr_trap", "on_color_fit", "equity_match"]),
        ("2. + Flex, Gold, Land & Fixing", ["wr_global", "wr_in_seat", "wr_trap", "on_color_fit", "equity_match", "color_flex", "is_gold", "is_land", "is_fixing", "fixing_splash_need"]),
        ("3. + Pool Synergy, Curve, Removal & Completion", ["wr_global", "wr_in_seat", "wr_trap", "on_color_fit", "equity_match", "color_flex", "is_gold", "is_land", "is_fixing", "fixing_splash_need", "synergy_pool", "curve_need", "removal_need", "playables_pressure", "duplicate_pen"]),
        ("4. + Causal Pack-1 Table Openness", ["wr_global", "wr_in_seat", "wr_trap", "on_color_fit", "equity_match", "color_flex", "is_gold", "is_land", "is_fixing", "fixing_splash_need", "synergy_pool", "curve_need", "removal_need", "playables_pressure", "duplicate_pen", "table_openness"]),
        ("5. Full V2 Model (+ EV-Safe Wheel Scarcity)", FEATURE_NAMES),
    ]
    out: list[dict] = []
    for label, cols in stages:
        mask = np.array([f in cols for f in FEATURE_NAMES], dtype=bool)
        W = fit_conditional_logit_4phase(train_sets, feature_mask=mask)
        ev = evaluate_model(test_ds, W, feature_mask=mask)
        out.append({
            "stage": label,
            "n_features": len(cols),
            "overall_top1": ev["overall"]["top1"],
            "overall_top3": ev["overall"]["top3"],
            "overall_logloss": ev["overall"]["logloss"],
            "openers_top1": ev["openers_p1p1_4"]["top1"],
            "signals_top1": ev["signals_p1p5_8"]["top1"],
            "pivot_top1": ev["pivot_pods_p1p5_10"]["top1"],
            "pack2_3_top1": ev["pack2_3"]["top1"],
            "pass_weak_rare_pct": ev["ev_guardrails"]["pass_weak_rare_pct"],
            "rec_wr_p1": ev["ev_guardrails"]["rec_wr_p1"],
        })
    return out


def export_artifacts(
    W: np.ndarray,
    sets: list[str],
    fixtures: list[dict],
    cv_summary: dict,
) -> tuple[Path, Path]:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    weights_path = ARTIFACTS_DIR / "draft_model_weights.json"
    fixtures_path = ARTIFACTS_DIR / "parity_fixtures.json"

    weights_payload = {
        "version": 2,
        "format": "PremierDraft",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "trained_sets": sets,
        "seat_softmax_tau": SEAT_SOFTMAX_TAU,
        "pool_strength_sat": POOL_STRENGTH_SAT,
        "regularization": {"l2": DEFAULT_L2_REG, "smooth": DEFAULT_SMOOTH_REG},
        "feature_names": FEATURE_NAMES,
        "phases": [
            {
                "name": name,
                "pick_min": lo,
                "pick_max": hi,
                "weights": {
                    FEATURE_NAMES[j]: round(float(W[pi, j]), 5)
                    for j in range(N_FEATURES)
                },
            }
            for pi, (name, lo, hi) in enumerate(PHASES)
        ],
        "cv_summary": cv_summary,
    }
    weights_path.write_text(json.dumps(weights_payload, indent=2), encoding="utf-8")

    enriched_fixtures = []
    for fx in fixtures[:24]:
        ph = fx["phase"]
        F = np.array(fx["features"], dtype=np.float64)
        sc = F @ W[ph]
        ex = np.exp(sc - sc.max())
        probs = ex / ex.sum()
        enriched_fixtures.append({
            **fx,
            "scores": [round(float(x), 6) for x in sc],
            "probs": [round(float(x), 6) for x in probs],
            "top_recommendation": fx["options"][int(np.argmax(sc))],
        })
    fixtures_path.write_text(json.dumps(enriched_fixtures, indent=2), encoding="utf-8")
    return weights_path, fixtures_path
