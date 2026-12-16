"""Set context loader (from Supabase) and pure deterministic feature extractor.

Computes the Soft-Lock 10-pair seat distribution and 12 clean, set-normalized,
interpretable MTG Limited features for every candidate card in a draft booster.
Designed to be mirrored 1-for-1 in pure TypeScript inside the future Electron
live assistant (verified via `artifacts/parity_fixtures.json`).
"""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import requests
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = REPO_ROOT / "backend" / "tmp" / "draft_training"
load_dotenv(REPO_ROOT / ".env")

SUPABASE_URL = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY") or os.getenv("VITE_SUPABASE_KEY")

PAIRS = ["WU", "WB", "WR", "WG", "UB", "UR", "UG", "BR", "BG", "RG"]
PAIR_SETS = [frozenset(p) for p in PAIRS]
WUBRG = frozenset("WUBRG")

# 4 interpretable draft phases (0-indexed overall pick 0..41)
PHASES = [
    ("P1P1-P1P4", 0, 3),    # Openers & Flexibility
    ("P1P5-P1P10", 4, 9),   # Signals & Soft-Lock
    ("P1P11-P2P6", 10, 19), # Commitment & Synergy
    ("P2P7-P3P14", 20, 44), # Curve, Removal, Fixing & Completion
]
PHASE_NAMES = [p[0] for p in PHASES]

FEATURE_NAMES = [
    "wr_global",      # (global GIH WR - format_mean) / 5.0
    "wr_in_seat",     # (expected WR inside plausible pairs - format_mean) / 5.0
    "on_color_fit",   # compatibility with current Soft-Lock pair distribution [0..1]
    "equity_match",   # on_color_fit * pool_strength (scales commitment by seat quality!)
    "is_gold",        # 1.0 for 2+ color spells (measures gold-card commitment tax)
    "is_land",        # 1.0 for any land (cleanly separates lands from colored spells)
    "is_fixing",      # mana fixer / multi-color land compatible with seat
    "synergy_pool",   # avg positive lift_score - 1 with top-3 compatible pool cards
    "curve_need",     # marginal curve deficit vs trophy target curve (CMC 1-2, 3, 4, 5+)
    "creature_need",  # marginal creature balance need (stronger in Pack 2-3)
    "removal_need",   # removal value with diminishing returns as pool removals grow
    "late_signal",    # max(0, (pick_1based - alsa) / 3) on strong cards (Pack 1-2)
]
N_FEATURES = len(FEATURE_NAMES)

# Default target spell curve & creature counts for a 23-spell BO1 Limited deck
TARGET_CURVE = {0: 7.5, 1: 5.5, 2: 4.5, 3: 3.5}  # buckets: <=2, 3, 4, 5+
TARGET_CREATURES = 15.0
SEAT_SOFTMAX_TAU = 6.0

PIP_RE = re.compile(r"\{([WUBRG])\}")


def phase_of_pick(pack: int, pick: int, pack_size: int = 14) -> int:
    overall = pack * pack_size + pick
    for i, (_, lo, hi) in enumerate(PHASES):
        if lo <= overall <= hi:
            return i
    return len(PHASES) - 1


def _canonical_pair(raw: str) -> str | None:
    cols = sorted(set(c for c in (raw or "").upper() if c in WUBRG), key="WUBRG".index)
    if len(cols) == 2:
        key = "".join(cols)
        if key in PAIRS:
            return key
    return None


def _extract_colors(raw: str | None) -> list[str]:
    if not raw:
        return []
    return sorted(set(c for c in raw.upper() if c in WUBRG), key="WUBRG".index)


def _max_single_color_pips(card_cost: str | None) -> int:
    if not card_cost:
        return 1
    counts: dict[str, int] = {}
    for m in PIP_RE.findall(card_cost.upper()):
        counts[m] = counts.get(m, 0) + 1
    return max(counts.values()) if counts else 0


def _cmc_bucket(cmc: float) -> int:
    if cmc <= 2:
        return 0
    if cmc <= 3:
        return 1
    if cmc <= 4:
        return 2
    return 3


def _supabase_get(table: str, query: str) -> list[dict]:
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError("Missing SUPABASE_URL / SUPABASE_KEY in .env")
    headers = {"apikey": SUPABASE_KEY, "Authorization": f"Bearer {SUPABASE_KEY}"}
    rows: list[dict] = []
    start = 0
    while True:
        r = requests.get(
            f"{SUPABASE_URL}/rest/v1/{table}?{query}",
            headers={**headers, "Range": f"{start}-{start + 999}"},
            timeout=60,
        )
        r.raise_for_status()
        page = r.json()
        rows.extend(page)
        if len(page) < 1000:
            return rows
        start += 1000


@dataclass
class CardInfo:
    name: str
    colors: tuple[str, ...]
    color_set: frozenset[str]
    rarity: str
    cmc: float
    cmc_bucket: int
    is_land: bool
    is_creature: bool
    is_removal: bool
    is_fixer: bool
    produced: frozenset[str]
    max_pips: int
    wr_global: float          # fallback = format_mean - 3.0 if missing
    alsa: float | None
    pair_wr: dict[str, float] # shrunk WR per canonical pair
    pair_compat: np.ndarray   # shape (10,), 1.0 = on-color, 0.35 = 1-color splashable, 0.0 = off
    color_flex: float         # fraction of 10 pairs cleanly compatible


class SetContext:
    """All Supabase metadata for one set (PremierDraft), pre-indexed for fast extraction."""

    def __init__(self, set_code: str, raw: dict):
        self.set_code = set_code
        self.format_mean: float = float(raw["format_mean"])
        self.pair_baseline: dict[str, float] = raw["pair_baseline"]
        self.synergy: dict[str, dict[str, float]] = raw["synergy"]
        self.cards: dict[str, CardInfo] = {}

        for name, c in raw["cards"].items():
            cols = tuple(c["colors"])
            cset = frozenset(cols)
            prod = frozenset(c["produced"])
            is_land = bool(c["is_land"])
            is_fixer = bool(c["is_fixer"])
            max_pips = int(c["max_pips"])

            compat = np.zeros(10, dtype=np.float64)
            clean_pairs = 0
            for pi, pset in enumerate(PAIR_SETS):
                if is_land and is_fixer:
                    # Dual/fixing land: valuable when it produces >=2 colors or overlaps pair
                    overlap = len(prod & pset)
                    if len(prod) >= 4:
                        compat[pi] = 0.85
                        clean_pairs += 1
                    elif overlap >= 2:
                        compat[pi] = 1.0
                        clean_pairs += 1
                    elif overlap == 1:
                        compat[pi] = 0.45
                elif len(cset) == 0:
                    compat[pi] = 1.0
                    clean_pairs += 1
                elif cset.issubset(pset):
                    compat[pi] = 1.0
                    clean_pairs += 1
                elif len(cset - pset) == 1 and max_pips <= 1:
                    # Single-pip card 1 color off = plausible splash
                    compat[pi] = 0.25

            self.cards[name] = CardInfo(
                name=name,
                colors=cols,
                color_set=cset,
                rarity=c["rarity"],
                cmc=float(c["cmc"]),
                cmc_bucket=_cmc_bucket(float(c["cmc"])),
                is_land=is_land,
                is_creature=bool(c["is_creature"]),
                is_removal=bool(c["is_removal"]),
                is_fixer=is_fixer,
                produced=prod,
                max_pips=max_pips,
                wr_global=float(c["wr_global"]),
                alsa=float(c["alsa"]) if c["alsa"] is not None else None,
                pair_wr=c["pair_wr"],
                pair_compat=compat,
                # Non-land color flexibility only (lands handled separately via is_fixing)
                color_flex=0.0 if is_land else (0.5 if len(cset) == 0 else clean_pairs / 10.0),
            )

    def get_card(self, name: str) -> CardInfo:
        info = self.cards.get(name)
        if info is not None:
            return info
        # Graceful fallback for unknown/bonus card
        return CardInfo(
            name=name,
            colors=(),
            color_set=frozenset(),
            rarity="common",
            cmc=3.0,
            cmc_bucket=1,
            is_land=False,
            is_creature=False,
            is_removal=False,
            is_fixer=False,
            produced=frozenset(),
            max_pips=1,
            wr_global=self.format_mean - 3.0,
            alsa=None,
            pair_wr={},
            pair_compat=np.ones(10, dtype=np.float64),
            color_flex=0.4,
        )


def load_set_context(set_code: str, force_refresh: bool = False) -> SetContext:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = CACHE_DIR / f"set_ctx_{set_code}.json"
    if not force_refresh and cache_path.exists():
        return SetContext(set_code, json.loads(cache_path.read_text(encoding="utf-8")))

    print(f"  [supabase] loading context for {set_code} (PremierDraft)...")
    card_list = _supabase_get(
        "card_list",
        f"set_code=eq.{set_code}&select=card_name,colors,rarity,card_cmc,card_type,card_cost,"
        f"is_removal,is_mana_producer,produced_colours,support_tags",
    )
    arch_rows = _supabase_get(
        "archetype_stats",
        f"set_code=eq.{set_code}&format=eq.PremierDraft&select=archetype_name,colors,win_rate,games_count",
    )
    card_stats = _supabase_get(
        "card_stats",
        f"set_code=eq.{set_code}&format=eq.PremierDraft&select=card_name,filter_context,gih_wr,alsa,img_count,colors,rarity",
    )
    syn_rows = _supabase_get(
        "synergy_scores",
        f"set_code=eq.{set_code}&format=eq.PremierDraft&lift_score=gte.1.15&select=card_a,card_b,lift_score",
    )

    # Format mean WR
    all_decks = next((a for a in arch_rows if a.get("archetype_name") == "All Decks"), None)
    format_mean = float(all_decks["win_rate"]) if all_decks and all_decks.get("win_rate") else 55.0

    pair_baseline: dict[str, float] = {}
    for a in arch_rows:
        if "Splash" in (a.get("colors") or ""):
            continue
        pair = _canonical_pair(a.get("colors") or "")
        if pair and a.get("win_rate"):
            pair_baseline[pair] = float(a["win_rate"])

    # Index card_stats by card_name -> Global + per-pair shrunk WR
    global_wr: dict[str, float] = {}
    global_alsa: dict[str, float] = {}
    fallback_meta: dict[str, tuple[list[str], str]] = {}
    raw_pair_stats: dict[str, dict[str, tuple[float, int]]] = {}

    for r in card_stats:
        name = r.get("card_name")
        if not name:
            continue
        ctx = r.get("filter_context") or ""
        wr = float(r["gih_wr"]) if r.get("gih_wr") is not None else None
        alsa = float(r["alsa"]) if r.get("alsa") is not None else None
        games = int(r.get("img_count") or 0)

        if ctx == "Global":
            if wr is not None and wr > 0:
                global_wr[name] = wr
            if alsa is not None and alsa > 0:
                global_alsa[name] = alsa
            fallback_meta[name] = (_extract_colors(r.get("colors")), (r.get("rarity") or "common").lower())
        else:
            pair = _canonical_pair(ctx)
            if pair and wr is not None and wr > 0 and games >= 40:
                raw_pair_stats.setdefault(name, {})[pair] = (wr, games)

    # Build cards dictionary
    cards_out: dict[str, dict] = {}
    meta_by_name = {c["card_name"]: c for c in card_list if c.get("card_name")}
    all_names = set(meta_by_name.keys()) | set(global_wr.keys())

    SHRINK_K = 400.0
    for name in all_names:
        m = meta_by_name.get(name, {})
        fb_cols, fb_rar = fallback_meta.get(name, ([], "common"))
        cols = _extract_colors(m.get("colors")) or fb_cols
        rar = (m.get("rarity") or fb_rar or "common").lower()
        ctype = (m.get("card_type") or "").lower()
        is_land = "land" in ctype
        is_creature = "creature" in ctype
        is_removal = bool(m.get("is_removal"))
        prod = _extract_colors(m.get("produced_colours"))
        sup_tags = m.get("support_tags") or []
        is_fixer = (
            (bool(m.get("is_mana_producer")) and len(prod) >= 2)
            or ("land_search" in sup_tags)
        )
        cmc = float(m.get("card_cmc") or 0.0)
        max_pips = _max_single_color_pips(m.get("card_cost"))
        gwr = global_wr.get(name, format_mean - 3.0)

        # Empirical-Bayes shrinkage of per-pair WR toward global WR
        p_wr: dict[str, float] = {}
        for pair, (wr_p, n_p) in raw_pair_stats.get(name, {}).items():
            alpha = n_p / (n_p + SHRINK_K)
            p_wr[pair] = round(alpha * wr_p + (1.0 - alpha) * gwr, 3)

        cards_out[name] = {
            "colors": cols,
            "rarity": rar,
            "cmc": cmc,
            "is_land": is_land,
            "is_creature": is_creature,
            "is_removal": is_removal,
            "is_fixer": is_fixer,
            "produced": prod,
            "max_pips": max_pips,
            "wr_global": round(gwr, 3),
            "alsa": round(global_alsa[name], 3) if name in global_alsa else None,
            "pair_wr": p_wr,
        }

    # Symmetric synergy map (store positive lift > 1.15)
    synergy: dict[str, dict[str, float]] = {}
    for s in syn_rows:
        a, b = s.get("card_a"), s.get("card_b")
        lift = float(s.get("lift_score") or 1.0)
        if not a or not b or lift <= 1.15:
            continue
        synergy.setdefault(a, {})[b] = round(lift, 3)
        synergy.setdefault(b, {})[a] = round(lift, 3)

    payload = {
        "set_code": set_code,
        "format_mean": round(format_mean, 3),
        "pair_baseline": pair_baseline,
        "cards": cards_out,
        "synergy": synergy,
    }
    cache_path.write_text(json.dumps(payload), encoding="utf-8")
    return SetContext(set_code, payload)


class PoolState:
    """Incremental seat state maintained during a draft (tracks per-pair curve/creatures/removals)."""

    def __init__(self, ctx: SetContext):
        self.ctx = ctx
        self.cards: list[CardInfo] = []
        self.pair_equity = np.zeros(10, dtype=np.float64)
        # Per-pair playable counts so abandoned off-color P1 picks never distort curve/removal needs
        self.pair_curve = np.zeros((10, 4), dtype=np.float64)
        self.pair_creatures = np.zeros(10, dtype=np.float64)
        self.pair_spells = np.zeros(10, dtype=np.float64)
        self.pair_removals = np.zeros(10, dtype=np.float64)
        self.fixer_count = 0

    def add(self, card_name: str) -> None:
        c = self.ctx.get_card(card_name)
        self.cards.append(c)
        # Card quality above replacement (~format_mean - 4.0)
        quality = max(0.5, c.wr_global - (self.ctx.format_mean - 4.0))
        scale = 0.65 if c.is_land else 1.0
        self.pair_equity += c.pair_compat * (quality * scale)

        if not c.is_land:
            # Count cleanly playable spells (>= 0.8 compat) per color pair
            playable = (c.pair_compat >= 0.8).astype(np.float64)
            self.pair_spells += playable
            self.pair_curve[:, c.cmc_bucket] += playable
            if c.is_creature:
                self.pair_creatures += playable
            if c.is_removal:
                self.pair_removals += playable
        if c.is_fixer:
            self.fixer_count += 1

    def seat_weights(self) -> tuple[np.ndarray, float]:
        """Return (softmax weights over 10 pairs, pool_strength in [0..1])."""
        if not self.cards:
            return np.full(10, 0.1, dtype=np.float64), 0.0
        max_eq = float(self.pair_equity.max())
        shifted = (self.pair_equity - max_eq) / SEAT_SOFTMAX_TAU
        ex = np.exp(shifted)
        weights = ex / ex.sum()
        # Saturates smoothly around ~35 pts of quality-above-replacement (~5-6 strong on-color cards)
        pool_strength = min(1.0, max_eq / 35.0)
        return weights, pool_strength


def extract_pack_features(
    ctx: SetContext,
    pool: PoolState,
    options: list[str],
    pack: int,
    pick: int,
) -> np.ndarray:
    """Compute shape (len(options), N_FEATURES) matrix for one booster decision."""
    weights, pool_strength = pool.seat_weights()
    n_opt = len(options)
    feats = np.zeros((n_opt, N_FEATURES), dtype=np.float64)

    mean_wr = ctx.format_mean
    pick_1based = pick + 1
    draft_progress = min(1.0, (pack * 14 + pick) / 36.0)

    # Seat-weighted playable curve / creature / removal counts (only cards that fit our seat!)
    seat_curve = weights @ pool.pair_curve        # shape (4,)
    seat_spells = float(np.dot(weights, pool.pair_spells))
    seat_creatures = float(np.dot(weights, pool.pair_creatures))
    seat_removals = float(np.dot(weights, pool.pair_removals))

    # Pre-identify pool cards that are plausible in our seat (top-3 pairs) for synergy lookup
    top_pair_indices = np.argsort(weights)[-3:]
    syn_pool_names = [
        pc.name for pc in pool.cards
        if pc.pair_compat[top_pair_indices].max() >= 0.45
    ]

    for i, name in enumerate(options):
        c = ctx.get_card(name)

        # 0. Raw Global WR (standardized)
        wr_global = (c.wr_global - mean_wr) / 5.0

        # 1. Expected WR in current seat (weighted over the 10 pairs)
        if c.pair_wr:
            exp_wr = 0.0
            for pi, pair in enumerate(PAIRS):
                exp_wr += weights[pi] * c.pair_wr.get(pair, c.wr_global)
        else:
            exp_wr = c.wr_global
        wr_in_seat = (exp_wr - mean_wr) / 5.0

        # 2. On-color compatibility with current Soft-Lock seat distribution
        raw_fit = float(np.dot(weights, c.pair_compat))
        if c.is_land and not c.is_fixer:
            on_color_fit = 0.25 * raw_fit
        elif not c.is_land and len(c.color_set) == 0:
            on_color_fit = 0.75
        else:
            on_color_fit = raw_fit

        # 3. Equity match (scales color commitment smoothly by seat strength)
        equity_match = on_color_fit * pool_strength

        # 4. Gold / multicolor spell indicator (2+ colors)
        is_gold = 1.0 if (not c.is_land and len(c.color_set) >= 2) else 0.0

        # 5. Land indicator (separates non-spell lands cleanly from spells)
        is_land = 1.0 if c.is_land else 0.0

        # 6. Fixing bonus (boosted when compatible with seat)
        is_fixing = (0.4 + 0.6 * raw_fit) if c.is_fixer else 0.0

        # 7. Synergy lift with compatible cards already in pool (top-3 positive lifts)
        syn_val = 0.0
        if syn_pool_names:
            c_syn = ctx.synergy.get(c.name)
            if c_syn:
                lifts = [c_syn[pn] - 1.0 for pn in syn_pool_names if pn in c_syn]
                if lifts:
                    lifts.sort(reverse=True)
                    top_lifts = lifts[:3]
                    syn_val = min(1.5, sum(top_lifts) / len(top_lifts))

        # 8. Curve need (only on-color non-land spells vs seat playable curve)
        if not c.is_land and on_color_fit >= 0.4:
            target_b = TARGET_CURVE[c.cmc_bucket]
            expected_now = target_b * max(0.25, draft_progress)
            deficit = (expected_now - seat_curve[c.cmc_bucket]) / max(1.0, target_b)
            curve_need = max(-1.0, min(1.0, deficit)) * (0.25 + 0.75 * draft_progress)
        else:
            curve_need = 0.0

        # 9. Creature need (on-color spells only, Pack 2-3)
        if not c.is_land and on_color_fit >= 0.4 and seat_spells >= 4.0:
            target_ratio = TARGET_CREATURES / 23.0
            cur_ratio = seat_creatures / seat_spells
            gap = target_ratio - cur_ratio  # positive = need creatures
            creature_need = (gap if c.is_creature else -gap) * 2.0 * draft_progress
            creature_need = max(-1.0, min(1.0, creature_need))
        else:
            creature_need = 0.0

        # 10. Removal need (diminishing returns based on seat playable removals)
        removal_need = max(0.0, 1.0 - seat_removals / 5.0) if c.is_removal else 0.0

        # 11. Late table signal (Pack 1 & early Pack 2: strong card seen noticeably past ALSA)
        late_signal = 0.0
        if (
            (pack == 0 or (pack == 1 and pick <= 5))
            and c.alsa is not None
            and c.wr_global >= mean_wr + 1.0
        ):
            late = pick_1based - c.alsa
            if late > 0.5:
                late_signal = min(2.0, late / 3.0)

        feats[i, 0] = wr_global
        feats[i, 1] = wr_in_seat
        feats[i, 2] = on_color_fit
        feats[i, 3] = equity_match
        feats[i, 4] = is_gold
        feats[i, 5] = is_land
        feats[i, 6] = is_fixing
        feats[i, 7] = syn_val
        feats[i, 8] = curve_need
        feats[i, 9] = creature_need
        feats[i, 10] = removal_need
        feats[i, 11] = late_signal

    return feats
