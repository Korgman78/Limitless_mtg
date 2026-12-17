"""Set context loader (from Supabase) and pure deterministic V2 feature extractor.

Computes the Soft-Lock 10-pair seat distribution (tau=3.0), exact Hybrid Mana
castability, causal Pack-1 table color openness, and 18 pruned, set-normalized,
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
WUBRG_LIST = ["W", "U", "B", "R", "G"]
WUBRG_IDX = {c: i for i, c in enumerate(WUBRG_LIST)}

# 4 interpretable draft phases (0-indexed overall pick 0..44)
PHASES = [
    ("P1P1-P1P4", 0, 3),    # Openers & Flexibility
    ("P1P5-P1P10", 4, 9),   # Signals & Soft-Lock
    ("P1P11-P2P6", 10, 19), # Commitment & Synergy
    ("P2P7-P3P14", 20, 44), # Curve, Removal, Fixing & Completion
]
PHASE_NAMES = [p[0] for p in PHASES]

# 18 pruned, empirically validated V2 features (6-set LOSO drop-one verified)
FEATURE_NAMES = [
    "wr_global",          # 0: (global GIH WR - format_mean) / 5.0
    "wr_in_seat",         # 1: (expected WR inside Soft-Lock pairs - format_mean) / 5.0
    "wr_trap",            # 2: min(0, wr_global + 0.4) — steep floor penalty for D/F trap cards
    "on_color_fit",       # 3: Soft-Lock compatibility [0..1] (with exact hybrid mana!)
    "equity_match",       # 4: on_color_fit * pool_strength (commitment scales with pool quality)
    "color_flex",         # 5: fraction of 10 pairs cleanly castable (1.0 colorless, 0.7 hybrid, 0.4 mono, 0.1 gold)
    "is_gold",            # 6: 1.0 for rigid (non-hybrid) 2+ color spells
    "is_land",            # 7: 1.0 for any land
    "is_fixing",          # 8: mana fixer / dual land weighted by seat compatibility
    "fixing_splash_need", # 9: extra fixing value scaled by pool splash / multi-pip pressure
    "synergy_pool",       # 10: log1p(sum of top-5 positive lift_score - 1 with seat-compatible pool)
    "curve_need",         # 11: marginal curve deficit vs trophy target curve (CMC <=2, 3, 4, 5+)
    "removal_need",       # 12: diminishing-returns removal need
    "playables_pressure", # 13: Pack 2-3 on-color playable shortfall vs 22-spell target
    "duplicate_pen",      # 14: diminishing returns for already-owned copies of same spell
    "table_openness",     # 15: causal Pack-1 color openness tracked from prior boosters seen
    "wheel_scarcity",     # 16: smooth EV-safe ALSA scarcity (0 for trap cards <= -2.0 pts WR)
    "wheel_x_wr",         # 17: wheel_scarcity * max(0, wr_global + 0.3) — high-WR wheel urgency
]
N_FEATURES = len(FEATURE_NAMES)

# Default target spell curve for a 23-spell BO1 Limited deck
TARGET_CURVE = {0: 7.5, 1: 5.5, 2: 4.5, 3: 3.5}  # buckets: <=2, 3, 4, 5+
TARGET_CREATURES = 15.0
SEAT_SOFTMAX_TAU = 3.0  # Tuned on 6-set LOSO (sharper Soft-Lock than V1's 6.0)
POOL_STRENGTH_SAT = 35.0

PIP_RE = re.compile(r"\{([WUBRG])\}")
PIP_TOK_RE = re.compile(r"\{([^}]+)\}")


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


def parse_mana_pips(mana_cost: str | None, fallback_colors: tuple[str, ...]) -> list[frozenset[str]]:
    """Parse front-face colored/hybrid mana pips; ignores generic/2-brid/Phyrexian optional color pips."""
    if mana_cost:
        front = mana_cost.split("//")[0]
        pips: list[frozenset[str]] = []
        for tok in PIP_TOK_RE.findall(front):
            parts = [p.strip().upper() for p in tok.split("/")]
            cols = frozenset(p for p in parts if p in WUBRG)
            if not cols:
                continue
            if "/" in tok and any(p.isdigit() or p == "P" for p in parts):
                continue
            pips.append(cols)
        return pips
    return [frozenset([c]) for c in fallback_colors if c in WUBRG]


def min_missing_colors(pips: list[frozenset[str]], allowed: frozenset[str]) -> tuple[int, int]:
    """Return (min_extra_colors_needed, pips_requiring_extra_colors) given `allowed` color pair."""
    missing_pips = [pip for pip in pips if not (pip & allowed)]
    if not missing_pips:
        return 0, 0
    for c in WUBRG:
        if c not in allowed and all(c in pip for pip in missing_pips):
            return 1, len(missing_pips)
    return 2, len(missing_pips)


def _cmc_bucket(cmc: float) -> int:
    if cmc <= 2:
        return 0
    if cmc <= 3:
        return 1
    if cmc <= 4:
        return 2
    return 3


def _smoothstep(x: float, lo: float, hi: float) -> float:
    if x <= lo:
        return 0.0
    if x >= hi:
        return 1.0
    t = (x - lo) / (hi - lo)
    return t * t * (3.0 - 2.0 * t)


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
    is_hybrid: bool
    rarity: str
    is_rm: bool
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
    pair_wr_arr: np.ndarray   # shape (10,) shrunk WR aligned with PAIRS
    pair_compat: np.ndarray   # shape (10,), 1.0 = clean on-color/hybrid, 0.25 = 1-color 1-pip splash, 0.0 = off
    pair_clean: np.ndarray    # shape (10,), 1.0 = cleanly castable without splash
    color_flex: float         # fraction of 10 pairs cleanly castable [0..1]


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
            card_cost = c.get("card_cost") or ""
            pips = parse_mana_pips(card_cost, cols)
            is_hybrid = "/" in card_cost and any(len(p) >= 2 for p in pips)
            max_pips = int(c["max_pips"])
            gwr = float(c["wr_global"])
            rar = (c["rarity"] or "common").lower()
            pwr_map = c.get("pair_wr") or {}
            pwr_arr = np.array([float(pwr_map.get(p, gwr)) for p in PAIRS], dtype=np.float64)

            compat = np.zeros(10, dtype=np.float64)
            p_clean = np.zeros(10, dtype=np.float64)
            clean_pairs = 0
            for pi, pset in enumerate(PAIR_SETS):
                if is_land and is_fixer:
                    overlap = len(prod & pset)
                    if len(prod) >= 4:
                        compat[pi] = 0.85
                        p_clean[pi] = 0.85
                        clean_pairs += 1
                    elif overlap >= 2:
                        compat[pi] = 1.0
                        p_clean[pi] = 1.0
                        clean_pairs += 1
                    elif overlap == 1:
                        compat[pi] = 0.45
                        p_clean[pi] = 0.45
                elif is_land:
                    if len(cset) == 0 or cset.issubset(pset):
                        compat[pi] = 1.0
                else:
                    if not pips:
                        compat[pi] = 1.0
                        p_clean[pi] = 1.0
                        clean_pairs += 1
                    else:
                        n_miss, n_miss_pips = min_missing_colors(pips, pset)
                        if n_miss == 0:
                            compat[pi] = 1.0
                            p_clean[pi] = 1.0
                            clean_pairs += 1
                        elif n_miss == 1 and n_miss_pips == 1:
                            compat[pi] = 0.25

            self.cards[name] = CardInfo(
                name=name,
                colors=cols,
                color_set=cset,
                is_hybrid=is_hybrid,
                rarity=rar,
                is_rm=rar in ("rare", "mythic"),
                cmc=float(c["cmc"]),
                cmc_bucket=_cmc_bucket(float(c["cmc"])),
                is_land=is_land,
                is_creature=bool(c["is_creature"]),
                is_removal=bool(c["is_removal"]),
                is_fixer=is_fixer,
                produced=prod,
                max_pips=max_pips,
                wr_global=gwr,
                alsa=float(c["alsa"]) if c["alsa"] is not None else None,
                pair_wr=pwr_map,
                pair_wr_arr=pwr_arr,
                pair_compat=compat,
                pair_clean=p_clean,
                color_flex=0.0 if is_land else (clean_pairs / 10.0),
            )

        self._fallback = CardInfo(
            name="__unknown__",
            colors=(),
            color_set=frozenset(),
            is_hybrid=False,
            rarity="common",
            is_rm=False,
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
            pair_wr_arr=np.full(10, self.format_mean - 3.0, dtype=np.float64),
            pair_compat=np.ones(10, dtype=np.float64),
            pair_clean=np.ones(10, dtype=np.float64),
            color_flex=0.5,
        )

    def get_card(self, name: str) -> CardInfo:
        info = self.cards.get(name)
        if info is not None:
            return info
        return self._fallback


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

    all_decks = next((a for a in arch_rows if a.get("archetype_name") == "All Decks"), None)
    format_mean = float(all_decks["win_rate"]) if all_decks and all_decks.get("win_rate") else 55.0

    pair_baseline: dict[str, float] = {}
    for a in arch_rows:
        if "Splash" in (a.get("colors") or ""):
            continue
        pair = _canonical_pair(a.get("colors") or "")
        if pair and a.get("win_rate"):
            pair_baseline[pair] = float(a["win_rate"])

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
        card_cost = m.get("card_cost") or ""
        max_pips = _max_single_color_pips(card_cost)
        gwr = global_wr.get(name, format_mean - 3.0)

        p_wr: dict[str, float] = {}
        for pair, (wr_p, n_p) in raw_pair_stats.get(name, {}).items():
            alpha = n_p / (n_p + SHRINK_K)
            p_wr[pair] = round(alpha * wr_p + (1.0 - alpha) * gwr, 3)

        cards_out[name] = {
            "colors": cols,
            "card_cost": card_cost,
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
    """Incremental seat state maintained during a draft (tracks seat equity, curve, removals & P1 table openness)."""

    def __init__(self, ctx: SetContext, tau: float = SEAT_SOFTMAX_TAU):
        self.ctx = ctx
        self.tau = tau
        self.cards: list[CardInfo] = []
        self.card_counts: dict[str, int] = {}
        self.pair_equity = np.zeros(10, dtype=np.float64)
        self.pair_curve = np.zeros((10, 4), dtype=np.float64)
        self.pair_creatures = np.zeros(10, dtype=np.float64)
        self.pair_spells = np.zeros(10, dtype=np.float64)
        self.pair_removals = np.zeros(10, dtype=np.float64)
        self.fixer_count = 0
        self.splash_pressure = 0.0
        # Causal Pack-1 table color openness [W, U, B, R, G]
        self.color_openness = np.zeros(5, dtype=np.float64)
        self.p1_packs_seen = 0

    def observe_pack(self, options: list[str], pack: int, pick: int) -> None:
        """Update causal Pack-1 color openness BEFORE selecting a card from the current booster."""
        if pack != 0 or pick < 2 or pick > 10:
            return
        self.p1_packs_seen += 1
        pick_1b = pick + 1
        mean_wr = self.ctx.format_mean
        self.color_openness *= 0.88
        for name in options:
            c = self.ctx.get_card(name)
            if c.is_land or not c.colors:
                continue
            wr_edge = c.wr_global - mean_wr
            late = (pick_1b - c.alsa) if c.alsa is not None else 0.0
            if wr_edge >= 1.0 or (wr_edge >= 0.0 and late >= 1.5):
                sig = max(0.0, wr_edge / 3.0) * (1.0 + max(0.0, late / 3.0))
                per_col = sig / len(c.colors)
                for col in c.colors:
                    if col in WUBRG_IDX:
                        self.color_openness[WUBRG_IDX[col]] += per_col

    def add(self, card_name: str) -> None:
        c = self.ctx.get_card(card_name)
        self.cards.append(c)
        self.card_counts[card_name] = self.card_counts.get(card_name, 0) + 1
        # Always accumulate card-intrinsic wr_global (never pair_wr, avoiding phantom-color bias)
        quality = max(0.5, c.wr_global - (self.ctx.format_mean - 4.0))
        scale = 0.65 if c.is_land else 1.0
        self.pair_equity += c.pair_compat * (quality * scale)

        if not c.is_land:
            playable = (c.pair_clean >= 0.8).astype(np.float64)
            self.pair_spells += playable
            self.pair_curve[:, c.cmc_bucket] += playable
            if c.is_creature:
                self.pair_creatures += playable
            if c.is_removal:
                self.pair_removals += playable
            if c.wr_global >= self.ctx.format_mean + 2.0 and len(c.color_set) >= 2:
                self.splash_pressure += 1.0
            elif c.max_pips >= 2 and c.wr_global >= self.ctx.format_mean + 1.0:
                self.splash_pressure += 0.35
        if c.is_fixer:
            self.fixer_count += 1

    def seat_weights(self) -> tuple[np.ndarray, float]:
        """Return (softmax weights over 10 pairs, pool_strength in [0..1])."""
        if not self.cards:
            return np.full(10, 0.1, dtype=np.float64), 0.0
        max_eq = float(self.pair_equity.max())
        shifted = (self.pair_equity - max_eq) / self.tau
        ex = np.exp(shifted)
        weights = ex / ex.sum()
        pool_strength = min(1.0, max_eq / POOL_STRENGTH_SAT)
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
    draft_progress = min(1.0, (pack * 14 + pick) / 36.0)

    seat_curve = weights @ pool.pair_curve
    seat_spells = float(np.dot(weights, pool.pair_spells))
    seat_removals = float(np.dot(weights, pool.pair_removals))

    # Standardized causal Pack-1 color openness (open colors > 0, cut colors < 0)
    open_norm = np.zeros(5, dtype=np.float64)
    if pool.p1_packs_seen >= 2 and float(pool.color_openness.sum()) > 0.2:
        mu = float(np.mean(pool.color_openness))
        sd = max(0.5, float(np.std(pool.color_openness)))
        open_norm = np.clip((pool.color_openness - mu) / sd, -1.5, 2.0)

    top_pair_indices = np.argsort(weights)[-3:]
    syn_pool_names = [
        pc.name for pc in pool.cards
        if pc.pair_compat[top_pair_indices].max() >= 0.45
    ]

    splash_need_mult = min(1.5, 0.3 + 0.35 * pool.splash_pressure)
    shortfall = max(0.0, (22.0 - seat_spells) / 10.0) * draft_progress

    for i, name in enumerate(options):
        c = ctx.get_card(name)
        wr_rel = c.wr_global - mean_wr

        # 0. Global WR (standardized)
        wr_global = wr_rel / 5.0

        # 1. Expected WR in current Soft-Lock seat
        exp_wr = float(np.dot(weights, c.pair_wr_arr))
        wr_in_seat = (exp_wr - mean_wr) / 5.0

        # 2. Steep non-linear trap penalty for below-replacement D/F cards
        wr_trap = min(0.0, wr_global + 0.4)

        # 3. On-color compatibility (hybrid-aware!)
        raw_fit = float(np.dot(weights, c.pair_compat))
        if c.is_land and not c.is_fixer:
            on_color_fit = 0.25 * raw_fit
        elif not c.is_land and len(c.color_set) == 0:
            on_color_fit = 0.75
        else:
            on_color_fit = raw_fit

        # 4. Equity match (scales color commitment smoothly by seat strength)
        equity_match = on_color_fit * pool_strength

        # 5. Clean pair flexibility (colorless=1.0, hybrid=0.7, mono=0.4, gold=0.1, land=0.0)
        color_flex = c.color_flex

        # 6. Rigid multicolor (non-hybrid 2+ color spell)
        is_gold = 1.0 if (not c.is_land and not c.is_hybrid and len(c.color_set) >= 2) else 0.0

        # 7. Land indicator
        is_land = 1.0 if c.is_land else 0.0

        # 8-9. Fixing & splash-driven fixing need
        is_fixing = (0.4 + 0.6 * raw_fit) if c.is_fixer else 0.0
        fixing_splash_need = is_fixing * splash_need_mult if c.is_fixer else 0.0

        # 10. Pool synergy (log-damped sum of top-5 positive lifts with compatible pool)
        syn_val = 0.0
        if syn_pool_names:
            c_syn = ctx.synergy.get(c.name)
            if c_syn:
                lifts = [c_syn[pn] - 1.0 for pn in syn_pool_names if pn in c_syn]
                if lifts:
                    lifts.sort(reverse=True)
                    syn_val = math.log1p(sum(lifts[:5]))

        # 11. Curve need (on-color non-land spells vs seat playable curve)
        if not c.is_land and on_color_fit >= 0.4:
            target_b = TARGET_CURVE[c.cmc_bucket]
            expected_now = target_b * max(0.25, draft_progress)
            deficit = (expected_now - seat_curve[c.cmc_bucket]) / max(1.0, target_b)
            curve_need = max(-1.0, min(1.0, deficit)) * (0.25 + 0.75 * draft_progress)
        else:
            curve_need = 0.0

        # 12. Removal need (diminishing returns based on seat playable removals)
        removal_need = max(0.0, 1.0 - seat_removals / 5.0) if c.is_removal else 0.0

        # 13. Pack 2-3 on-color playable shortfall pressure
        playables_pressure = shortfall * on_color_fit if (not c.is_land and pack >= 1) else 0.0

        # 14. Duplicate diminishing returns (stronger on non-creatures & 4+ CMC spells)
        owned = pool.card_counts.get(c.name, 0)
        if owned > 0 and not c.is_land:
            dup_scale = 1.0 if (not c.is_creature or c.cmc >= 4.0) else 0.4
            duplicate_pen = min(2.0, owned * dup_scale)
        else:
            duplicate_pen = 0.0

        # 15. Causal Pack-1 table color openness
        if not c.is_land and c.colors and pool.p1_packs_seen >= 2:
            if c.is_hybrid:
                tbl_open = max(open_norm[WUBRG_IDX[col]] for col in c.colors if col in WUBRG_IDX)
            else:
                vals = [open_norm[WUBRG_IDX[col]] for col in c.colors if col in WUBRG_IDX]
                tbl_open = sum(vals) / len(vals) if vals else 0.0
            if wr_rel < -2.5:
                tbl_open *= 0.2
        else:
            tbl_open = 0.0

        # 16-17. Smooth EV-safe wheel scarcity (strictly 0 for trap cards <= -2.0 pts WR!)
        if c.alsa is not None:
            scarcity_raw = max(0.0, min(1.4, (9.0 - c.alsa) / 6.0))
            wheel_scarcity = scarcity_raw * _smoothstep(wr_rel, -2.0, 0.5)
        else:
            wheel_scarcity = 0.0
        wheel_x_wr = wheel_scarcity * max(0.0, wr_global + 0.3)

        feats[i, 0] = wr_global
        feats[i, 1] = wr_in_seat
        feats[i, 2] = wr_trap
        feats[i, 3] = on_color_fit
        feats[i, 4] = equity_match
        feats[i, 5] = color_flex
        feats[i, 6] = is_gold
        feats[i, 7] = is_land
        feats[i, 8] = is_fixing
        feats[i, 9] = fixing_splash_need
        feats[i, 10] = syn_val
        feats[i, 11] = curve_need
        feats[i, 12] = removal_need
        feats[i, 13] = playables_pressure
        feats[i, 14] = duplicate_pen
        feats[i, 15] = tbl_open
        feats[i, 16] = wheel_scarcity
        feats[i, 17] = wheel_x_wr

    return feats
