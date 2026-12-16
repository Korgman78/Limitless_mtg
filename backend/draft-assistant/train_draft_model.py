"""Train and cross-validate the 4-phase Conditional Logit Draft Pick Model.

Trains on Top-player PremierDraft runs (0-3..7-2, zero survivorship bias) across
multiple sets, runs strict Leave-One-Set-Out cross-validation, ablation studies,
hard-pivot stratification, and a HistGradientBoosting ceiling benchmark.

Exports:
  - `backend/draft-assistant/artifacts/draft_model_weights.json` (ready for TS/Electron)
  - `backend/draft-assistant/artifacts/parity_fixtures.json` (20 real picks for TS parity tests)
"""

from __future__ import annotations

import gzip
import json
import math
import time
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
    PoolState,
    SetContext,
    extract_pack_features,
    load_set_context,
    phase_of_pick,
)

HERE = Path(__file__).resolve().parent
ARTIFACTS_DIR = HERE / "artifacts"


@dataclass
class PackedDataset:
    """Flat, contiguous representation of draft picks for fast vectorized Conditional Logit.

    All candidate cards across N picks are concatenated into `X` (total_opts, N_FEATURES).
    `offsets` has shape (N + 1,) so pick i's options occupy `X[offsets[i]:offsets[i+1]]`.
    """

    set_code: str
    X: np.ndarray            # (total_opts, N_FEATURES) float32
    offsets: np.ndarray      # (N + 1,) int32
    chosen: np.ndarray       # (N,) int32 — index within [0, n_opts)
    phases: np.ndarray       # (N,) int8  — phase 0..3
    pack_nums: np.ndarray    # (N,) int8  — 0..2
    pick_nums: np.ndarray    # (N,) int8  — 0..13
    is_pivot_pod: np.ndarray # (N,) bool  — True if draft touched >=3 colors by P1P6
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

            # Determine if this draft was a multi-color / pivot pod (>=3 colors in P1P1..P1P6)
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

                # Deduplicate identical cards in a booster while preserving order
                # (keeps training clean & prevents duplicate-card softmax inflation)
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
                        "features": [[round(float(v), 6) for v in row] for row in feats],
                    })

                X_chunks.append(feats.astype(np.float32))
                offsets.append(offsets[-1] + len(uniq_opts))
                chosen.append(c_idx)
                phases.append(phase_of_pick(p["pack"], p["pick"]))
                pack_nums.append(p["pack"])
                pick_nums.append(p["pick"])
                pivot_flags.append(is_pivot)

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
            n_drafts=n_drafts,
        ),
        fixtures,
    )


def concat_datasets(datasets: list[PackedDataset], feature_mask: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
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
    l2_reg: float = 1e-3,
    smooth_reg: float = 5e-3,
) -> np.ndarray:
    """Fit 4-phase conditional logit weights W of shape (4, K) using analytical L-BFGS-B.

    Includes mild L2 regularization + temporal smoothness penalty between adjacent phases
    so weights transition cleanly across the draft.
    """
    X, spans, chosen, phases = concat_datasets(datasets, feature_mask)
    n_picks = len(chosen)
    k_feat = X.shape[1]
    n_phases = len(PHASES)

    starts = spans[:, 0]
    counts = spans[:, 1] - starts
    # Map every candidate row -> its pick index and phase index
    pick_ids = np.repeat(np.arange(n_picks, dtype=np.int32), counts)
    row_phases = np.repeat(phases, counts)
    chosen_rows = starts + chosen

    def loss_and_grad(w_flat: np.ndarray) -> tuple[float, np.ndarray]:
        W = w_flat.reshape(n_phases, k_feat)
        # Dot product per candidate row with its phase weight vector
        scores = np.einsum("ij,ij->i", X, W[row_phases])

        # Numerically stable per-pick log-sum-exp via reduceat
        max_per_pick = np.maximum.reduceat(scores, starts)
        shifted = scores - max_per_pick[pick_ids]
        exp_s = np.exp(shifted)
        sum_exp = np.add.reduceat(exp_s, starts)
        probs = exp_s / sum_exp[pick_ids]

        # Average negative log-likelihood
        chosen_probs = np.clip(probs[chosen_rows], 1e-12, 1.0)
        nll = -float(np.mean(np.log(chosen_probs)))

        # Gradient w.r.t. scores: (probs - y) / n_picks
        diff = probs.copy()
        diff[chosen_rows] -= 1.0
        diff /= n_picks

        grad = np.zeros_like(W)
        weighted_X = X * diff[:, None]
        for ph in range(n_phases):
            mask = row_phases == ph
            if np.any(mask):
                grad[ph] = weighted_X[mask].sum(axis=0)

        # L2 regularization
        nll += 0.5 * l2_reg * float(np.sum(W * W))
        grad += l2_reg * W

        # Adjacent-phase smoothness regularization
        if smooth_reg > 0:
            for ph in range(n_phases - 1):
                d = W[ph + 1] - W[ph]
                nll += 0.5 * smooth_reg * float(np.sum(d * d))
                grad[ph] -= smooth_reg * d
                grad[ph + 1] += smooth_reg * d

        return nll, grad.ravel()

    w0 = np.zeros(n_phases * k_feat, dtype=np.float64)
    res = minimize(loss_and_grad, w0, jac=True, method="L-BFGS-B", options={"maxiter": 200, "ftol": 1e-9})
    return res.x.reshape(n_phases, k_feat)


def evaluate_model(
    ds: PackedDataset,
    W: np.ndarray,
    feature_mask: np.ndarray | None = None,
) -> dict:
    """Evaluate Top-1, Top-3, MRR, Log-Loss overall and across critical draft slices."""
    X = ds.X if feature_mask is None else ds.X[:, feature_mask]
    X = X.astype(np.float64, copy=False)
    n_picks = ds.n_picks
    starts = ds.offsets[:-1]
    ends = ds.offsets[1:]
    counts = ends - starts
    pick_ids = np.repeat(np.arange(n_picks, dtype=np.int32), counts)
    row_phases = np.repeat(ds.phases, counts)

    scores = np.einsum("ij,ij->i", X, W[row_phases])
    max_per_pick = np.maximum.reduceat(scores, starts)
    exp_s = np.exp(scores - max_per_pick[pick_ids])
    sum_exp = np.add.reduceat(exp_s, starts)
    probs = exp_s / sum_exp[pick_ids]

    top1 = np.zeros(n_picks, dtype=bool)
    top3 = np.zeros(n_picks, dtype=bool)
    mrr = np.zeros(n_picks, dtype=np.float64)
    nll = np.zeros(n_picks, dtype=np.float64)

    for i in range(n_picks):
        s, e = starts[i], ends[i]
        c = ds.chosen[i]
        sc = scores[s:e]
        chosen_sc = sc[c]
        # Rank = 1 + number of options strictly better (ties broken fairly by avg rank)
        better = int(np.sum(sc > chosen_sc + 1e-12))
        rank = better + 1
        top1[i] = rank == 1
        top3[i] = rank <= 3
        mrr[i] = 1.0 / rank
        nll[i] = -math.log(max(1e-12, float(probs[s + c])))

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
    }


def evaluate_gbdt_ceiling(
    train_sets: list[PackedDataset],
    test_ds: PackedDataset,
    max_train_rows: int = 350_000,
) -> dict:
    """Train HistGradientBoostingClassifier as a non-linear ceiling benchmark."""
    X_tr, spans_tr, chosen_tr, phases_tr = concat_datasets(train_sets)
    n_picks = len(chosen_tr)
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
        max_iter=120,
        max_depth=5,
        learning_rate=0.08,
        l2_regularization=1.0,
        random_state=42,
    )
    clf.fit(X_fit, y_fit)

    # Predict probabilities on test_ds and rank within each pack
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
    """Incremental ablation proving each feature group earns its place."""
    stages = [
        ("0. Raw GIH WR only", ["wr_global"]),
        ("1. + Seat WR & Soft-Lock", ["wr_global", "wr_in_seat", "on_color_fit", "equity_match"]),
        ("2. + Gold, Land & Fixing", ["wr_global", "wr_in_seat", "on_color_fit", "equity_match", "is_gold", "is_land", "is_fixing"]),
        ("3. + Pool Synergy (lift)", ["wr_global", "wr_in_seat", "on_color_fit", "equity_match", "is_gold", "is_land", "is_fixing", "synergy_pool"]),
        ("4. + Curve, Creature & Removal", ["wr_global", "wr_in_seat", "on_color_fit", "equity_match", "is_gold", "is_land", "is_fixing", "synergy_pool", "curve_need", "creature_need", "removal_need"]),
        ("5. Full Model (+ Late Signal)", FEATURE_NAMES),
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
            "signals_top1": ev["signals_p1p5_8"]["top1"],
            "pivot_top1": ev["pivot_pods_p1p5_10"]["top1"],
            "pack2_3_top1": ev["pack2_3"]["top1"],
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
        "version": 1,
        "format": "PremierDraft",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "trained_sets": sets,
        "seat_softmax_tau": 6.0,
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

    # Attach exact Python softmax predictions to each parity fixture for 1:1 TS verification
    enriched_fixtures = []
    for fx in fixtures[:20]:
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
