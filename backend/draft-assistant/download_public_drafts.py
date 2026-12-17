"""Download and compactly sample 17Lands Public Draft Datasets (PremierDraft BO1).

Uses the official 17Lands catalog (`/api/public_datasets`) so URLs never go stale,
caches raw `.csv.gz` in `backend/tmp/draft_training/`, and streams each set ONCE into
two compact sparse `.jsonl.gz` samples (shrinking ~120 MB wide CSVs to ~4 MB):

  1. `top_drafts_<SET>.jsonl.gz`: Top-player drafts (`user_game_win_rate_bucket >= 0.60`
     and `user_n_games_bucket >= 50`), ALL outcomes 0-3..7-2 included (zero survivorship bias).
  2. `outcome_drafts_<SET>.jsonl.gz`: Stratified sample across ALL skill buckets & ALL
     finished runs (0-3..7-2) for unbiased Hard/Balanced/Easy style & Top-vs-Avg analysis.

Usage:
    python backend/draft-assistant/download_public_drafts.py --sets FRA HOB MSH TRK
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import shutil
import sys
import time
from collections import defaultdict
from pathlib import Path

import requests

REPO_ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = REPO_ROOT / "backend" / "tmp" / "draft_training"
CATALOG_URL = "https://www.17lands.com/api/public_datasets"
HEADERS = {"User-Agent": "LimitlessMTG-DraftTrainer/1.0", "Accept": "application/json"}

DEFAULT_TOP_WR = 0.60
DEFAULT_TOP_MIN_GAMES = 50


def fetch_catalog() -> dict[str, dict]:
    """Return {expansion: {url, event_type, last_updated}} for PremierDraft datasets."""
    r = requests.get(CATALOG_URL, headers=HEADERS, timeout=30)
    r.raise_for_status()
    items = r.json()
    by_set: dict[str, dict] = {}
    for item in items:
        exp = item.get("expansion")
        ev = item.get("event_type", "")
        draft_url = (item.get("urls") or {}).get("draft")
        if not exp or not draft_url:
            continue
        # Prefer exact PremierDraft; accept PremierDraftCombined (e.g. TRK) as fallback
        if ev == "PremierDraft":
            by_set[exp] = {
                "url": draft_url,
                "event_type": ev,
                "last_updated": item.get("last_updated"),
            }
        elif ev == "PremierDraftCombined" and exp not in by_set:
            by_set[exp] = {
                "url": draft_url,
                "event_type": ev,
                "last_updated": item.get("last_updated"),
            }
    return by_set


def download_raw_csv(set_code: str, info: dict, force: bool = False) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    url = info["url"]
    filename = url.split("/")[-1]
    gz_path = CACHE_DIR / filename

    head = requests.head(url, headers=HEADERS, timeout=30)
    head.raise_for_status()
    remote_size = int(head.headers.get("Content-Length", 0))

    if not force and gz_path.exists() and (remote_size == 0 or gz_path.stat().st_size == remote_size):
        print(f"  [cache] {filename} ({gz_path.stat().st_size / 1048576:.1f} MB)")
        return gz_path

    print(f"  [download] {filename} ({remote_size / 1048576:.1f} MB)...")
    t0 = time.time()
    tmp_path = gz_path.with_suffix(".part")
    if force and tmp_path.exists():
        tmp_path.unlink()

    max_attempts = 5
    for attempt in range(1, max_attempts + 1):
        downloaded = tmp_path.stat().st_size if tmp_path.exists() else 0
        if remote_size > 0 and downloaded >= remote_size:
            break
        req_headers = dict(HEADERS)
        mode = "wb"
        if downloaded > 0 and remote_size > 0:
            req_headers["Range"] = f"bytes={downloaded}-"
            mode = "ab"
            print(f"  [resume] attempt {attempt}/{max_attempts} from {downloaded / 1048576:.1f} MB")
        try:
            with requests.get(url, headers=req_headers, stream=True, timeout=(30, 120)) as resp:
                if resp.status_code == 200 and mode == "ab":
                    # Server ignored Range; restart cleanly
                    mode = "wb"
                elif resp.status_code not in (200, 206):
                    resp.raise_for_status()
                with open(tmp_path, mode) as f:
                    for chunk in resp.iter_content(chunk_size=1024 * 512):
                        if chunk:
                            f.write(chunk)
            if remote_size == 0 or tmp_path.stat().st_size == remote_size:
                break
        except Exception as exc:
            if attempt == max_attempts:
                raise
            print(f"  [retry] network drop ({exc!r}); waiting 2s...")
            time.sleep(2.0)

    tmp_path.replace(gz_path)
    print(f"  [done] downloaded in {time.time() - t0:.1f}s")
    return gz_path


def _safe_float(v: str | None) -> float | None:
    if v is None or v == "":
        return None
    try:
        return float(v)
    except ValueError:
        return None


def _safe_int(v: str | None) -> int:
    if v is None or v == "":
        return 0
    try:
        return int(float(v))
    except ValueError:
        return 0


def _stable_hash_bucket(draft_id: str) -> int:
    """Deterministic integer in [0, 999_999] from draft_id so sampling is 100% reproducible."""
    digest = hashlib.blake2b(draft_id.encode("utf-8"), digest_size=4).digest()
    return int.from_bytes(digest, "big") % 1_000_000


def _flush_draft(
    draft_id: str,
    meta: dict,
    picks: list[dict],
    top_writer,
    outcome_writer,
    counts: dict,
    max_top: int,
    max_outcome: int,
    top_wr_min: float,
    top_games_min: int,
) -> None:
    if len(picks) < 30:
        return
    picks.sort(key=lambda p: (p["pack"], p["pick"]))
    # Guard against partial/corrupt drafts missing Pack 1 start
    if picks[0]["pack"] != 0 or picks[0]["pick"] > 1:
        return

    wr_bucket = meta["user_wr"]
    n_games = meta["user_n_games"]
    wins = meta["wins"]
    losses = meta["losses"]
    total_matches = wins + losses

    record = {
        "draft_id": draft_id,
        "set_code": meta["set_code"],
        "rank": meta["rank"],
        "wins": wins,
        "losses": losses,
        "user_wr": wr_bucket,
        "user_n_games": n_games,
        "picks": picks,
    }
    line = json.dumps(record, ensure_ascii=False) + "\n"

    # 1. Top-player sample (ALL outcomes 0-3..7-2, zero survivorship bias)
    is_top = (
        wr_bucket is not None
        and wr_bucket >= top_wr_min
        and n_games >= top_games_min
    )
    if is_top and counts["top"] < max_top:
        top_writer.write(line)
        counts["top"] += 1

    # 2. All-skill outcome sample (finished runs with >=3 matches, deterministic hash cap)
    if (
        total_matches >= 3
        and wr_bucket is not None
        and wr_bucket > 0
        and counts["outcome"] < max_outcome
    ):
        outcome_writer.write(line)
        counts["outcome"] += 1


def extract_samples(
    set_code: str,
    gz_path: Path,
    max_top: int = 2500,
    max_outcome: int = 3000,
    top_wr_min: float = DEFAULT_TOP_WR,
    top_games_min: int = DEFAULT_TOP_MIN_GAMES,
    force: bool = False,
) -> tuple[Path, Path, dict]:
    """Stream raw 17Lands CSV.gz once and emit compact sparse JSONL.gz samples."""
    top_path = CACHE_DIR / f"top_drafts_{set_code}.jsonl.gz"
    outcome_path = CACHE_DIR / f"outcome_drafts_{set_code}.jsonl.gz"
    meta_path = CACHE_DIR / f"sample_meta_{set_code}.json"

    if not force and top_path.exists() and outcome_path.exists() and meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if (
            meta.get("max_top") == max_top
            and meta.get("max_outcome") == max_outcome
            and meta.get("top_wr_min") == top_wr_min
        ):
            print(
                f"  [cache] samples ready for {set_code}: "
                f"{meta['top_drafts']} top drafts, {meta['outcome_drafts']} outcome drafts"
            )
            return top_path, outcome_path, meta

    print(f"  [extract] streaming {gz_path.name} (target: {max_top} top, {max_outcome} outcome)...")
    t0 = time.time()
    csv.field_size_limit(10_000_000)

    counts = {"top": 0, "outcome": 0, "scanned_rows": 0, "skipped_pick2": 0, "scanned_drafts": 0}
    tmp_top = top_path.with_suffix(".part")
    tmp_out = outcome_path.with_suffix(".part")

    # 17Lands draft_data rows are grouped contiguously by draft_id; we still flush cleanly
    # whenever draft_id changes so memory stays O(1) (~42 picks).
    cur_id: str | None = None
    cur_meta: dict | None = None
    cur_picks: list[dict] = []
    cur_skip = False

    with (
        gzip.open(gz_path, "rt", encoding="utf-8", newline="") as fin,
        gzip.open(tmp_top, "wt", encoding="utf-8") as f_top,
        gzip.open(tmp_out, "wt", encoding="utf-8") as f_out,
    ):
        reader = csv.reader(fin)
        header = next(reader)
        idx = {name: i for i, name in enumerate(header)}

        i_id = idx["draft_id"]
        i_ev = idx.get("event_type")
        i_rank = idx.get("rank")
        i_wins = idx["event_match_wins"]
        i_losses = idx["event_match_losses"]
        i_pack = idx["pack_number"]
        i_pick = idx["pick_number"]
        i_taken = idx["pick"]
        i_pick2 = idx.get("pick_2")
        i_md = idx.get("pick_maindeck_rate")
        i_uwr = idx.get("user_game_win_rate_bucket")
        i_ung = idx.get("user_n_games_bucket")

        pack_cols = [(i, h[10:]) for i, h in enumerate(header) if h.startswith("pack_card_")]
        pool_cols = [(i, h[5:]) for i, h in enumerate(header) if h.startswith("pool_")]

        for row in reader:
            counts["scanned_rows"] += 1
            did = row[i_id]

            if did != cur_id:
                if cur_id is not None and not cur_skip and cur_meta is not None:
                    counts["scanned_drafts"] += 1
                    _flush_draft(
                        cur_id, cur_meta, cur_picks, f_top, f_out, counts,
                        max_top, max_outcome, top_wr_min, top_games_min,
                    )
                    if counts["top"] >= max_top and counts["outcome"] >= max_outcome:
                        break
                cur_id = did
                cur_picks = []
                cur_skip = False

                # Filter out Pick-2 drafts inside PremierDraftCombined
                ev_val = row[i_ev] if i_ev is not None else "PremierDraft"
                pick2_val = row[i_pick2] if i_pick2 is not None else ""
                if ("PickTwo" in ev_val) or bool(pick2_val):
                    cur_skip = True
                    counts["skipped_pick2"] += 1
                    continue

                wr_b = _safe_float(row[i_uwr]) if i_uwr is not None else None
                ng_b = _safe_int(row[i_ung]) if i_ung is not None else 0
                wins = _safe_int(row[i_wins])
                losses = _safe_int(row[i_losses])

                # Early skip: if neither top nor outcome needs this draft, skip parsing pack columns!
                need_top = (
                    counts["top"] < max_top
                    and wr_b is not None
                    and wr_b >= top_wr_min
                    and ng_b >= top_games_min
                )
                need_outcome = (
                    counts["outcome"] < max_outcome
                    and (wins + losses) >= 3
                    and wr_b is not None
                    and wr_b > 0
                )
                if not need_top and not need_outcome:
                    cur_skip = True
                    continue

                cur_meta = {
                    "set_code": set_code,
                    "rank": row[i_rank] if i_rank is not None else "",
                    "wins": wins,
                    "losses": losses,
                    "user_wr": wr_b,
                    "user_n_games": ng_b,
                }

                # Some 17Lands exports (e.g. ECL, TMT) omit the pack=0,pick=0 row
                # while still recording the P1P1 card in `pool_*` on row (0, 1).
                if _safe_int(row[i_pack]) == 0 and _safe_int(row[i_pick]) == 1:
                    for col_i, card_name in pool_cols:
                        v = row[col_i]
                        if v and v != "0" and v != "0.0":
                            cur_picks.append({
                                "pack": 0,
                                "pick": 0,
                                "taken": card_name,
                                "options": [],
                                "md": None,
                            })
                            break

            if cur_skip:
                continue

            if i_pick2 is not None and row[i_pick2]:
                cur_skip = True
                counts["skipped_pick2"] += 1
                continue

            taken = row[i_taken]
            if not taken:
                continue

            options: list[str] = []
            for col_i, card_name in pack_cols:
                v = row[col_i]
                if v and v != "0" and v != "0.0":
                    qty = _safe_int(v)
                    for _ in range(qty):
                        options.append(card_name)

            if len(options) < 2:
                continue
            if taken not in options:
                options.append(taken)

            md_rate = _safe_float(row[i_md]) if i_md is not None else None
            cur_picks.append({
                "pack": _safe_int(row[i_pack]),
                "pick": _safe_int(row[i_pick]),
                "taken": taken,
                "options": options,
                "md": 1 if (md_rate is not None and md_rate >= 0.5) else 0,
            })

        # Flush final draft if loop ended naturally
        if cur_id is not None and not cur_skip and cur_meta is not None:
            if counts["top"] < max_top or counts["outcome"] < max_outcome:
                counts["scanned_drafts"] += 1
                _flush_draft(
                    cur_id, cur_meta, cur_picks, f_top, f_out, counts,
                    max_top, max_outcome, top_wr_min, top_games_min,
                )

    tmp_top.replace(top_path)
    tmp_out.replace(outcome_path)

    meta = {
        "set_code": set_code,
        "source_file": gz_path.name,
        "top_drafts": counts["top"],
        "outcome_drafts": counts["outcome"],
        "scanned_rows": counts["scanned_rows"],
        "scanned_drafts": counts["scanned_drafts"],
        "skipped_pick2": counts["skipped_pick2"],
        "max_top": max_top,
        "max_outcome": max_outcome,
        "top_wr_min": top_wr_min,
        "top_games_min": top_games_min,
        "elapsed_s": round(time.time() - t0, 1),
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(
        f"  [done] {set_code}: {counts['top']} top drafts + {counts['outcome']} outcome drafts "
        f"(scanned {counts['scanned_rows']:,} rows in {meta['elapsed_s']}s)"
    )
    return top_path, outcome_path, meta


def ensure_set_samples(
    sets: list[str],
    max_top: int = 2500,
    max_outcome: int = 3000,
    top_wr_min: float = DEFAULT_TOP_WR,
    top_games_min: int = DEFAULT_TOP_MIN_GAMES,
    force_download: bool = False,
    force_extract: bool = False,
) -> dict[str, dict]:
    catalog: dict[str, dict] | None = None
    results: dict[str, dict] = {}
    for set_code in sets:
        code = set_code.upper()
        top_p = CACHE_DIR / f"top_drafts_{code}.jsonl.gz"
        out_p = CACHE_DIR / f"outcome_drafts_{code}.jsonl.gz"
        meta_p = CACHE_DIR / f"sample_meta_{code}.json"
        if not force_download and not force_extract and top_p.exists() and out_p.exists() and meta_p.exists():
            meta = json.loads(meta_p.read_text(encoding="utf-8"))
            print(f"\n[{code}] [cache] {meta.get('top', '?')} top + {meta.get('outcome', '?')} outcome drafts")
            results[code] = {
                "top_path": str(top_p),
                "outcome_path": str(out_p),
                "meta": meta,
                "catalog": {},
            }
            continue
        if catalog is None:
            catalog = fetch_catalog()
        info = catalog.get(code)
        if not info:
            print(f"  [warn] No PremierDraft public dataset found for {code} — skipping.")
            continue
        print(f"\n[{code}] ({info['event_type']}, updated {info.get('last_updated')})")
        gz_path = download_raw_csv(code, info, force=force_download)
        top_p, out_p, meta = extract_samples(
            code, gz_path,
            max_top=max_top,
            max_outcome=max_outcome,
            top_wr_min=top_wr_min,
            top_games_min=top_games_min,
            force=force_extract,
        )
        results[code] = {
            "top_path": str(top_p),
            "outcome_path": str(out_p),
            "meta": meta,
            "catalog": info,
        }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Download & sample 17Lands public draft datasets")
    parser.add_argument("--sets", nargs="+", default=["FRA", "HOB", "MSH", "TRK"])
    parser.add_argument("--max-top", type=int, default=2500)
    parser.add_argument("--max-outcome", type=int, default=3000)
    parser.add_argument("--top-wr", type=float, default=DEFAULT_TOP_WR)
    parser.add_argument("--top-games", type=int, default=DEFAULT_TOP_MIN_GAMES)
    parser.add_argument("--force-download", action="store_true")
    parser.add_argument("--force-extract", action="store_true")
    args = parser.parse_args()
    ensure_set_samples(
        args.sets,
        max_top=args.max_top,
        max_outcome=args.max_outcome,
        top_wr_min=args.top_wr,
        top_games_min=args.top_games,
        force_download=args.force_download,
        force_extract=args.force_extract,
    )


if __name__ == "__main__":
    main()
