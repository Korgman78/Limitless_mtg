"""Empirical style evaluation (Hard Way vs Balanced vs Easy Way) & Outcome Adherence Validation.

Answers three core questions on ALL finished PremierDraft runs (0-3..7-2, zero survivorship bias):
  1. Controlling for player skill (`user_game_win_rate_bucket`) and opened pack strength,
     does higher adherence (`mean log-prob`) to the out-of-fold V2 model actually translate
     into HIGHER real Match Win Rate?
  2. Controlling for player skill and opened pack strength, does Hard Way (stay open longer),
     Balanced (data-learned commitment), or Easy Way (commit faster) produce higher Match WR?
  3. What are the unbiased per-set draft signatures & Top (>=60%) vs Average (<55%) gaps?
"""

from __future__ import annotations

import gzip
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np

from feature_extractor import (
    FEATURE_NAMES,
    PoolState,
    SetContext,
    extract_pack_features,
    phase_of_pick,
)

# Features representing color commitment vs flexibility (scaled by style multiplier)
COMMIT_FEAT_INDICES = [
    FEATURE_NAMES.index("on_color_fit"),
    FEATURE_NAMES.index("equity_match"),
]
FLEX_FEAT_INDICES = [
    FEATURE_NAMES.index("is_fixing"),
    FEATURE_NAMES.index("table_openness"),
    FEATURE_NAMES.index("color_flex"),
]


def _style_weights(W_base: np.ndarray, commit_mult: float, flex_mult: float) -> np.ndarray:
    W = W_base.copy()
    for ph in (0, 1, 2):
        for j in COMMIT_FEAT_INDICES:
            W[ph, j] *= commit_mult
        for j in FLEX_FEAT_INDICES:
            W[ph, j] *= flex_mult
    return W


def _ols_with_se(X: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Simple OLS returning (beta, standard_errors)."""
    n, k = X.shape
    xtx_inv = np.linalg.pinv(X.T @ X)
    beta = xtx_inv @ (X.T @ y)
    resid = y - X @ beta
    s2 = float((resid @ resid) / max(1, n - k))
    se = np.sqrt(np.maximum(0.0, np.diag(s2 * xtx_inv)))
    return beta, se


def evaluate_set_outcomes_and_signatures(
    set_code: str,
    outcome_jsonl_path: Path,
    ctx: SetContext,
    W_learned: np.ndarray,
    max_drafts: int = 2500,
) -> dict:
    """Analyze outcome runs (0-3..7-2) for V2 adherence WR lift, style WR impact, and Set Signature."""
    W_hard = _style_weights(W_learned, commit_mult=0.65, flex_mult=1.35)
    W_bal = W_learned
    W_easy = _style_weights(W_learned, commit_mult=1.45, flex_mult=0.70)

    draft_records: list[dict] = []

    with gzip.open(outcome_jsonl_path, "rt", encoding="utf-8") as f:
        for line in f:
            if len(draft_records) >= max_drafts:
                break
            d = json.loads(line)
            picks = d["picks"]
            wins = int(d["wins"])
            losses = int(d["losses"])
            games = wins + losses
            user_wr = d.get("user_wr")
            if games < 3 or user_wr is None or user_wr <= 0 or len(picks) < 30:
                continue

            pool = PoolState(ctx)
            # Full-draft out-of-fold model adherence (mean log-prob across all non-trivial picks)
            ll_full = 0.0
            n_full_picks = 0

            # Track log-likelihood of player's P1P5..P1P10 picks under Hard / Balanced / Easy
            ll_hard = 0.0
            ll_bal = 0.0
            ll_easy = 0.0
            n_decision_picks = 0

            opener_wrs: list[float] = []

            p1p1 = next((p for p in picks if p["pack"] == 0 and p["pick"] == 0), None)
            has_p1p1 = p1p1 is not None
            p1p1_card = ctx.get_card(p1p1["taken"]) if p1p1 else None
            p1p1_md = bool(p1p1 and p1p1.get("md"))
            p1p1_is_rm = bool(p1p1_card and p1p1_card.rarity in ("rare", "mythic"))

            cols_p4: set[str] = set()
            cols_p6: set[str] = set()
            first4_col_counts: Counter = Counter()
            maindeck_col_counts: Counter = Counter()
            fixers_taken = 0
            twodrops_taken = 0
            removals_taken = 0
            late_signal_opps = 0
            late_signal_taken = 0

            for p in picks:
                pk, pn = p["pack"], p["pick"]
                taken = p["taken"]
                opts = p["options"]
                c_taken = ctx.get_card(taken)

                if pn == 0 and opts:
                    wrs = sorted((ctx.get_card(o).wr_global for o in set(opts)), reverse=True)
                    if wrs:
                        opener_wrs.append(sum(wrs[:2]) / len(wrs[:2]))

                if pk == 0 and pn < 4 and not c_taken.is_land:
                    cols_p4.update(c_taken.colors)
                    for col in c_taken.colors:
                        first4_col_counts[col] += 1
                if pk == 0 and pn < 6 and not c_taken.is_land:
                    cols_p6.update(c_taken.colors)

                if p.get("md"):
                    if not c_taken.is_land:
                        for col in c_taken.colors:
                            maindeck_col_counts[col] += 1
                        if 0 < c_taken.cmc <= 2:
                            twodrops_taken += 1
                        if c_taken.is_removal:
                            removals_taken += 1
                    if c_taken.is_fixer:
                        fixers_taken += 1

                if pk == 0 and 4 <= pn <= 7:
                    pick_1b = pn + 1
                    sig_cards = [
                        o for o in set(opts)
                        if (ci := ctx.get_card(o)).alsa is not None
                        and (pick_1b - ci.alsa) >= 1.5
                        and ci.wr_global >= ctx.format_mean + 1.5
                    ]
                    if sig_cards:
                        late_signal_opps += 1
                        if taken in sig_cards:
                            late_signal_taken += 1

                if len(opts) >= 2:
                    uniq: list[str] = []
                    seen: set[str] = set()
                    for o in opts:
                        if o not in seen:
                            seen.add(o)
                            uniq.append(o)
                    if len(uniq) >= 2 and taken in seen:
                        c_idx = uniq.index(taken)
                        F = extract_pack_features(ctx, pool, uniq, pk, pn)
                        ph = phase_of_pick(pk, pn)

                        sc_bal = F @ W_bal[ph]
                        sc_bal = sc_bal - sc_bal.max()
                        lp_bal = float(sc_bal[c_idx] - math.log(float(np.sum(np.exp(sc_bal)))))
                        ll_full += lp_bal
                        n_full_picks += 1

                        if pk == 0 and 4 <= pn <= 9:
                            ll_bal += lp_bal
                            for W_s, acc_name in ((W_hard, "h"), (W_easy, "e")):
                                sc = F @ W_s[ph]
                                sc = sc - sc.max()
                                lp = float(sc[c_idx] - math.log(float(np.sum(np.exp(sc)))))
                                if acc_name == "h":
                                    ll_hard += lp
                                else:
                                    ll_easy += lp
                            n_decision_picks += 1

                        pool.observe_pack(uniq, pk, pn)

                pool.add(taken)

            if n_decision_picks < 3 or n_full_picks < 20:
                continue

            top_final_cols = [c for c, _ in maindeck_col_counts.most_common(2)]
            top_final_set = set(top_final_cols)
            third_col_spells = sum(cnt for c, cnt in maindeck_col_counts.items() if c not in top_final_set)
            is_splash = third_col_spells >= 2

            top_early = first4_col_counts.most_common(1)
            pivoted = bool(
                top_early
                and top_early[0][1] >= 2
                and top_final_set
                and top_early[0][0] not in top_final_set
            )

            n_cols_p6 = len(cols_p6)
            if n_cols_p6 <= 2:
                behav_style = "easy"
            elif n_cols_p6 == 3:
                behav_style = "balanced"
            else:
                behav_style = "hard"

            lls = {"hard": ll_hard, "balanced": ll_bal, "easy": ll_easy}
            model_style = max(lls, key=lls.get)

            draft_records.append({
                "wr": wins / games,
                "wins": wins,
                "games": games,
                "trophy": 1.0 if wins >= 7 else 0.0,
                "user_wr": float(user_wr),
                "opener_wr": sum(opener_wrs) / len(opener_wrs) if opener_wrs else ctx.format_mean,
                "model_ll_mean": ll_full / n_full_picks,
                "has_p1p1": has_p1p1,
                "p1p1_md": p1p1_md,
                "p1p1_is_rm": p1p1_is_rm,
                "cols_p4": len(cols_p4),
                "cols_p6": n_cols_p6,
                "pivoted": pivoted,
                "is_splash": is_splash,
                "fixers": fixers_taken,
                "twodrops": twodrops_taken,
                "removals": removals_taken,
                "late_sig_opps": late_signal_opps,
                "late_sig_taken": late_signal_taken,
                "behav_style": behav_style,
                "model_style": model_style,
            })

    if not draft_records:
        return {"set_code": set_code, "n_drafts": 0}

    y = np.array([r["wr"] * 100.0 for r in draft_records])
    uwr = np.array([r["user_wr"] * 100.0 for r in draft_records])
    owr = np.array([r["opener_wr"] for r in draft_records])
    adh = np.array([r["model_ll_mean"] for r in draft_records])
    uwr_c = uwr - np.mean(uwr)
    owr_c = owr - np.mean(owr)
    adh_z = (adh - np.mean(adh)) / max(1e-6, float(np.std(adh)))

    # ── 1. Ground-Truth Model Adherence -> Match WR Regression ───────────────
    # Controls for player skill & opened pack strength: how many Match WR pts per +1 SD adherence?
    X_adh = np.column_stack([np.ones(len(draft_records)), adh_z, uwr_c, owr_c])
    beta_a, se_a = _ols_with_se(X_adh, y)
    q25, q75 = np.percentile(adh, [25, 75])
    hi_adh = [r for r in draft_records if r["model_ll_mean"] >= q75]
    lo_adh = [r for r in draft_records if r["model_ll_mean"] <= q25]
    adherence_effect = {
        "wr_pts_per_sd": round(float(beta_a[1]), 2),
        "se": round(float(se_a[1]), 2),
        "t_stat": round(float(beta_a[1] / max(1e-6, se_a[1])), 2),
        "top_q_raw_wr": round(sum(r["wins"] for r in hi_adh) / max(1, sum(r["games"] for r in hi_adh)) * 100, 2),
        "bot_q_raw_wr": round(sum(r["wins"] for r in lo_adh) / max(1, sum(r["games"] for r in lo_adh)) * 100, 2),
        "top_q_trophy": round(sum(r["trophy"] for r in hi_adh) / max(1, len(hi_adh)) * 100, 1),
        "bot_q_trophy": round(sum(r["trophy"] for r in lo_adh) / max(1, len(lo_adh)) * 100, 1),
    }

    # ── 2. Skill- & Pack-Controlled Style Comparison (Balanced = reference 0.0)
    def regress_styles(style_key: str) -> dict:
        is_hard = np.array([1.0 if r[style_key] == "hard" else 0.0 for r in draft_records])
        is_easy = np.array([1.0 if r[style_key] == "easy" else 0.0 for r in draft_records])
        X_reg = np.column_stack([np.ones(len(draft_records)), is_hard, is_easy, uwr_c, owr_c])
        beta, se = _ols_with_se(X_reg, y)

        out = {}
        for name in ("hard", "balanced", "easy"):
            sub = [r for r in draft_records if r[style_key] == name]
            raw_wr = sum(r["wins"] for r in sub) / max(1, sum(r["games"] for r in sub)) * 100.0
            trophy_rate = sum(r["trophy"] for r in sub) / max(1, len(sub)) * 100.0
            if name == "balanced":
                adj_delta, adj_se = 0.0, 0.0
            elif name == "hard":
                adj_delta, adj_se = float(beta[1]), float(se[1])
            else:
                adj_delta, adj_se = float(beta[2]), float(se[2])
            out[name] = {
                "n": len(sub),
                "share_pct": round(len(sub) / len(draft_records) * 100.0, 1),
                "raw_wr": round(raw_wr, 2),
                "trophy_rate": round(trophy_rate, 1),
                "adj_wr_vs_balanced": round(adj_delta, 2),
                "se": round(adj_se, 2),
            }
        return out

    # ── 3. Top (>=60%) vs Average (<55%) Draft Behavior & Format Signature ────
    def summarize_group(rows: list[dict]) -> dict:
        if not rows:
            return {"n": 0}
        n = len(rows)
        p1p1_rows = [r for r in rows if r["has_p1p1"]]
        rm = [r for r in p1p1_rows if r["p1p1_is_rm"]]
        cu = [r for r in p1p1_rows if not r["p1p1_is_rm"]]
        sig_opps = sum(r["late_sig_opps"] for r in rows)
        sig_taken = sum(r["late_sig_taken"] for r in rows)
        return {
            "n": n,
            "match_wr": round(sum(r["wins"] for r in rows) / max(1, sum(r["games"] for r in rows)) * 100, 1),
            "p1p1_play_rate": round(sum(r["p1p1_md"] for r in p1p1_rows) / len(p1p1_rows) * 100, 1) if p1p1_rows else None,
            "p1p1_rm_rate": round(sum(r["p1p1_md"] for r in rm) / len(rm) * 100, 1) if rm else None,
            "p1p1_cu_rate": round(sum(r["p1p1_md"] for r in cu) / len(cu) * 100, 1) if cu else None,
            "avg_cols_p4": round(sum(r["cols_p4"] for r in rows) / n, 2),
            "avg_cols_p6": round(sum(r["cols_p6"] for r in rows) / n, 2),
            "pivot_rate": round(sum(r["pivoted"] for r in rows) / n * 100, 1),
            "splash_rate": round(sum(r["is_splash"] for r in rows) / n * 100, 1),
            "avg_fixers": round(sum(r["fixers"] for r in rows) / n, 2),
            "avg_twodrops": round(sum(r["twodrops"] for r in rows) / n, 2),
            "avg_removals": round(sum(r["removals"] for r in rows) / n, 2),
            "late_signal_take_rate": round(sig_taken / max(1, sig_opps) * 100, 1),
            "hard_share": round(sum(1 for r in rows if r["model_style"] == "hard") / n * 100, 1),
            "balanced_share": round(sum(1 for r in rows if r["model_style"] == "balanced") / n * 100, 1),
            "easy_share": round(sum(1 for r in rows if r["model_style"] == "easy") / n * 100, 1),
        }

    top_rows = [r for r in draft_records if r["user_wr"] >= 0.60]
    avg_rows = [r for r in draft_records if r["user_wr"] < 0.55]

    return {
        "set_code": set_code,
        "n_drafts": len(draft_records),
        "adherence_effect": adherence_effect,
        "model_style_outcomes": regress_styles("model_style"),
        "behavioral_style_outcomes": regress_styles("behav_style"),
        "top_signature": summarize_group(top_rows),
        "avg_signature": summarize_group(avg_rows),
        "all_signature": summarize_group(draft_records),
    }
