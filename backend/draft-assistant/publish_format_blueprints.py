"""Build and publish V2 Draft Format Blueprints from 17Lands Public Data Dumps.

Scientifically clean, hybrid-aware, zero-survivorship-bias analytics built from
the exact same 17Lands PremierDraft BO1 public datasets as the ML pipeline:
  - Uses BOTH `top_drafts_<SET>.jsonl.gz` (~2,500 Top >=60% WR drafts/set)
    and `outcome_drafts_<SET>.jsonl.gz` (~1,300 Average <55% WR drafts/set),
    covering ALL outcomes 0-3..7-2.
  - Parses exact `{W/U}` hybrid mana pips so hybrid spells castable on-color
    NEVER inflate True Splash %, Pack 1 Lock Curves, or Off-Color Signals.
  - Uses a clean, unified removal tagger (no Food/pump false positives on TMT).
  - Computes 4 symmetric, high-value drafter pillars:
      1. Core Format DNA: Speed (CMC<=2), True Splash %, Wheel Depth (P9-12),
         Off-Color Signal Take %.
      2. Pack 1 Commitment Curve (P1P1->P1P8, Top & Avg, hybrid-aware) +
         Top-Player Archetype Over-Indexing (10 color pairs).
      3. Full Maindeck Blueprint: Curve (1-2 / 3 / 4 / 5+), Creatures,
         Removals, Fixers, True Splash %, Hybrid Flex / deck.
      4. Real Top vs Field Pick Edges: Card-Eval Edge (P1P1-8 WR delta),
         Off-Color Signal Edge, P2P1/P3P1 Off-Color Bomb Take/Play %,
         and Category Pick-Priority Shifts (Fixers, 2-Drops, Removals, Rares).

Usage:
    python backend/draft-assistant/publish_format_blueprints.py
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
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

# Tight, unified removal patterns (fixes Food/artifact sacrifice false positives)
REMOVAL_PATTERNS = [
    re.compile(r"\bdestroy target\b.*\b((nonland|nonartifact|nonenchantment)\s+)?(creature|permanent|planeswalker)\b", re.IGNORECASE),
    re.compile(r"\bexile target\b.*\b((nonland|nonartifact|nonenchantment)\s+)?(creature|permanent|planeswalker)\b", re.IGNORECASE),
    re.compile(r"\bexile (up to )?(one )?target\b.*\b((nonland|nonartifact|nonenchantment)\s+)?(creature|permanent|planeswalker)\b", re.IGNORECASE),
    re.compile(r"\bdeals? \d+ damage\b.*\btarget (?:(?:attacking|blocking|tapped|untapped|other|nonland)\s+)*(?:creature|planeswalker|permanent|any target)\b", re.IGNORECASE),
    re.compile(r"\bdeals? \d+ damage to any target\b", re.IGNORECASE),
    re.compile(r"\bdeals? damage equal to\b.*\bto (?:(?:up to (?:one|\d+) |another )?target (?:(?:nonland|nonartifact|nonenchantment|attacking|blocking|tapped|untapped)\s+)*(?:creature|planeswalker|permanent)|any (?:other )?target|that (?:creature|planeswalker|permanent))\b", re.IGNORECASE),
    re.compile(r"\btarget creature gets -\d+/-\d+\b", re.IGNORECASE),
    re.compile(r"\bput\b.*-\d+/-\d+\s+counters?\s+on\b.*\btarget\b.*\b(creature|permanent|planeswalker)\b", re.IGNORECASE),
    re.compile(r"\bfights? (?:up to (?:one|\d+) )?target\b", re.IGNORECASE),
    re.compile(r"\breturn target (?:(?:nonland|other)\s+)*(?:creature|permanent)\b.*\bto (its|their) owner", re.IGNORECASE),
    re.compile(r"\bput target\b.*\b((nonland|nonartifact|nonenchantment)\s+)?(creature|permanent)\b.*\b(on top of|on the bottom of|into)\b.*\blibrary\b", re.IGNORECASE),
    re.compile(r"\btarget (?:opponent|player) sacrifices\b", re.IGNORECASE),
    re.compile(r"\bgain control of target\b", re.IGNORECASE),
    re.compile(r"\bdestroy all\b", re.IGNORECASE),
    re.compile(r"\bexile all\b", re.IGNORECASE),
    re.compile(r"can't attack or block", re.IGNORECASE),
]

LAND_SEARCH_RE = re.compile(
    r"(search your library for (?:a|an|x|up to(?: \w+){1,2}?)\s+"
    r"(?:basic land|plains|island|swamp|mountain|forest|land)(?: cards?)?\b"
    r"|\b(?:basic land|plains|island|swamp|mountain|forest)cycling\b)",
    re.IGNORECASE,
)

WUBRG = frozenset("WUBRG")
PIP_RE = re.compile(r"\{([^}]+)\}")


def parse_mana_pips(mana_cost: str | None, fallback_colors: tuple[str, ...]) -> tuple[list[frozenset[str]], bool]:
    """Return (list_of_required_color_sets_per_pip, is_hybrid).

    Examples:
      '{1}{U/R}{U/R}' -> ([{'U','R'}, {'U','R'}], True)
      '{1}{G}{W}'     -> ([{'G'}, {'W'}], False)
      '{2/W}{2/W}'    -> ([], True)  (castable with generic mana only)
    """
    if mana_cost:
        front = mana_cost.split("//")[0]
        pips: list[frozenset[str]] = []
        is_hybrid = False
        for tok in PIP_RE.findall(front):
            parts = [p.strip().upper() for p in tok.split("/")]
            cols = frozenset(p for p in parts if p in WUBRG)
            if not cols:
                continue
            if "/" in tok:
                is_hybrid = True
                # Twobrid ({2/W}) or Phyrexian ({W/P}) can be paid without colored mana
                if any(p.isdigit() or p == "P" for p in parts):
                    continue
            pips.append(cols)
        return pips, is_hybrid
    # Fallback when mana_cost is absent: treat each color as mono requirement
    return [frozenset([c]) for c in fallback_colors if c in WUBRG], False


def is_card_compatible(pips: list[frozenset[str]], allowed_colors: frozenset[str]) -> bool:
    """True iff every colored pip can be paid using only `allowed_colors`."""
    return all(bool(pip & allowed_colors) for pip in pips)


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
    out: dict[str, str] = {}
    for row in r.json():
        if row.get("card_name") and row.get("card_cost"):
            out[row["card_name"]] = row["card_cost"]
    return out


def fetch_scryfall_v2_meta(set_code: str, force: bool = False) -> dict[str, dict]:
    """Fetch & cache Scryfall metadata including exact `mana_cost` and clean removal tags."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / f"scryfall_v2_{set_code}.json"
    if not force and cache_path.exists():
        return json.loads(cache_path.read_text(encoding="utf-8"))

    print(f"  [scryfall] fetching v2 card metadata for {set_code}...")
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
            oracle = c.get("oracle_text") or ""
            mana_cost = c.get("mana_cost") or ""
            if c.get("card_faces"):
                if not oracle:
                    oracle = "\n".join((f.get("oracle_text") or "") for f in c["card_faces"])
                if not mana_cost:
                    mana_cost = c["card_faces"][0].get("mana_cost") or ""
            colors = [col for col in (c.get("colors") or []) if col in WUBRG]
            if not colors and c.get("card_faces"):
                seen_c: list[str] = []
                for f in c["card_faces"]:
                    for col in (f.get("colors") or []):
                        if col in WUBRG and col not in seen_c:
                            seen_c.append(col)
                colors = seen_c
            produced = [col for col in (c.get("produced_mana") or []) if col in WUBRG]
            is_land = "land" in type_line.lower().split("//")[0]
            is_creature = "creature" in type_line.lower()
            is_removal = (not is_land) and any(p.search(oracle) for p in REMOVAL_PATTERNS)
            has_land_search = bool(LAND_SEARCH_RE.search(oracle))
            any_color_text = bool(re.search(r"mana of any color", oracle, re.IGNORECASE))
            is_fixer = (len(produced) >= 2) or has_land_search or (
                any_color_text and ("add " in oracle.lower() or "treasure" in oracle.lower())
            )
            entry = {
                "colors": colors,
                "mana_cost": mana_cost,
                "rarity": (c.get("rarity") or "common").lower(),
                "cmc": float(c.get("cmc") or 0.0),
                "is_land": is_land,
                "is_creature": is_creature,
                "is_removal": is_removal,
                "is_fixer": is_fixer,
                "produced": produced,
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


class CardLookup:
    """Fast unified card metadata + exact hybrid mana pips for one set."""

    def __init__(self, set_code: str, ctx: SetContext):
        self.set_code = set_code
        self.format_mean = ctx.format_mean
        self.ctx = ctx

        sb_costs = fetch_card_costs_from_supabase(set_code)
        n_rem_sb = sum(1 for c in ctx.cards.values() if c.is_removal)
        n_fix_sb = sum(1 for c in ctx.cards.values() if c.is_fixer)
        needs_scry = (n_rem_sb < 10) or (n_fix_sb < 8) or (len(sb_costs) < 100)
        scry = fetch_scryfall_v2_meta(set_code) if needs_scry else {}

        self.meta: dict[str, dict] = {}
        all_names = set(ctx.cards.keys()) | set(scry.keys())
        for name in all_names:
            ci = ctx.cards.get(name)
            sm = scry.get(name) or (scry.get(name.split(" // ")[0]) if " // " in name else None)
            use_scry_tags = (n_rem_sb < 10) or (ci is None)
            colors = tuple(sm["colors"]) if (sm and sm.get("colors")) else (ci.colors if ci else ())
            mana_cost = sb_costs.get(name) or (sm.get("mana_cost") if sm else None)
            pips, is_hybrid = parse_mana_pips(mana_cost, colors)
            cmc = float(sm["cmc"]) if (use_scry_tags and sm) else (ci.cmc if ci else 3.0)
            is_land = bool(sm["is_land"]) if (use_scry_tags and sm) else (ci.is_land if ci else False)
            is_creature = bool(sm["is_creature"]) if (use_scry_tags and sm) else (ci.is_creature if ci else False)
            is_removal = bool(sm["is_removal"]) if (use_scry_tags and sm) else (ci.is_removal if ci else False)
            is_fixer = bool(sm["is_fixer"]) if (use_scry_tags and sm) else (ci.is_fixer if ci else False)
            rarity = (ci.rarity if ci else (sm["rarity"] if sm else "common")).lower()
            wr_global = ci.wr_global if ci else (ctx.format_mean - 3.0)
            alsa = ci.alsa if ci else None

            self.meta[name] = {
                "colors": colors,
                "pips": pips,
                "is_hybrid": is_hybrid,
                "cmc": cmc,
                "is_land": is_land,
                "is_creature": is_creature,
                "is_removal": is_removal,
                "is_fixer": is_fixer,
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
            "colors": (),
            "pips": [],
            "is_hybrid": False,
            "cmc": 3.0,
            "is_land": False,
            "is_creature": False,
            "is_removal": False,
            "is_fixer": False,
            "rarity": "common",
            "wr": self.format_mean - 3.0,
            "alsa": None,
        }


def infer_main_pair(md_spells_pips: list[list[frozenset[str]]]) -> tuple[str, frozenset[str]] | None:
    """Choose the canonical 2-color pair maximizing castable maindeck non-land spells."""
    if not md_spells_pips:
        return None
    best_pair: str | None = None
    best_score = -1.0
    # Tie-break by weighted pip pressure
    col_weight: Counter = Counter()
    for pips in md_spells_pips:
        for pip in pips:
            w = 1.0 / len(pip)
            for c in pip:
                col_weight[c] += w

    for pair in PAIRS:
        pset = frozenset(pair)
        compat_cnt = sum(1 for pips in md_spells_pips if is_card_compatible(pips, pset))
        tie = (col_weight[pair[0]] + col_weight[pair[1]]) * 0.001
        sc = compat_cnt + tie
        if sc > best_score:
            best_score = sc
            best_pair = pair
    if best_pair is None:
        return None
    return best_pair, frozenset(best_pair)


def analyze_cohort_stream(
    jsonl_path: Path,
    lookup: CardLookup,
    filter_fn,
    max_drafts: int = 2500,
) -> dict:
    """Compute all clean V2 drafter metrics on a filtered stream of drafts."""
    n = 0
    md_p1p1_known = 0
    p1p1_md_yes = 0
    p1p1_rm_n = p1p1_rm_yes = 0
    p1p1_cu_n = p1p1_cu_yes = 0

    # Maindeck totals (normalized to 23 spells when P1P1 md is omitted)
    cmc12_sum = cmc3_sum = cmc4_sum = cmc5p_sum = 0.0
    creatures_sum = noncreatures_sum = 0.0
    removals_sum = fixers_sum = hybrid_oncolor_sum = 0.0
    true_splash_cnt = 0

    # Lock curve P1P1..P1P8 (hybrid-aware, non-land spells)
    lock_ok = [0] * 8
    lock_n = [0] * 8

    # Pack depth & wheels (P1P9..P1P12, 0-indexed pick 8..11)
    wheel_playables_sum = 0.0
    wheel_picks_total = 0
    wheel_picks_md = 0

    # Off-color late signals (P1P5..P1P8, strictly OUTSIDE P1P1..P1P4 colors)
    off_sig_opps = 0
    off_sig_taken = 0

    # Card-Eval Edge (P1P1..P1P8): average GIH WR of taken cards vs format_mean
    early_pick_wr_sum = 0.0
    early_pick_wr_n = 0

    # P2P1 / P3P1 off-color bomb test (Prince vs Discipline)
    bomb_opps = 0
    bomb_taken = 0
    bomb_played = 0

    # Category pick priorities (average 1-based pick number when taken in Pack 1-3)
    cat_picks: dict[str, list[int]] = {
        "fixers": [],
        "twoDrops": [],
        "removals": [],
        "rares": [],
    }

    # Main color pair counts (for Top vs Avg over-indexing)
    pair_counts: Counter = Counter()

    fmt_mean = lookup.format_mean

    with gzip.open(jsonl_path, "rt", encoding="utf-8") as f:
        for line in f:
            if n >= max_drafts:
                break
            d = json.loads(line)
            if not filter_fn(d):
                continue
            picks = d.get("picks") or []
            if len(picks) < 30:
                continue

            # Identify maindeck spells & whether P1P1 md is missing
            p1_picks = [p for p in picks if p["pack"] == 0]
            p1p1 = p1_picks[0] if p1_picks else None
            p1p1_missing_md = bool(p1p1 and p1p1.get("md") is None)

            md_spells: list[dict] = []
            md_fixers = 0
            for p in picks:
                if p.get("md"):
                    cm = lookup.get(p["taken"])
                    if cm["is_fixer"]:
                        md_fixers += 1
                    if not cm["is_land"]:
                        md_spells.append(cm)

            if len(md_spells) < 16:
                continue

            pair_res = infer_main_pair([m["pips"] for m in md_spells])
            if not pair_res:
                continue
            main_pair_code, main_pair_set = pair_res
            pair_counts[main_pair_code] += 1
            n += 1

            # Scale deck counts lightly ONLY when P1P1 md row was omitted by 17Lands
            scale = (len(md_spells) + 0.82) / len(md_spells) if p1p1_missing_md else 1.0

            c12 = c3 = c4 = c5p = crea = noncrea = rem = hyb_on = off_pair_spells = 0
            for cm in md_spells:
                cmc = cm["cmc"]
                if cmc <= 2:
                    c12 += 1
                elif cmc <= 3:
                    c3 += 1
                elif cmc <= 4:
                    c4 += 1
                else:
                    c5p += 1
                if cm["is_creature"]:
                    crea += 1
                else:
                    noncrea += 1
                if cm["is_removal"]:
                    rem += 1
                if is_card_compatible(cm["pips"], main_pair_set):
                    if cm["is_hybrid"]:
                        hyb_on += 1
                else:
                    off_pair_spells += 1

            cmc12_sum += c12 * scale
            cmc3_sum += c3 * scale
            cmc4_sum += c4 * scale
            cmc5p_sum += c5p * scale
            creatures_sum += crea * scale
            noncreatures_sum += noncrea * scale
            removals_sum += rem * scale
            fixers_sum += md_fixers * scale
            hybrid_oncolor_sum += hyb_on * scale
            # True splash: >=1 non-land spell strictly requiring a 3rd color (hybrids castable on-color excluded)
            if off_pair_spells >= 1:
                true_splash_cnt += 1

            # P1P1 play rate (when md is known)
            if p1p1 and p1p1.get("md") is not None:
                md_p1p1_known += 1
                played = bool(p1p1["md"])
                if played:
                    p1p1_md_yes += 1
                p0m = lookup.get(p1p1["taken"])
                if p0m["rarity"] in ("rare", "mythic"):
                    p1p1_rm_n += 1
                    if played:
                        p1p1_rm_yes += 1
                else:
                    p1p1_cu_n += 1
                    if played:
                        p1p1_cu_yes += 1

            # Track seat colors across Pack 1 (P1P1..P1P4 for off-color signal baseline,
            # and full Pack 1 / Pack 2 colors for P2P1/P3P1 bomb check)
            p1p4_pips: list[list[frozenset[str]]] = []
            pack1_pips: list[list[frozenset[str]]] = []
            pack12_pips: list[list[frozenset[str]]] = []

            wheel_good_in_draft = 0

            for p in picks:
                pk, pn = p["pack"], p["pick"]
                taken = p["taken"]
                opts = p.get("options") or []
                cm = lookup.get(taken)
                pick_1b = pn + 1

                # Category pick priorities (only when real choice exists, len(opts) >= 2)
                if len(opts) >= 2:
                    if cm["is_fixer"]:
                        cat_picks["fixers"].append(pick_1b)
                    if not cm["is_land"] and 0 < cm["cmc"] <= 2:
                        cat_picks["twoDrops"].append(pick_1b)
                    if cm["is_removal"]:
                        cat_picks["removals"].append(pick_1b)
                    if cm["rarity"] in ("rare", "mythic") and cm["wr"] >= fmt_mean + 2.0:
                        cat_picks["rares"].append(pick_1b)

                # Pack 1 metrics
                if pk == 0:
                    if pn < 4 and not cm["is_land"]:
                        p1p4_pips.append(cm["pips"])
                    if not cm["is_land"]:
                        pack1_pips.append(cm["pips"])
                        pack12_pips.append(cm["pips"])

                    # Hybrid-aware Lock Curve P1P1..P1P8
                    if 0 <= pn < 8 and not cm["is_land"]:
                        lock_n[pn] += 1
                        if is_card_compatible(cm["pips"], main_pair_set):
                            lock_ok[pn] += 1

                    # Card-Eval Edge (P1P1..P1P8 with real options)
                    if 0 <= pn < 8 and len(opts) >= 2:
                        early_pick_wr_sum += cm["wr"] - fmt_mean
                        early_pick_wr_n += 1

                    # Strictly OFF-COLOR Late Signals (P1P5..P1P8)
                    if 4 <= pn <= 7 and len(opts) >= 2:
                        # Early colors = colors appearing in P1P1..P1P4 mono/hybrid pips
                        early_cols = frozenset(c for pips in p1p4_pips for pip in pips for c in pip)
                        if early_cols:
                            off_sigs = []
                            for o in set(opts):
                                om = lookup.get(o)
                                if om["is_land"] or om["alsa"] is None:
                                    continue
                                if (pick_1b - om["alsa"]) >= 1.5 and om["wr"] >= fmt_mean + 1.5:
                                    # Strictly off-color relative to P1P1..P1P4
                                    if not is_card_compatible(om["pips"], early_cols):
                                        off_sigs.append(o)
                            if off_sigs:
                                off_sig_opps += 1
                                if taken in off_sigs:
                                    off_sig_taken += 1

                    # Pack Depth & Wheels (P1P9..P1P12, 0-indexed 8..11)
                    if 8 <= pn <= 11 and opts:
                        good_opts = [
                            o for o in set(opts)
                            if lookup.get(o)["wr"] >= fmt_mean
                        ]
                        wheel_good_in_draft += len(good_opts)
                        if p.get("md") is not None:
                            wheel_picks_total += 1
                            if p["md"]:
                                wheel_picks_md += 1

                else:
                    if pk == 1 and not cm["is_land"]:
                        pack12_pips.append(cm["pips"])

                    # P2P1 / P3P1 Off-Color Bomb Take & Play Rate
                    if pn == 0 and opts:
                        seat_pips = pack1_pips if pk == 1 else pack12_pips
                        seat_pair = infer_main_pair(seat_pips)
                        if seat_pair:
                            _, seat_set = seat_pair
                            off_bombs = [
                                o for o in set(opts)
                                if not lookup.get(o)["is_land"]
                                and lookup.get(o)["wr"] >= fmt_mean + 4.5
                                and not is_card_compatible(lookup.get(o)["pips"], seat_set)
                            ]
                            if off_bombs:
                                bomb_opps += 1
                                if taken in off_bombs:
                                    bomb_taken += 1
                                    if p.get("md"):
                                        bomb_played += 1

            wheel_playables_sum += wheel_good_in_draft

    if n == 0:
        return {"n": 0}

    has_p1p1 = md_p1p1_known >= 30
    pair_shares = {pair: round(pair_counts[pair] / n * 100.0, 2) for pair in PAIRS}

    return {
        "n": n,
        "p1p1PlayRate": round(p1p1_md_yes / md_p1p1_known * 100.0, 1) if has_p1p1 else None,
        "p1p1RmRate": round(p1p1_rm_yes / max(1, p1p1_rm_n) * 100.0, 1) if has_p1p1 else None,
        "p1p1CuRate": round(p1p1_cu_yes / max(1, p1p1_cu_n) * 100.0, 1) if has_p1p1 else None,
        "trueSplashRate": round(true_splash_cnt / n * 100.0, 1),
        "wheelPlayables": round(wheel_playables_sum / n, 2),
        "wheelMdRate": round(wheel_picks_md / max(1, wheel_picks_total) * 100.0, 1),
        "offColorSignalTakeRate": round(off_sig_taken / max(1, off_sig_opps) * 100.0, 1),
        "earlyPickWrDelta": round(early_pick_wr_sum / max(1, early_pick_wr_n), 2),
        "p2p3BombTakeRate": round(bomb_taken / max(1, bomb_opps) * 100.0, 1) if bomb_opps >= 20 else None,
        "p2p3BombPlayRate": round(bomb_played / max(1, bomb_opps) * 100.0, 1) if bomb_opps >= 20 else None,
        "lockCurveP1P8": [round(lock_ok[i] / max(1, lock_n[i]) * 100.0, 1) for i in range(8)],
        "maindeck": {
            "cmc12": round(cmc12_sum / n, 2),
            "cmc3": round(cmc3_sum / n, 2),
            "cmc4": round(cmc4_sum / n, 2),
            "cmc5p": round(cmc5p_sum / n, 2),
            "creatures": round(creatures_sum / n, 2),
            "nonCreatures": round(noncreatures_sum / n, 2),
            "removals": round(removals_sum / n, 2),
            "fixers": round(fixers_sum / n, 2),
            "hybridOnColor": round(hybrid_oncolor_sum / n, 2),
        },
        "avgPickByCategory": {
            k: round(sum(v) / len(v), 2) if v else None
            for k, v in cat_picks.items()
        },
        "pairShares": pair_shares,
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
    if r.status_code != 200:
        return {}
    return {row["code"]: row for row in r.json()}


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
    parser = argparse.ArgumentParser(description="Build & publish V2 17Lands Draft Format Blueprints.")
    parser.add_argument("--sets", nargs="+", default=DEFAULT_SETS)
    parser.add_argument("--max-top", type=int, default=2500)
    parser.add_argument("--max-outcome", type=int, default=2500)
    args = parser.parse_args()

    print(f"Building V2 hybrid-aware Draft Format Blueprints for {len(args.sets)} sets...")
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
        lookup = CardLookup(set_code, ctx)

        top = analyze_cohort_stream(
            top_path,
            lookup,
            filter_fn=lambda d: True,
            max_drafts=args.max_top,
        )
        avg = analyze_cohort_stream(
            outcome_path,
            lookup,
            filter_fn=lambda d: d.get("user_wr") is not None and 0 < float(d["user_wr"]) < 0.55,
            max_drafts=args.max_outcome,
        )

        # Compute clean Top vs Field pick edges
        priority_shifts = {}
        for cat in ("fixers", "twoDrops", "removals", "rares"):
            tv = top["avgPickByCategory"].get(cat)
            av = avg["avgPickByCategory"].get(cat)
            # Negative = Top takes this category EARLIER than Average players
            priority_shifts[cat] = round(tv - av, 2) if (tv is not None and av is not None) else None

        pair_over_index = []
        for pair in PAIRS:
            ts = top["pairShares"].get(pair, 0.0)
            as_ = avg["pairShares"].get(pair, 0.0)
            pair_over_index.append({
                "pair": pair,
                "topShare": ts,
                "avgShare": as_,
                "delta": round(ts - as_, 1),
            })
        pair_over_index.sort(key=lambda x: x["delta"], reverse=True)

        metrics = {
            "version": 2,
            "formatMeanWr": round(ctx.format_mean, 2),
            "top": {
                "n": top["n"],
                "trueSplashRate": top["trueSplashRate"],
                "wheelPlayables": top["wheelPlayables"],
                "wheelMdRate": top["wheelMdRate"],
                "offColorSignalTakeRate": top["offColorSignalTakeRate"],
                "p1p1PlayRate": top["p1p1PlayRate"],
                "p1p1RmRate": top["p1p1RmRate"],
                "p1p1CuRate": top["p1p1CuRate"],
                "p2p3BombTakeRate": top["p2p3BombTakeRate"],
                "p2p3BombPlayRate": top["p2p3BombPlayRate"],
                "lockCurveP1P8": top["lockCurveP1P8"],
                "maindeck": top["maindeck"],
            },
            "avg": {
                "n": avg["n"],
                "trueSplashRate": avg["trueSplashRate"],
                "wheelPlayables": avg["wheelPlayables"],
                "wheelMdRate": avg["wheelMdRate"],
                "offColorSignalTakeRate": avg["offColorSignalTakeRate"],
                "p1p1PlayRate": avg["p1p1PlayRate"],
                "lockCurveP1P8": avg["lockCurveP1P8"],
                "maindeck": avg["maindeck"],
            },
            "edges": {
                "cardEvalWrDelta": round(top["earlyPickWrDelta"] - avg["earlyPickWrDelta"], 2),
                "offColorSignalDelta": round(top["offColorSignalTakeRate"] - avg["offColorSignalTakeRate"], 1),
                "p2p3BombTakeDelta": (
                    round(top["p2p3BombTakeRate"] - avg["p2p3BombTakeRate"], 1)
                    if (top["p2p3BombTakeRate"] is not None and avg["p2p3BombTakeRate"] is not None)
                    else None
                ),
                "priorityShifts": priority_shifts,
            },
            "pairOverIndex": pair_over_index,
        }

        smeta = sets_meta.get(set_code, {})
        row = {
            "set_code": set_code,
            "format": "PremierDraft",
            "set_name": smeta.get("name") or set_code,
            "release_date": smeta.get("start_date"),
            "dataset_updated_at": info.get("last_updated"),
            "total_drafts": top["n"] + avg["n"],
            "top_drafts": top["n"],
            "avg_drafts": avg["n"],
            "metrics": metrics,
        }
        rows_to_publish.append(row)

        md = top["maindeck"]
        ed = metrics["edges"]
        print(
            f"  {set_code:4s} ({time.time()-t0:4.1f}s) | top={top['n']} avg={avg['n']} | "
            f"CMC<=2={md['cmc12']:.2f} Crea={md['creatures']:.1f} Rem={md['removals']:.2f} Fix={md['fixers']:.2f} | "
            f"TrueSplash={top['trueSplashRate']:.1f}% (Hyb={md['hybridOnColor']:.1f}) | "
            f"Wheel={top['wheelPlayables']:.2f} ({top['wheelMdRate']:.0f}% md) | "
            f"OffSig={top['offColorSignalTakeRate']:.1f}% ({ed['offColorSignalDelta']:+.1f}) | "
            f"EvalEdge={ed['cardEvalWrDelta']:+.2f} | BombTake={top['p2p3BombTakeRate']}% | "
            f"LockP8={top['lockCurveP1P8'][-1]:.1f}%"
        )

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    json_path = ARTIFACTS_DIR / "draft_format_blueprints.json"
    json_path.write_text(json.dumps(rows_to_publish, indent=2), encoding="utf-8")
    print(f"\nSaved {len(rows_to_publish)} V2 format blueprints to {json_path}")

    try_supabase_upsert(rows_to_publish)


if __name__ == "__main__":
    main()
