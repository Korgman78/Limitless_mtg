"""End-to-end Draft Assistant Training, Calibration & Generic Report Pipeline.

One reproducible command to:
  1. Download & sample 17Lands PremierDraft Public Datasets (Top >=60% WR all-runs + Outcome runs)
  2. Load per-set Supabase metadata & extract the 12 interpretable Soft-Lock features
  3. Train the 4-phase Conditional Logit model with strict Leave-One-Set-Out cross-validation
  4. Run feature ablation + HistGradientBoosting non-linear ceiling benchmark
  5. Evaluate Hard Way vs Balanced vs Easy Way empirically on real 0-3..7-2 outcomes
  6. Export versioned JSON weights + 20 parity fixtures for the Electron/TS assistant
  7. Generate a clean, intelligible, generic Markdown report in
     `backend/reports/benchmarks/draft_assistant/latest_report.md` (and dated copy).

Usage:
    python backend/draft-assistant/run_training_pipeline.py --sets FRA HOB MSH TRK
"""

from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from download_public_drafts import ensure_set_samples
from evaluate_styles import evaluate_set_outcomes_and_signatures
from feature_extractor import (
    FEATURE_NAMES,
    PHASE_NAMES,
    load_set_context,
)
from train_draft_model import (
    PackedDataset,
    build_packed_dataset,
    evaluate_gbdt_ceiling,
    evaluate_model,
    export_artifacts,
    fit_conditional_logit_4phase,
    run_ablation,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
REPORT_DIR = REPO_ROOT / "backend" / "reports" / "benchmarks" / "draft_assistant"


def _fmt_signed(v: float, unit: str = "") -> str:
    return f"{'+' if v > 0 else ''}{v:.2f}{unit}"


def _wr_equiv(weight: float, wr_weight: float) -> str:
    """Convert a feature weight into equivalent GIH WR percentage points (since wr_global is /5.0)."""
    if abs(wr_weight) < 1e-4:
        return "—"
    pts = (weight / wr_weight) * 5.0
    return f"{'+' if pts > 0 else ''}{pts:.1f} pts WR"


def _aggregate_style_outcomes(per_set_evals: list[dict], key: str) -> dict:
    """Inverse-variance / sample-weighted aggregation of style outcomes across sets."""
    agg = {}
    for style in ("hard", "balanced", "easy"):
        ns = [e[key][style]["n"] for e in per_set_evals if e.get("n_drafts", 0) > 0]
        total_n = sum(ns)
        if total_n == 0:
            agg[style] = {"n": 0, "share_pct": 0.0, "raw_wr": 0.0, "trophy_rate": 0.0, "adj_wr_vs_balanced": 0.0, "se": 0.0}
            continue
        raw_wr = sum(e[key][style]["raw_wr"] * e[key][style]["n"] for e in per_set_evals if e.get("n_drafts", 0) > 0) / total_n
        tr = sum(e[key][style]["trophy_rate"] * e[key][style]["n"] for e in per_set_evals if e.get("n_drafts", 0) > 0) / total_n
        adj = sum(e[key][style]["adj_wr_vs_balanced"] * e[key][style]["n"] for e in per_set_evals if e.get("n_drafts", 0) > 0) / total_n
        # Pooled SE assuming independent sets
        se_num = sum((e[key][style]["se"] * e[key][style]["n"]) ** 2 for e in per_set_evals if e.get("n_drafts", 0) > 0)
        se = (se_num ** 0.5) / total_n
        total_all = sum(e["n_drafts"] for e in per_set_evals if e.get("n_drafts", 0) > 0)
        agg[style] = {
            "n": total_n,
            "share_pct": round(total_n / max(1, total_all) * 100.0, 1),
            "raw_wr": round(raw_wr, 2),
            "trophy_rate": round(tr, 1),
            "adj_wr_vs_balanced": round(adj, 2),
            "se": round(se, 2),
        }
    return agg


def generate_markdown_report(
    sets: list[str],
    sample_info: dict[str, dict],
    datasets: dict[str, PackedDataset],
    W_full: np.ndarray,
    loso_results: dict[str, dict],
    ablation_rows: list[dict],
    ablation_holdout: str,
    gbdt_ceiling: dict,
    style_evals: list[dict],
    elapsed_s: float,
) -> str:
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    total_top_drafts = sum(ds.n_drafts for ds in datasets.values())
    total_top_picks = sum(ds.n_picks for ds in datasets.values())
    total_outcome_drafts = sum(e.get("n_drafts", 0) for e in style_evals)

    avg_top1 = float(np.mean([r["overall"]["top1"] for r in loso_results.values()]))
    avg_top3 = float(np.mean([r["overall"]["top3"] for r in loso_results.values()]))
    avg_sig = float(np.mean([r["signals_p1p5_8"]["top1"] for r in loso_results.values()]))
    avg_piv = float(np.mean([r["pivot_pods_p1p5_10"]["top1"] for r in loso_results.values()]))
    avg_p23 = float(np.mean([r["pack2_3"]["top1"] for r in loso_results.values()]))

    agg_model_styles = _aggregate_style_outcomes(style_evals, "model_style_outcomes")
    agg_behav_styles = _aggregate_style_outcomes(style_evals, "behavioral_style_outcomes")

    # Compute key human-readable takeaways directly from W_full
    i_wrg = FEATURE_NAMES.index("wr_global")
    i_wrs = FEATURE_NAMES.index("wr_in_seat")
    i_on = FEATURE_NAMES.index("on_color_fit")
    i_eq = FEATURE_NAMES.index("equity_match")
    i_gld = FEATURE_NAMES.index("is_gold")
    i_lnd = FEATURE_NAMES.index("is_land")
    i_fix = FEATURE_NAMES.index("is_fixing")
    i_syn = FEATURE_NAMES.index("synergy_pool")
    i_crv = FEATURE_NAMES.index("curve_need")
    i_rem = FEATURE_NAMES.index("removal_need")
    i_sig = FEATURE_NAMES.index("late_signal")

    def wr_denom(ph: int) -> float:
        return max(0.25, float(W_full[ph, i_wrg] + W_full[ph, i_wrs]))

    # Determine empirical verdict on Hard vs Balanced vs Easy
    hard_adj = agg_model_styles["hard"]["adj_wr_vs_balanced"]
    hard_se = agg_model_styles["hard"]["se"]
    easy_adj = agg_model_styles["easy"]["adj_wr_vs_balanced"]
    easy_se = agg_model_styles["easy"]["se"]

    if hard_adj > 1.96 * hard_se and hard_adj > easy_adj:
        style_verdict = (
            f"**Rester ouvert (*Hard Way*) surperforme statistiquement** (`{_fmt_signed(hard_adj, ' pts')}` vs Balanced, "
            f"SE ±{hard_se:.2f}) à niveau de joueur et force de boosters égaux."
        )
    elif easy_adj > 1.96 * easy_se and easy_adj > hard_adj:
        style_verdict = (
            f"**Verrouiller tôt (*Easy Way*) surperforme statistiquement** (`{_fmt_signed(easy_adj, ' pts')}` vs Balanced, "
            f"SE ±{easy_se:.2f}) à niveau de joueur et force de boosters égaux."
        )
    else:
        style_verdict = (
            f"**La courbe adaptative apprise (*Balanced / Soft-Lock*) fait au moins aussi bien ou mieux** que les deux extrêmes "
            f"(*Hard Way* `{_fmt_signed(hard_adj, ' pts')}` ±{hard_se:.2f}, *Easy Way* `{_fmt_signed(easy_adj, ' pts')}` ±{easy_se:.2f} "
            f"à niveau de joueur et qualité de boosters contrôlés) : pas besoin de 3 moteurs rigides, un seul cœur adaptatif suffit."
        )

    lines: list[str] = []
    lines.append(f"# Draft Assistant — Rapport d'Entraînement & Tendances Premier Draft (BO1)")
    lines.append("")
    lines.append(
        f"> Généré automatiquement le **{now_str}** en **{elapsed_s:.1f}s** · "
        f"Sets : **{', '.join(sets)}** · "
        f"Imitation Top (≥60% WR, tous bilans) : **{total_top_drafts:,} drafts / {total_top_picks:,} picks** · "
        f"Évaluation Outcome (0-3..7-2) : **{total_outcome_drafts:,} drafts**"
    )
    lines.append("")
    lines.append("---")
    lines.append("")
    lines.append("## 1. Synthèse exécutive (Les 4 grands enseignements)")
    lines.append("")
    lines.append(
        f"1. **Généralisation Cross-Set validée (Leave-One-Set-Out)** : sur des extensions **jamais vues à l'entraînement**, "
        f"le modèle paramétrique 4 phases atteint **{avg_top1:.1f} % en Top-1** et **{avg_top3:.1f} % en Top-3** "
        f"(vs **{ablation_rows[0]['overall_top1']:.1f} %** pour le WR global seul sur `{ablation_holdout}`, "
        f"soit **+{ablation_rows[-1]['overall_top1'] - ablation_rows[0]['overall_top1']:.1f} pts** de précision gagnés). "
        f"Le plafond non-linéaire (GBDT) sur `{ablation_holdout}` est à **{gbdt_ceiling['top1']:.1f} %** "
        f"(écart : `{gbdt_ceiling['top1'] - loso_results[ablation_holdout]['overall']['top1']:+.1f} pts`)."
    )
    lines.append(
        f"2. **Quand les Top joueurs verrouillent leurs couleurs (en équivalent GIH WR)** : "
        f"en **P1P1–P1P4**, rester dans ses couleurs pèse **{_wr_equiv(W_full[0, i_on] + 0.35 * W_full[0, i_eq], wr_denom(0))}** "
        f"(le WR brut et la flexibilité dominent) ; dès **P1P5–P1P10**, un siège solide pèse **{_wr_equiv(W_full[1, i_on] + 0.65 * W_full[1, i_eq], wr_denom(1))}** ; "
        f"en **P2–P3**, rester on-color vaut **{_wr_equiv(W_full[3, i_on] + 0.90 * W_full[3, i_eq], wr_denom(3))}**."
    )
    lines.append(
        f"3. **Ce qui pèse vraiment en plus du WR et des couleurs** : "
        f"en **P1P5–P1P10**, un **signal tardif** (+2 picks après ALSA) vaut **{_wr_equiv(W_full[1, i_sig] * (2.0 / 3.0), wr_denom(1))}** ; "
        f"la **synergie de pool** (`lift_score = 1.5`) vaut **{_wr_equiv(W_full[2, i_syn] * 0.5, wr_denom(2))}** en P1P11–P2P6 ; "
        f"un **terrain/fixer on-color** vaut **{_wr_equiv(W_full[2, i_lnd] + W_full[2, i_fix], wr_denom(2))}** en P1P11–P2P6 ; "
        f"le **besoin de courbe / removal** monte nettement en Pack 2–3 (**{_wr_equiv(W_full[3, i_crv], wr_denom(3))}** courbe, **{_wr_equiv(W_full[3, i_rem], wr_denom(3))}** 1er removal)."
    )
    lines.append(f"4. **Verdict empirique Hard Way vs Balanced vs Easy Way** : {style_verdict}")
    lines.append("")
    lines.append("---")
    lines.append("")

    # ── Section 2: Learned Weights ────────────────────────────────────────────
    lines.append("## 2. Courbe d'engagement & Poids appris par phase")
    lines.append("")
    lines.append(
        "Chaque poids ci-dessous est appris par *Conditional Logit* (softmax par booster) sur l'ensemble des sets "
        "(Top joueurs ≥60% WR, tous bilans 0-3 à 7-2). Pour lire intuitivement l'échelle : `wr_global` et `wr_in_seat` "
        "sont exprimés par tranche de **5 pts de GIH WR**."
    )
    lines.append("")
    header = "| Feature | " + " | ".join(PHASE_NAMES) + " | Lecture métier |"
    sep = "|---|" + "|".join(["---:"] * len(PHASE_NAMES)) + "|---|"
    lines.append(header)
    lines.append(sep)

    explanations = {
        "wr_global": "Qualité brute de la carte (+1 = +5 pts GIH WR)",
        "wr_in_seat": "Qualité spécifique dans nos paires plausibles",
        "on_color_fit": "Compatibilité couleur avec le Soft-Lock actuel",
        "equity_match": "Force du verrouillage proportionnelle à la qualité du pool",
        "is_gold": "Sort multicolore (2+ couleurs) — coût d'engagement vs mono",
        "is_land": "Terrain (sépare les terrains des sorts colorés)",
        "is_fixing": "Bonus fixing (dual / chercheur de terrain compatible siège)",
        "synergy_pool": "Lift moyen avec les cartes compatibles déjà draftées",
        "curve_need": "Déficit de courbe vs squelette cible (surtout P2–P3)",
        "creature_need": "Équilibre créatures / sorts en milieu-fin de draft",
        "removal_need": "Prime removal à rendement décroissant",
        "late_signal": "Carte forte vue nettement après son ALSA (P1–P2)",
    }

    for j, fname in enumerate(FEATURE_NAMES):
        vals = " | ".join(f"`{W_full[ph, j]:+.2f}`" for ph in range(len(PHASE_NAMES)))
        lines.append(f"| **{fname}** | {vals} | {explanations.get(fname, '')} |")
    lines.append("")

    # ── Section 3: Cross-Set Validation (LOSO) ────────────────────────────────
    lines.append("## 3. Validation croisée stricte *Leave-One-Set-Out* (Zéro fuite)")
    lines.append("")
    lines.append(
        "Pour chaque ligne, le modèle est entraîné uniquement sur les **autres sets** et évalué à l'aveugle sur le set affiché. "
        "Cela mesure sa vraie performance **dès la sortie d'une nouvelle extension**."
    )
    lines.append("")
    lines.append("| Set testé à l'aveugle | Drafts | Picks | Global Top-1 | Global Top-3 | Openers (P1P1–4) | Signaux (P1P5–8) | Pods Pivot (≥3c P1P6) | Pack 2–3 Top-1 | Log-Loss |")
    lines.append("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for s in sets:
        r = loso_results[s]
        ds = datasets[s]
        lines.append(
            f"| **{s}** | {ds.n_drafts:,} | {ds.n_picks:,} | "
            f"**{r['overall']['top1']:.1f}%** | {r['overall']['top3']:.1f}% | "
            f"{r['openers_p1p1_4']['top1']:.1f}% | {r['signals_p1p5_8']['top1']:.1f}% | "
            f"{r['pivot_pods_p1p5_10']['top1']:.1f}% | {r['pack2_3']['top1']:.1f}% | {r['overall']['logloss']:.3f} |"
        )
    lines.append(
        f"| **Moyenne Cross-Set** | **{total_top_drafts:,}** | **{total_top_picks:,}** | "
        f"**{avg_top1:.1f}%** | **{avg_top3:.1f}%** | — | **{avg_sig:.1f}%** | **{avg_piv:.1f}%** | **{avg_p23:.1f}%** | — |"
    )
    lines.append("")

    # ── Section 4: Ablation & Ceiling ─────────────────────────────────────────
    lines.append(f"## 4. Étude d'ablation & Plafond non-linéaire (test à l'aveugle sur `{ablation_holdout}`)")
    lines.append("")
    lines.append("Vérification que chaque brique de features apporte un gain réel (règle anti-usine à gaz) :")
    lines.append("")
    lines.append("| Étape du modèle | Features | Top-1 Global | Top-3 Global | Signaux P1P5–8 | Pods Pivot | Pack 2–3 | Log-Loss |")
    lines.append("|---|---:|---:|---:|---:|---:|---:|---:|")
    for row in ablation_rows:
        lines.append(
            f"| {row['stage']} | {row['n_features']} | **{row['overall_top1']:.1f}%** | {row['overall_top3']:.1f}% | "
            f"{row['signals_top1']:.1f}% | {row['pivot_top1']:.1f}% | {row['pack2_3_top1']:.1f}% | {row['overall_logloss']:.3f} |"
        )
    lines.append(
        f"| *Plafond HistGradientBoosting (non-linéaire)* | 13 | **{gbdt_ceiling['top1']:.1f}%** | {gbdt_ceiling['top3']:.1f}% | — | — | — | — |"
    )
    lines.append("")

    # ── Section 5: Hard Way vs Balanced vs Easy Way ───────────────────────────
    lines.append("## 5. Arbitrage empirique : *Hard Way* vs *Balanced* vs *Easy Way*")
    lines.append("")
    lines.append(
        "Sur les bilans réels (`0-3` → `7-2`, tous niveaux de joueurs), on compare le **Win Rate ajusté** "
        "(régression contrôlant le niveau global du joueur `user_game_win_rate_bucket` ET la force moyenne des 3 boosters ouverts) "
        "selon deux lectures complémentaires : l'alignement au modèle décalé (`0.65×` / `1.0×` / `1.45×`) et le nombre de couleurs explorées à P1P6."
    )
    lines.append("")
    lines.append("### A. Alignement sur la courbe d'engagement (P1P5–P1P10, tous sets agrégés)")
    lines.append("")
    lines.append("| Style de draft | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs Balanced** |")
    lines.append("|---|---:|---:|---:|---:|")
    for label, key in [("Hard Way (Stay Open 0.65×)", "hard"), ("Balanced (Courbe apprise 1.0×)", "balanced"), ("Easy Way (Commit Fast 1.45×)", "easy")]:
        st = agg_model_styles[key]
        delta_s = "Réf. (0.00 pts)" if key == "balanced" else f"**{_fmt_signed(st['adj_wr_vs_balanced'], ' pts')}** (±{st['se']:.2f})"
        lines.append(f"| {label} | {st['share_pct']:.1f}% ({st['n']:,}) | {st['raw_wr']:.2f}% | {st['trophy_rate']:.1f}% | {delta_s} |")
    lines.append("")

    lines.append("### B. Comportement observé à P1P6 (Nombre de couleurs touchées)")
    lines.append("")
    lines.append("| Couleurs touchées à P1P6 | Part des drafts | WR brut | Taux Trophée (7-X) | **Écart WR ajusté vs 3 couleurs** |")
    lines.append("|---|---:|---:|---:|---:|")
    for label, key in [("4–5 couleurs (Très ouvert / Hard)", "hard"), ("3 couleurs (1 ancre + 2 candidates)", "balanced"), ("1–2 couleurs (Verrouillage rapide)", "easy")]:
        st = agg_behav_styles[key]
        delta_s = "Réf. (0.00 pts)" if key == "balanced" else f"**{_fmt_signed(st['adj_wr_vs_balanced'], ' pts')}** (±{st['se']:.2f})"
        lines.append(f"| {label} | {st['share_pct']:.1f}% ({st['n']:,}) | {st['raw_wr']:.2f}% | {st['trophy_rate']:.1f}% | {delta_s} |")
    lines.append("")

    # ── Section 6: Draft Format Blueprint Signatures & Top vs Average ─────────
    lines.append("## 6. Signatures par set (*Futur Draft Format Blueprint*) & Top vs Joueurs Moyens")
    lines.append("")
    lines.append(
        "Mesuré sur **tous les runs (`0-3` → `7-2`)** des Top joueurs (≥60% WR) — sans biais du survivant des trophées seuls :"
    )
    lines.append("")
    lines.append("| Set | Jouent P1P1 | P1P1 R/M vs C/U | Couleurs P1P4 | Couleurs P1P6 | Taux Pivot | Taux Splash | Fixers/draft | Prise Signal Tardif |")
    lines.append("|---|---:|---|---:|---:|---:|---:|---:|---:|")
    for e in style_evals:
        ts = e.get("top_signature", {})
        if not ts.get("n"):
            continue
        lines.append(
            f"| **{e['set_code']}** (n={ts['n']:,}) | **{ts['p1p1_play_rate']:.1f}%** | "
            f"{ts['p1p1_rm_rate']:.0f}% / {ts['p1p1_cu_rate']:.0f}% | "
            f"{ts['avg_cols_p4']:.2f} | {ts['avg_cols_p6']:.2f} | "
            f"{ts['pivot_rate']:.1f}% | {ts['splash_rate']:.1f}% | "
            f"{ts['avg_fixers']:.2f} | {ts['late_signal_take_rate']:.1f}% |"
        )
    lines.append("")

    # Top vs Average comparison averaged across sets
    valid_evals = [e for e in style_evals if e.get("top_signature", {}).get("n", 0) > 0 and e.get("avg_signature", {}).get("n", 0) > 0]
    if valid_evals:
        def mean_metric(grp: str, field: str) -> float:
            return float(np.mean([e[grp][field] for e in valid_evals]))

        lines.append("### Ce qui distingue concrètement les Top joueurs (≥60% WR) des joueurs moyens (<55% WR)")
        lines.append("")
        lines.append("| Comportement de draft (moyenne multi-sets) | Top joueurs (≥60% WR) | Joueurs moyens (<55% WR) | Écart |")
        lines.append("|---|---:|---:|---:|")
        comparisons = [
            ("Jouent leur P1P1 dans le deck final", "p1p1_play_rate", "%"),
            ("Couleurs explorées à P1P4", "avg_cols_p4", ""),
            ("Couleurs explorées à P1P6", "avg_cols_p6", ""),
            ("Abandon de la couleur P1P1–4 (Pivot)", "pivot_rate", "%"),
            ("Decks avec Splash (3+ couleurs)", "splash_rate", "%"),
            ("Fixers joués en maindeck", "avg_fixers", ""),
            ("Sorts CMC 1–2 joués en maindeck", "avg_twodrops", ""),
            ("Removals joués en maindeck", "avg_removals", ""),
            ("Taux de prise d'un signal tardif P1P5–8", "late_signal_take_rate", "%"),
        ]
        for label, field, unit in comparisons:
            tv = mean_metric("top_signature", field)
            av = mean_metric("avg_signature", field)
            diff = tv - av
            fmt = ".1f" if unit == "%" else ".2f"
            lines.append(f"| {label} | **{tv:{fmt}}{unit}** | {av:{fmt}}{unit} | `{diff:+{fmt}}{unit}` |")
        lines.append("")

    lines.append("---")
    lines.append("")
    lines.append("### Artefacts générés (prêts pour le futur overlay TypeScript/Electron)")
    lines.append("- `backend/draft-assistant/artifacts/draft_model_weights.json` — poids 4 phases + méta-paramètres Soft-Lock")
    lines.append("- `backend/draft-assistant/artifacts/parity_fixtures.json` — 20 picks réels avec vecteurs de features et probabilités exactes pour tester la parité Python ↔ TypeScript")
    lines.append("")

    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run full multi-set Draft Assistant training & report pipeline")
    parser.add_argument("--sets", nargs="+", default=["FRA", "HOB", "MSH", "TRK"])
    parser.add_argument("--max-top", type=int, default=2000, help="Max Top-player (>=60%% WR) drafts per set")
    parser.add_argument("--max-outcome", type=int, default=2500, help="Max all-skill finished drafts per set")
    parser.add_argument("--force-download", action="store_true")
    parser.add_argument("--force-extract", action="store_true")
    parser.add_argument("--force-ctx", action="store_true")
    args = parser.parse_args()

    t_start = time.time()
    print("=" * 68)
    print(f"DRAFT ASSISTANT TRAINING PIPELINE — Sets: {', '.join(args.sets)}")
    print("=" * 68)

    # 1. Download & sample 17Lands public datasets
    samples = ensure_set_samples(
        args.sets,
        max_top=args.max_top,
        max_outcome=args.max_outcome,
        force_download=args.force_download,
        force_extract=args.force_extract,
    )
    active_sets = [s.upper() for s in args.sets if s.upper() in samples]
    if len(active_sets) < 2:
        raise SystemExit("Need at least 2 valid sets for cross-set validation.")

    # 2. Load Supabase contexts & extract features for Top-player datasets
    print("\n[Step 2] Loading Supabase contexts & extracting features...")
    contexts = {}
    datasets: dict[str, PackedDataset] = {}
    all_fixtures: list[dict] = []
    for s in active_sets:
        ctx = load_set_context(s, force_refresh=args.force_ctx)
        contexts[s] = ctx
        t0 = time.time()
        ds, fx = build_packed_dataset(
            s,
            Path(samples[s]["top_path"]),
            ctx,
            max_drafts=args.max_top,
            collect_fixtures=6,
        )
        datasets[s] = ds
        all_fixtures.extend(fx)
        print(f"  [{s}] {ds.n_drafts:,} drafts -> {ds.n_picks:,} picks ({len(ds.X):,} card options) in {time.time() - t0:.1f}s")

    # 3. Leave-One-Set-Out Cross-Validation
    print("\n[Step 3] Running Leave-One-Set-Out Cross-Validation...")
    loso_results: dict[str, dict] = {}
    for holdout in active_sets:
        train_ds = [datasets[s] for s in active_sets if s != holdout]
        W_cv = fit_conditional_logit_4phase(train_ds)
        ev = evaluate_model(datasets[holdout], W_cv)
        loso_results[holdout] = ev
        print(
            f"  [Holdout {holdout}] Top-1: {ev['overall']['top1']:.1f}% | Top-3: {ev['overall']['top3']:.1f}% | "
            f"Signals: {ev['signals_p1p5_8']['top1']:.1f}% | Pivots: {ev['pivot_pods_p1p5_10']['top1']:.1f}% | "
            f"P2-3: {ev['pack2_3']['top1']:.1f}%"
        )

    # 4. Ablation study + HistGradientBoosting ceiling on the newest set (last in list, e.g. TRK)
    ablation_holdout = active_sets[-1]
    print(f"\n[Step 4] Running Ablation & GBDT Ceiling benchmark (holdout={ablation_holdout})...")
    abl_train = [datasets[s] for s in active_sets if s != ablation_holdout]
    ablation_rows = run_ablation(abl_train, datasets[ablation_holdout])
    for r in ablation_rows:
        print(f"  {r['stage']:34s} -> Top-1 {r['overall_top1']:5.1f}% | Signals {r['signals_top1']:5.1f}% | P2-3 {r['pack2_3_top1']:5.1f}%")
    gbdt_ceiling = evaluate_gbdt_ceiling(abl_train, datasets[ablation_holdout])
    print(f"  {'GBDT Ceiling (HistGBDT)':34s} -> Top-1 {gbdt_ceiling['top1']:5.1f}% | Top-3 {gbdt_ceiling['top3']:5.1f}%")

    # 5. Train final production weights on ALL active sets & export artifacts
    print("\n[Step 5] Training final 4-phase weights on all sets & exporting artifacts...")
    W_full = fit_conditional_logit_4phase([datasets[s] for s in active_sets])
    cv_summary = {
        "loso_avg_top1": round(float(np.mean([r["overall"]["top1"] for r in loso_results.values()])), 2),
        "loso_avg_top3": round(float(np.mean([r["overall"]["top3"] for r in loso_results.values()])), 2),
        "gbdt_ceiling_holdout": ablation_holdout,
        "gbdt_ceiling_top1": gbdt_ceiling["top1"],
    }
    weights_path, fixtures_path = export_artifacts(W_full, active_sets, all_fixtures, cv_summary)
    print(f"  [saved] {weights_path}")
    print(f"  [saved] {fixtures_path}")

    # 6. Empirical Hard vs Balanced vs Easy style evaluation & per-set Draft Signatures
    print("\n[Step 6] Evaluating Hard/Balanced/Easy styles & Draft Format Signatures on 0-3..7-2 outcomes...")
    style_evals = []
    for s in active_sets:
        t0 = time.time()
        # Use out-of-fold weights (trained without set `s`) for unbiased style scoring!
        W_oof = fit_conditional_logit_4phase([datasets[x] for x in active_sets if x != s])
        ev = evaluate_set_outcomes_and_signatures(
            s, Path(samples[s]["outcome_path"]), contexts[s], W_oof, max_drafts=args.max_outcome
        )
        style_evals.append(ev)
        ms = ev.get("model_style_outcomes", {})
        print(
            f"  [{s}] n={ev['n_drafts']:,} | Hard {ms.get('hard', {}).get('adj_wr_vs_balanced', 0):+.2f} pts | "
            f"Easy {ms.get('easy', {}).get('adj_wr_vs_balanced', 0):+.2f} pts ({time.time() - t0:.1f}s)"
        )

    # 7. Write generic Markdown report
    elapsed_s = time.time() - t_start
    md = generate_markdown_report(
        active_sets,
        samples,
        datasets,
        W_full,
        loso_results,
        ablation_rows,
        ablation_holdout,
        gbdt_ceiling,
        style_evals,
        elapsed_s,
    )
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    today_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    dated_path = REPORT_DIR / f"report_{today_tag}.md"
    latest_path = REPORT_DIR / "latest_report.md"
    dated_path.write_text(md, encoding="utf-8")
    latest_path.write_text(md, encoding="utf-8")

    # Also save structured JSON summary alongside the report for future UI/automation reuse
    json_path = REPORT_DIR / "latest_report.json"
    json_path.write_text(
        json.dumps(
            {
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "sets": active_sets,
                "cv_summary": cv_summary,
                "loso": loso_results,
                "ablation": {"holdout": ablation_holdout, "rows": ablation_rows, "gbdt_ceiling": gbdt_ceiling},
                "style_evals": style_evals,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print("\n" + "=" * 68)
    print(f"DONE in {elapsed_s:.1f}s")
    print(f"Report : {latest_path}")
    print(f"Weights: {weights_path}")
    print("=" * 68)


if __name__ == "__main__":
    main()
