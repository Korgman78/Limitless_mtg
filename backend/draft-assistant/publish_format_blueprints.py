"""Build and publish V4 Draft Format Blueprints (Curated 6-Metric 3-Family Analytics).

Selected via a 3-agent adversarial panel (Pro Tour Strategist × Quant Redundancy
Hunter × UX Critic) over 17 empirical candidates across 17Lands public datasets:

  Cohort Mode A — `bySkill` (Player Season Level, all outcomes 0-3..7-2):
    - top : >= 60% account WR (>= 50 games)
    - mid : 55%..59% account WR
    - bot : < 55% account WR

  Cohort Mode B — `byOutcome` (Single Run Record):
    - top : 6-7 Wins (7-0, 7-1, 7-2, 6-3)
    - mid : 4-5 Wins (5-3, 4-3)
    - bot : 0-3 Wins (3-3, 2-3, 1-3, 0-3)

6 Orthogonal, High-Separation Metrics + 1 Hero Curve + Neutral Format Context:
  Hero Chart : `pickEdgeCurveP1P10` — mean (picked card GIH WR - pack mean GIH WR)
               for Pack 1 Picks 1..10 (`null` at P1 if export omits row P1P1).
  Card 1 (Pack 1 · Evaluation & Signals):
    1. `top2PackRate`       — % of P1P1-8 picks ranked #1 or #2 GIH WR in the pack
    2. `passWeakRareRate`   — % of P1/P2/P3P1 packs passing a weak R/M (<= -1.0 pt)
                              when a C/U (>= +1.5 pt) is present
    3. `offColorSignalTake` — % of P1P5-8 packs taking a card >= +1.5 pt WR, seen
                              >= 1.5 picks past ALSA, outside P1-4 colors
  Card 2 (Wheels, Pack 2-3 & Maindeck):
    4. `goodWheelShare`     — % of maindecked P1P9-12 cards with GIH WR >= set mean
    5. `p23PickWr`          — mean GIH WR (pts vs set mean) of P2P1-6 & P3P1-6 picks
    6. `trapCardsMd`        — mean count of maindeck non-land cards with GIH WR
                              <= -3.0 pts vs set mean
  Neutral Format Context:
    - `trueSplashRate`      — % of maindecks requiring >= 1 mana color outside
                              primary 2 colors (castable hybrids excluded)

Zero dependency on `card_list` removal/fixing tags -> 100% coverage across all 10 sets.

Usage:
    python backend/draft-assistant/publish_format_blueprints.py
    python backend/draft-assistant/publish_format_blueprints.py --sets XYZ
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import time
from collections import Counter
from pathlib import Path

import requests
from dotenv import load_dotenv

from download_public_drafts import CACHE_DIR, download_raw_csv, extract_samples, fetch_catalog
from feature_extractor import PAIRS, SetContext, load_set_context

REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
load_dotenv(REPO_ROOT / ".env")

SUPABASE_URL = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
SUPABASE_READ_KEY = os.getenv("SUPABASE_KEY") or os.getenv("VITE_SUPABASE_KEY")
SUPABASE_WRITE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SECRET_KEY") or SUPABASE_READ_KEY

DEFAULT_SETS = ["TRK", "FRA", "HOB", "MSH", "SOS", "TMT", "ECL", "TLA", "EOE", "FIN"]

HEADERS_SCRYFALL = {
    "User-Agent": "LimitlessMTG/1.0 (https://github.com/Korgman78/Limitless_mtg)",
    "Accept": "application/json",
}

WUBRG = frozenset("WUBRG")
PIP_RE = re.compile(r"\{([^}]+)\}")


def parse_mana_pips(mana_cost: str | None, fallback_colors: tuple[str, ...]) -> list[frozenset[str]]:
    if mana_cost:
        front = mana_cost.split("//")[0]
        pips: list[frozenset[str]] = []
        for tok in PIP_RE.findall(front):
            parts = [p.strip().upper() for p in tok.split("/")]
            cols = frozenset(p for p in parts if p in WUBRG)
            if not cols:
                continue
            if "/" in tok and any(p.isdigit() or p == "P" for p in parts):
                continue
            pips.append(cols)
        return pips
    return [frozenset([c]) for c in fallback_colors if c in WUBRG]


def is_card_compatible(pips: list[frozenset[str]], allowed: frozenset[str]) -> bool:
    return all(bool(pip & allowed) for pip in pips)


def fetch_card_costs_from_supabase(set_code: str) -> dict[str, str]:
    if not SUPABASE_URL or not SUPABASE_READ_KEY:
        return {}
    headers = {"apikey": SUPABASE_READ_KEY, "Authorization": f"Bearer {SUPABASE_READ_KEY}"}
    r = requests.get(
        f"{SUPABASE_URL}/rest/v1/card_list?set_code=eq.{set_code}&select=card_name,card_cost&limit=600",
        headers=headers,
        timeout=30,
    )
    if r.status_code != 200:
        return {}
    return {row["card_name"]: row["card_cost"] for row in r.json() if row.get("card_name") and row.get("card_cost")}


def fetch_scryfall_printed_meta(set_code: str) -> dict[str, dict]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / f"scryfall_v2_{set_code}.json"
    if cache_path.exists():
        return json.loads(cache_path.read_text(encoding="utf-8"))

    print(f"  [scryfall] fetching printed card properties for {set_code}...")
    out: dict[str, dict] = {}
    url = f"https://api.scryfall.com/cards/search?q=set:{set_code.lower()}+game:arena&unique=cards"
    pages = 0
    while url and pages < 12:
        r = requests.get(url, headers=HEADERS_SCRYFALL, timeout=30)
        if r.status_code == 404 and pages == 0:
            url = f"https://api.scryfall.com/cards/search?q=set:{set_code.lower()}&unique=cards"
            r = requests.get(url, headers=HEADERS_SCRYFALL, timeout=30)
        if r.status_code != 200:
            break
        payload = r.json()
        for c in payload.get("data", []):
            name = c.get("name")
            if not name:
                continue
            type_line = c.get("type_line") or ""
            mana_cost = c.get("mana_cost") or ""
            if not mana_cost and c.get("card_faces"):
                mana_cost = c["card_faces"][0].get("mana_cost") or ""
            colors = [col for col in (c.get("colors") or []) if col in WUBRG]
            if not colors and c.get("card_faces"):
                seen_c: list[str] = []
                for f in c["card_faces"]:
                    for col in (f.get("colors") or []):
                        if col in WUBRG and col not in seen_c:
                            seen_c.append(col)
                colors = seen_c
            entry = {
                "colors": colors,
                "mana_cost": mana_cost,
                "rarity": (c.get("rarity") or "common").lower(),
                "is_land": "land" in type_line.lower().split("//")[0],
            }
            out[name] = entry
            if " // " in name:
                out.setdefault(name.split(" // ")[0], entry)
        url = payload.get("next_page") if payload.get("has_more") else None
        pages += 1
        if url:
            time.sleep(0.12)

    cache_path.write_text(json.dumps(out), encoding="utf-8")
    return out


class CardLookupV4:
    def __init__(self, set_code: str, ctx: SetContext):
        self.format_mean = ctx.format_mean
        sb_costs = fetch_card_costs_from_supabase(set_code)
        needs_printed = len(sb_costs) < 100
        scry = fetch_scryfall_printed_meta(set_code) if needs_printed else {}

        self.meta: dict[str, dict] = {}
        for name in set(ctx.cards.keys()) | set(scry.keys()):
            ci = ctx.cards.get(name)
            sm = scry.get(name) or (scry.get(name.split(" // ")[0]) if " // " in name else None)
            colors = tuple(sm["colors"]) if (needs_printed and sm and sm.get("colors")) else (ci.colors if ci else ())
            mana_cost = sb_costs.get(name) or (sm.get("mana_cost") if sm else None)
            is_land = bool(sm["is_land"]) if (needs_printed and sm) else (ci.is_land if ci else False)
            rarity = (ci.rarity if ci else (sm["rarity"] if sm else "common")).lower()
            wr_global = ci.wr_global if ci else (ctx.format_mean - 3.0)
            alsa = ci.alsa if ci else None

            self.meta[name] = {
                "pips": parse_mana_pips(mana_cost, colors),
                "is_land": is_land,
                "rarity": rarity,
                "wr": wr_global,
                "alsa": alsa,
            }

    def get(self, name: str) -> dict:
        m = self.meta.get(name)
        if m is not None:
            return m
        if " // " in name:
            m = self.meta.get(name.split(" // ")[0])
            if m is not None:
                return m
        return {
            "pips": [],
            "is_land": False,
            "rarity": "common",
            "wr": self.format_mean - 3.0,
            "alsa": None,
        }


def infer_main_pair(md_spells_pips: list[list[frozenset[str]]]) -> frozenset[str] | None:
    if not md_spells_pips:
        return None
    col_weight: Counter = Counter()
    for pips in md_spells_pips:
        for pip in pips:
            w = 1.0 / len(pip)
            for c in pip:
                col_weight[c] += w

    best_pair: str | None = None
    best_score = -1.0
    for pair in PAIRS:
        pset = frozenset(pair)
        compat = sum(1 for pips in md_spells_pips if is_card_compatible(pips, pset))
        sc = compat + (col_weight[pair[0]] + col_weight[pair[1]]) * 0.001
        if sc > best_score:
            best_score = sc
            best_pair = pair
    return frozenset(best_pair) if best_pair else None


def new_accumulator() -> dict:
    return {
        "n": 0,
        # Hero Curve: P1..P10 (picked WR - pack avg WR)
        "p1_edge_sum": [0.0] * 10,
        "p1_edge_n": [0] * 10,
        # Metric 1: Top-2 Pack Pick Rate (P1P1-8)
        "top2_hits": 0,
        "top2_n": 0,
        # Metric 2: Pass Weak Rares (P1P1/P2P1/P3P1)
        "weak_rare_opps": 0,
        "weak_rare_passed": 0,
        # Metric 3: Off-Color Signals (P1P5-8)
        "off_sig_opps": 0,
        "off_sig_taken": 0,
        # Metric 4: Good Wheels Played (P1P9-12)
        "wheel_md_good": 0,
        "wheel_md_n": 0,
        # Metric 5: Pack 2-3 Pick WR (P2P1-6 & P3P1-6)
        "p23_wr_sum": 0.0,
        "p23_n": 0,
        # Metric 6: Trap Cards in Maindeck (<= -3.0 pts WR)
        "trap_cards_sum": 0.0,
        # Neutral Format Context: True Splash %
        "true_splash_cnt": 0,
    }


def accumulate_draft(acc: dict, d: dict, lookup: CardLookupV4) -> None:
    picks = d.get("picks") or []
    if len(picks) < 30:
        return

    fmt_mean = lookup.format_mean
    p1_picks = [p for p in picks if p["pack"] == 0]
    p1p1_missing_md = bool(p1_picks and p1_picks[0].get("md") is None)

    md_spells: list[dict] = []
    for p in picks:
        if p.get("md"):
            cm = lookup.get(p["taken"])
            if not cm["is_land"]:
                md_spells.append(cm)

    if len(md_spells) < 16:
        return

    main_pair = infer_main_pair([m["pips"] for m in md_spells])
    if not main_pair:
        return
    acc["n"] += 1

    # Metric 6: Trap Cards in Maindeck (normalized lightly if P1P1 md omitted)
    scale = (len(md_spells) + 0.82) / len(md_spells) if p1p1_missing_md else 1.0
    traps = sum(1 for m in md_spells if (m["wr"] - fmt_mean) <= -3.0)
    acc["trap_cards_sum"] += traps * scale

    # Neutral Context: True Splash % (castable hybrids excluded)
    if any(not is_card_compatible(m["pips"], main_pair) for m in md_spells):
        acc["true_splash_cnt"] += 1

    p1p4_pips: list[list[frozenset[str]]] = []

    for p in picks:
        pk, pn = p["pack"], p["pick"]
        taken = p["taken"]
        opts = p.get("options") or []
        cm = lookup.get(taken)
        is_md = bool(p.get("md"))

        # Metric 2: Pass Weak Rares on Pack Openers (P1P1, P2P1, P3P1)
        if pn == 0 and len(opts) >= 3:
            uopts = set(opts)
            weak_rm = [
                o for o in uopts
                if lookup.get(o)["rarity"] in ("rare", "mythic")
                and (lookup.get(o)["wr"] - fmt_mean) <= -1.0
            ]
            good_cu = [
                o for o in uopts
                if lookup.get(o)["rarity"] in ("common", "uncommon")
                and (lookup.get(o)["wr"] - fmt_mean) >= 1.5
            ]
            if weak_rm and good_cu:
                acc["weak_rare_opps"] += 1
                if taken not in weak_rm:
                    acc["weak_rare_passed"] += 1

        if pk == 0:
            if pn < 4 and not cm["is_land"]:
                p1p4_pips.append(cm["pips"])

            # Hero Curve P1..P10 + Metric 1 (Top-2 Pack Pick Rate P1P1-8)
            if 0 <= pn < 10 and len(opts) >= 3:
                opt_wrs = sorted((lookup.get(o)["wr"] for o in set(opts)), reverse=True)
                pack_mean = sum(opt_wrs) / len(opt_wrs)
                acc["p1_edge_sum"][pn] += cm["wr"] - pack_mean
                acc["p1_edge_n"][pn] += 1

                if pn < 8:
                    acc["top2_n"] += 1
                    top2_cut = opt_wrs[1] if len(opt_wrs) >= 2 else opt_wrs[0]
                    if cm["wr"] >= top2_cut - 1e-6:
                        acc["top2_hits"] += 1

            # Metric 3: Off-Color Signals (P1P5-8)
            if 4 <= pn <= 7 and len(opts) >= 2:
                early_cols = frozenset(c for pips in p1p4_pips for pip in pips for c in pip)
                if early_cols:
                    off_sigs = [
                        o for o in set(opts)
                        if not lookup.get(o)["is_land"]
                        and lookup.get(o)["alsa"] is not None
                        and ((pn + 1) - lookup.get(o)["alsa"]) >= 1.5
                        and (lookup.get(o)["wr"] - fmt_mean) >= 1.5
                        and not is_card_compatible(lookup.get(o)["pips"], early_cols)
                    ]
                    if off_sigs:
                        acc["off_sig_opps"] += 1
                        if taken in off_sigs:
                            acc["off_sig_taken"] += 1

            # Metric 4: Good Wheels Played (P1P9-12)
            if 8 <= pn <= 11 and is_md and not cm["is_land"]:
                acc["wheel_md_n"] += 1
                if cm["wr"] >= fmt_mean:
                    acc["wheel_md_good"] += 1

        else:
            # Metric 5: Pack 2-3 Pick WR (P2P1-6 & P3P1-6)
            if pn < 6 and len(opts) >= 2:
                acc["p23_wr_sum"] += cm["wr"] - fmt_mean
                acc["p23_n"] += 1


def finalize_accumulator(acc: dict) -> dict:
    n = acc["n"]
    if n == 0:
        return {"n": 0}
    curve = [
        round(acc["p1_edge_sum"][i] / acc["p1_edge_n"][i], 2) if acc["p1_edge_n"][i] >= 30 else None
        for i in range(10)
    ]
    return {
        "n": n,
        "pickEdgeCurveP1P10": curve,
        "top2PackRate": round(acc["top2_hits"] / max(1, acc["top2_n"]) * 100.0, 1),
        "passWeakRareRate": round(acc["weak_rare_passed"] / acc["weak_rare_opps"] * 100.0, 1) if acc["weak_rare_opps"] >= 30 else None,
        "offColorSignalTake": round(acc["off_sig_taken"] / acc["off_sig_opps"] * 100.0, 1) if acc["off_sig_opps"] >= 30 else None,
        "goodWheelShare": round(acc["wheel_md_good"] / max(1, acc["wheel_md_n"]) * 100.0, 1),
        "p23PickWr": round(acc["p23_wr_sum"] / max(1, acc["p23_n"]), 2),
        "trapCardsMd": round(acc["trap_cards_sum"] / n, 2),
        "trueSplashRate": round(acc["true_splash_cnt"] / n * 100.0, 1),
    }


def fetch_sets_table_meta(set_codes: list[str]) -> dict[str, dict]:
    if not SUPABASE_URL or not SUPABASE_READ_KEY:
        return {}
    headers = {"apikey": SUPABASE_READ_KEY, "Authorization": f"Bearer {SUPABASE_READ_KEY}"}
    in_clause = ",".join(set_codes)
    r = requests.get(
        f"{SUPABASE_URL}/rest/v1/sets?select=code,name,start_date&code=in.({in_clause})",
        headers=headers,
        timeout=30,
    )
    return {row["code"]: row for row in r.json()} if r.status_code == 200 else {}


def try_supabase_upsert(rows: list[dict]) -> bool:
    if not SUPABASE_URL or not SUPABASE_WRITE_KEY:
        return False
    headers = {
        "apikey": SUPABASE_WRITE_KEY,
        "Authorization": f"Bearer {SUPABASE_WRITE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates",
    }
    r = requests.post(
        f"{SUPABASE_URL}/rest/v1/draft_format_blueprints",
        headers=headers,
        json=rows,
        timeout=30,
    )
    if r.status_code in (200, 201, 204):
        print(f"  [supabase] UPSERT succeeded ({len(rows)} rows, status {r.status_code})")
        return True
    print(f"  [supabase] REST upsert failed (status {r.status_code}: {r.text[:160]})")
    return False


def main() -> None:
    parser = argparse.ArgumentParser(description="Build & publish V4 Curated Draft Format Blueprints.")
    parser.add_argument("--sets", nargs="+", default=DEFAULT_SETS)
    parser.add_argument("--max-top", type=int, default=2500)
    parser.add_argument("--max-outcome", type=int, default=2500)
    args = parser.parse_args()

    print(f"Building V4 Curated Draft Format Blueprints for {len(args.sets)} sets...")
    catalog = fetch_catalog()
    sets_meta = fetch_sets_table_meta(args.sets)
    rows_to_publish: list[dict] = []

    for set_code in args.sets:
        t0 = time.time()
        info = catalog.get(set_code)
        if not info:
            print(f"  [skip] {set_code} not in 17Lands catalog")
            continue

        gz_path = download_raw_csv(set_code, info, force=False)
        top_path, outcome_path, _ = extract_samples(
            set_code,
            gz_path,
            max_top=args.max_top,
            max_outcome=args.max_outcome,
            top_wr_min=0.60,
            top_games_min=50,
            force=False,
        )

        ctx = load_set_context(set_code)
        lookup = CardLookupV4(set_code, ctx)

        sk_top, sk_mid, sk_bot = new_accumulator(), new_accumulator(), new_accumulator()
        out_top, out_mid, out_bot = new_accumulator(), new_accumulator(), new_accumulator()

        with gzip.open(top_path, "rt", encoding="utf-8") as f:
            for i, line in enumerate(f):
                if i >= args.max_top:
                    break
                accumulate_draft(sk_top, json.loads(line), lookup)

        with gzip.open(outcome_path, "rt", encoding="utf-8") as f:
            for i, line in enumerate(f):
                if i >= args.max_outcome:
                    break
                d = json.loads(line)
                uwr = d.get("user_wr")
                if uwr is not None and uwr > 0:
                    if 0.55 <= uwr < 0.60:
                        accumulate_draft(sk_mid, d, lookup)
                    elif uwr < 0.55:
                        accumulate_draft(sk_bot, d, lookup)
                wins = int(d.get("wins", 0))
                losses = int(d.get("losses", 0))
                if wins + losses >= 3:
                    if wins >= 6:
                        accumulate_draft(out_top, d, lookup)
                    elif wins >= 4:
                        accumulate_draft(out_mid, d, lookup)
                    else:
                        accumulate_draft(out_bot, d, lookup)

        by_skill = {
            "top": finalize_accumulator(sk_top),
            "mid": finalize_accumulator(sk_mid),
            "bot": finalize_accumulator(sk_bot),
        }
        by_outcome = {
            "top": finalize_accumulator(out_top),
            "mid": finalize_accumulator(out_mid),
            "bot": finalize_accumulator(out_bot),
        }

        metrics = {
            "version": 4,
            "formatMeanWr": round(ctx.format_mean, 2),
            "bySkill": by_skill,
            "byOutcome": by_outcome,
        }

        smeta = sets_meta.get(set_code, {})
        row = {
            "set_code": set_code,
            "format": "PremierDraft",
            "set_name": smeta.get("name") or set_code,
            "release_date": smeta.get("start_date"),
            "dataset_updated_at": info.get("last_updated"),
            "total_drafts": by_skill["top"]["n"] + by_skill["mid"]["n"] + by_skill["bot"]["n"],
            "top_drafts": by_skill["top"]["n"],
            "avg_drafts": by_skill["bot"]["n"],
            "metrics": metrics,
        }
        rows_to_publish.append(row)

        t, m, b = by_skill["top"], by_skill["mid"], by_skill["bot"]
        print(
            f"  {set_code:4s} ({time.time()-t0:4.1f}s) | "
            f"Top2={t['top2PackRate']:.1f}/{m['top2PackRate']:.1f}/{b['top2PackRate']:.1f}% | "
            f"PassRare={t['passWeakRareRate']}/{m['passWeakRareRate']}/{b['passWeakRareRate']}% | "
            f"OffSig={t['offColorSignalTake']}/{m['offColorSignalTake']}/{b['offColorSignalTake']}% | "
            f"Wheel={t['goodWheelShare']:.1f}/{m['goodWheelShare']:.1f}/{b['goodWheelShare']:.1f}% | "
            f"P23={t['p23PickWr']:+.2f}/{m['p23PickWr']:+.2f}/{b['p23PickWr']:+.2f} | "
            f"Traps={t['trapCardsMd']:.2f}/{m['trapCardsMd']:.2f}/{b['trapCardsMd']:.2f}"
        )

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    json_path = ARTIFACTS_DIR / "draft_format_blueprints.json"
    json_path.write_text(json.dumps(rows_to_publish, indent=2), encoding="utf-8")
    print(f"\nSaved {len(rows_to_publish)} V4 curated blueprints to {json_path}")

    try_supabase_upsert(rows_to_publish)


if __name__ == "__main__":
    main()
