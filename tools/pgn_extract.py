#!/usr/bin/env python3
"""Streaming PGN extraction for RookSac policy/value training data.

Reads `.pgn`, `.pgn.gz` or `.pgn.zst` files one game at a time, filters games by their
headers before paying for a full parse, replays accepted games with python-chess, samples
positions, assigns each game to train/val/test by a seeded hash of its moves, and writes
positions straight to compressed JSONL shards. Nothing proportional to the input size is
kept in memory except the set of game hashes used for duplicate detection (8 bytes of key
per accepted game).

Every rejected game is counted under a reason in the quality report; nothing is dropped
silently.

Usage:
    python -m tools.pgn_extract --input games.pgn.zst --output-dir research/data/run1
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import math
import os
import re
import sys
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from multiprocessing import Pool
from typing import Callable, Dict, Iterator, List, Optional, Sequence, TextIO, Tuple

import chess
import chess.pgn

SCHEMA_VERSION = "3.0.0"
SPLITS = ("train", "val", "test")
RESULT_SCORES = {"1-0": 1.0, "0-1": 0.0, "1/2-1/2": 0.5}
TIME_CONTROL_CATEGORIES = ("ultrabullet", "bullet", "blitz", "rapid", "classical", "correspondence", "unknown")

_HEADER_RE = re.compile(r'^\[(\w+)\s+"(.*)"\]\s*$')
_RESULT_TOKEN_RE = re.compile(r"(1-0|0-1|1/2-1/2|\*)\s*$")


# ─── Input ──────────────────────────────────────────────────────────────────────────


def open_pgn_text(path: str) -> TextIO:
    """Opens a PGN file as text, decompressing `.zst` and `.gz` on the fly."""
    if path.endswith(".zst"):
        try:
            import zstandard
        except ImportError as err:  # pragma: no cover - depends on the environment
            raise RuntimeError(
                "Reading .zst files needs the 'zstandard' package: uv sync --extra research"
            ) from err
        raw = open(path, "rb")
        reader = zstandard.ZstdDecompressor().stream_reader(raw, closefd=True)
    elif path.endswith(".gz"):
        reader = gzip.open(path, "rb")
        raw = reader.fileobj
    else:
        raw = reader = open(path, "rb")
    text = io.TextIOWrapper(reader, encoding="utf-8", errors="replace")
    text.source = raw  # type: ignore[attr-defined]  # the file on disk, read by fraction_read
    return text


def fraction_read(handle: TextIO) -> float:
    """Share of the file on disk that has been read so far (0 to 1)."""
    raw = handle.source  # type: ignore[attr-defined]
    return raw.tell() / max(os.fstat(raw.fileno()).st_size, 1)


def iter_game_texts(handle: TextIO) -> Iterator[str]:
    """Splits a PGN stream into the raw text of each game without parsing it."""
    lines: List[str] = []
    in_moves = False
    for line in handle:
        stripped = line.strip()
        if stripped.startswith("[") and in_moves:
            yield "".join(lines)
            lines = []
            in_moves = False
        if stripped and not stripped.startswith("["):
            in_moves = True
        lines.append(line)
    if any(l.strip() for l in lines):
        yield "".join(lines)


def parse_headers(game_text: str) -> Dict[str, str]:
    headers: Dict[str, str] = {}
    for line in game_text.splitlines():
        line = line.strip()
        if not line.startswith("["):
            if line:
                break
            continue
        match = _HEADER_RE.match(line)
        if match:
            headers[match.group(1)] = match.group(2)
    return headers


def stream_pgn_games(pgn_file_path: str) -> Iterator[chess.pgn.Game]:
    """Yields parsed games one at a time."""
    with open_pgn_text(pgn_file_path) as handle:
        for text in iter_game_texts(handle):
            game = chess.pgn.read_game(io.StringIO(text))
            if game is not None:
                yield game


# ─── Filtering ──────────────────────────────────────────────────────────────────────


@dataclass
class GameFilter:
    """Configurable game and position selection. `None` disables a criterion."""

    min_rating: Optional[int] = None
    min_ply: int = 10
    max_ply: Optional[int] = None
    skip_opening_ply: int = 4
    max_rating: Optional[int] = None
    max_rating_gap: Optional[int] = None  # largest rating difference between the players
    rated_only: bool = False
    time_controls: Optional[List[str]] = None
    results: List[str] = field(default_factory=lambda: list(RESULT_SCORES))
    exclude_terminations: List[str] = field(default_factory=lambda: ["Abandoned", "Rules infraction"])
    date_from: Optional[str] = None  # inclusive, "YYYY.MM.DD"
    date_to: Optional[str] = None  # inclusive, "YYYY.MM.DD"
    sample_rate: float = 1.0
    max_positions_per_game: Optional[int] = None


def time_control_category(time_control: str) -> str:
    """Lichess speed category from a `base+increment` header (estimated = base + 40 * inc)."""
    if time_control == "-":
        return "correspondence"
    try:
        base, inc = time_control.split("+")
        estimated = int(base) + 40 * int(inc)
    except ValueError:
        return "unknown"
    if estimated < 30:
        return "ultrabullet"
    if estimated < 180:
        return "bullet"
    if estimated < 480:
        return "blitz"
    if estimated < 1500:
        return "rapid"
    return "classical"


def _rating(headers: Dict[str, str], key: str) -> Optional[int]:
    value = headers.get(key, "")
    try:
        return int(value)
    except ValueError:
        return None


def header_rejection(headers: Dict[str, str], filters: GameFilter) -> Optional[str]:
    """Returns the reason a game is rejected by its headers alone, or None."""
    if headers.get("Variant", "Standard").lower() not in ("standard", "chess"):
        return "non_standard_variant"
    if headers.get("FEN") or headers.get("SetUp") == "1":
        return "custom_start_position"
    result = headers.get("Result", "*")
    if result not in RESULT_SCORES:
        return "unknown_result"
    if result not in filters.results:
        return "result_filtered"
    if filters.rated_only and "rated" not in headers.get("Event", "").lower():
        return "not_rated"
    if headers.get("Termination") in filters.exclude_terminations:
        return "termination_filtered"
    if filters.time_controls is not None:
        if time_control_category(headers.get("TimeControl", "")) not in filters.time_controls:
            return "time_control_filtered"
    if any(limit is not None for limit in (filters.min_rating, filters.max_rating, filters.max_rating_gap)):
        white, black = _rating(headers, "WhiteElo"), _rating(headers, "BlackElo")
        if white is None or black is None:
            return "missing_ratings"
        if filters.min_rating is not None and min(white, black) < filters.min_rating:
            return "below_min_rating"
        if filters.max_rating is not None and max(white, black) > filters.max_rating:
            return "above_max_rating"
        if filters.max_rating_gap is not None and abs(white - black) > filters.max_rating_gap:
            return "rating_gap"
    if filters.date_from is not None or filters.date_to is not None:
        date = headers.get("UTCDate") or headers.get("Date") or ""
        if not re.fullmatch(r"\d{4}\.\d{2}\.\d{2}", date):
            return "missing_date"
        if filters.date_from is not None and date < filters.date_from:
            return "date_filtered"
        if filters.date_to is not None and date > filters.date_to:
            return "date_filtered"
    return None


# ─── Game processing ────────────────────────────────────────────────────────────────


def compute_content_hash(moves: List[str], result: str) -> str:
    """SHA-256 over the result and UCI moves; identical games get identical ids."""
    hasher = hashlib.sha256()
    hasher.update(result.encode("utf-8"))
    for move in moves:
        hasher.update(b" ")
        hasher.update(move.encode("utf-8"))
    return hasher.hexdigest()[:16]


def _unit_hash(*parts: object) -> float:
    """Deterministic value in [0, 1) from the given parts."""
    digest = hashlib.sha256(":".join(str(p) for p in parts).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big") / 2**64


def assign_split(game_id: str, seed: int, train_ratio: float, val_ratio: float) -> str:
    """Assigns a whole game to a split from a seeded hash of its id.

    A game always lands in the same split for the same seed, regardless of input order,
    worker count or which other games were accepted, so positions cannot leak across splits.
    """
    u = _unit_hash("split", seed, game_id)
    if u < train_ratio:
        return "train"
    if u < train_ratio + val_ratio:
        return "val"
    return "test"


def process_single_game(
    game: chess.pgn.Game,
    filters: GameFilter,
    seed: int = 0,
) -> Tuple[Optional[Dict], Optional[str]]:
    """Validates headers, replays the mainline and samples positions.

    Returns (game_record, None) or (None, rejection_reason). Position labels: `result` is the
    final game score from White's perspective (1, 0.5, 0); `stm` records the side to move.
    """
    if game.errors:
        return None, "malformed_pgn_syntax"

    headers = {k: v for k, v in game.headers.items()}
    reason = header_rejection(headers, filters)
    if reason:
        return None, reason

    result_str = headers["Result"]
    score = RESULT_SCORES[result_str]
    white_elo, black_elo = _rating(headers, "WhiteElo"), _rating(headers, "BlackElo")
    avg_elo = (white_elo + black_elo) // 2 if white_elo is not None and black_elo is not None else None

    board = game.board()
    uci_moves: List[str] = []
    replay: List[Tuple[str, str, str, int]] = []
    for ply_idx, node in enumerate(game.mainline()):
        move = node.move
        if move not in board.legal_moves:
            return None, "illegal_move_in_mainline"
        replay.append((board.fen(), move.uci(), "w" if board.turn == chess.WHITE else "b", ply_idx))
        uci_moves.append(move.uci())
        board.push(move)

    total_ply = len(uci_moves)
    if total_ply < filters.min_ply:
        return None, "too_few_ply"
    if filters.max_ply is not None and total_ply > filters.max_ply:
        return None, "too_many_ply"

    game_id = compute_content_hash(uci_moves, result_str)
    positions: List[Dict] = []
    for fen, uci, stm, ply in replay:
        if ply < filters.skip_opening_ply:
            continue
        if filters.sample_rate < 1.0 and _unit_hash("sample", seed, game_id, ply) >= filters.sample_rate:
            continue
        positions.append({"fen": fen, "move": uci, "result": score, "stm": stm, "ply": ply})
    if filters.max_positions_per_game is not None and len(positions) > filters.max_positions_per_game:
        # Keep an evenly spaced subset so the whole game stays represented.
        step = len(positions) / filters.max_positions_per_game
        positions = [positions[int(i * step)] for i in range(filters.max_positions_per_game)]
    if not positions:
        return None, "no_positions_sampled"

    return {
        "game_id": game_id,
        "result_str": result_str,
        "score": score,
        "total_ply": total_ply,
        "white": headers.get("White", "?"),
        "black": headers.get("Black", "?"),
        "white_elo": white_elo,
        "black_elo": black_elo,
        "avg_elo": avg_elo,
        "date": headers.get("UTCDate") or headers.get("Date", "????.??.??"),
        "time_control": headers.get("TimeControl", "?"),
        "event": headers.get("Event", "?"),
        "positions": positions,
    }, None


def _process_game_text(args: Tuple[str, GameFilter, int]) -> Tuple[Optional[Dict], Optional[str]]:
    text, filters, seed = args
    if not _RESULT_TOKEN_RE.search(text.strip()):
        return None, "truncated_game"
    try:
        game = chess.pgn.read_game(io.StringIO(text))
    except Exception:  # python-chess is lenient; anything raised here is a broken game
        return None, "malformed_pgn_syntax"
    if game is None:
        return None, "malformed_pgn_syntax"
    return process_single_game(game, filters, seed)


def parse_game(pgn_text: str) -> Optional[Dict]:
    """Parses one PGN game string (used by the backend PGN import)."""
    game = chess.pgn.read_game(io.StringIO(pgn_text))
    if not game:
        return None
    record, _ = process_single_game(game, GameFilter(min_ply=1, skip_opening_ply=0))
    if not record:
        return None
    return {
        "game_id": record["game_id"],
        "score": record["score"],
        "result_str": record["result_str"],
        "raw_text": pgn_text,
    }


# ─── In-memory helpers (small datasets and tests) ───────────────────────────────────


def split_games(
    games: List[Dict],
    train_ratio: float = 0.8,
    val_ratio: float = 0.1,
    test_ratio: float = 0.1,
    seed: int = 42,
) -> Tuple[List[Dict], List[Dict], List[Dict]]:
    """Splits whole games with the same hash rule used by the streaming extractor."""
    assert abs((train_ratio + val_ratio + test_ratio) - 1.0) < 1e-5
    out: Dict[str, List[Dict]] = {s: [] for s in SPLITS}
    for g in games:
        out[assign_split(g["game_id"], seed, train_ratio, val_ratio)].append(g)
    return out["train"], out["val"], out["test"]


def split_dataset(
    games: List[Dict], train_ratio: float = 0.7, val_ratio: float = 0.15, seed: int = 42
) -> Tuple[List[Dict], List[Dict], List[Dict]]:
    return split_games(games, train_ratio, val_ratio, max(0.0, 1.0 - train_ratio - val_ratio), seed)


def verify_no_leakage(train: List[Dict], val: List[Dict], test: List[Dict]) -> bool:
    train_ids = {g["game_id"] for g in train}
    val_ids = {g["game_id"] for g in val}
    test_ids = {g["game_id"] for g in test}
    return train_ids.isdisjoint(val_ids) and train_ids.isdisjoint(test_ids) and val_ids.isdisjoint(test_ids)


verify_no_split_leakage = verify_no_leakage


# ─── Output ─────────────────────────────────────────────────────────────────────────


def _open_gzip_text(path: str) -> TextIO:
    """Gzip text writer with a zero timestamp, so identical content gives identical bytes."""
    return io.TextIOWrapper(gzip.GzipFile(path, "wb", mtime=0), encoding="utf-8", newline="\n")


class _ShardWriter:
    """Writes one split's positions to rotating `.jsonl.gz` shards."""

    def __init__(self, shards_dir: str, split: str, shard_size: int):
        self.shards_dir = shards_dir
        self.split = split
        self.shard_size = shard_size
        self.files: List[str] = []
        self.positions = 0
        self.games = 0
        self._handle: Optional[TextIO] = None
        self._in_shard = 0

    def write_game(self, record: Dict) -> None:
        self.games += 1
        for pos in record["positions"]:
            if self._handle is None or self._in_shard >= self.shard_size:
                self._rotate()
            row = {"game_id": record["game_id"], "elo": record["avg_elo"], **pos}
            self._handle.write(json.dumps(row, separators=(",", ":")) + "\n")
            self._in_shard += 1
            self.positions += 1

    def _rotate(self) -> None:
        self.close()
        name = f"{self.split}_shard_{len(self.files):04d}.jsonl.gz"
        self.files.append(name)
        self._handle = _open_gzip_text(os.path.join(self.shards_dir, name))
        self._in_shard = 0

    def close(self) -> None:
        if self._handle is not None:
            self._handle.close()
            self._handle = None


def calculate_sha256(file_path: str) -> str:
    hasher = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(1 << 20):
            hasher.update(chunk)
    return hasher.hexdigest()


def _rating_bucket(avg_elo: Optional[int]) -> str:
    if avg_elo is None:
        return "unknown"
    for limit, name in ((1500, "<1500"), (1800, "1500-1799"), (2100, "1800-2099"), (2400, "2100-2399")):
        if avg_elo < limit:
            return name
    return "2400+"


def extract_dataset(
    inputs: Sequence[str],
    output_dir: str,
    filters: GameFilter,
    train_ratio: float = 0.8,
    val_ratio: float = 0.1,
    test_ratio: float = 0.1,
    seed: int = 42,
    workers: int = 1,
    max_games: Optional[int] = None,
    shard_size_positions: int = 100_000,
    batch_games: int = 2_000,
    source_name: str = "PGN dataset",
    license_str: str = "unknown",
    progress: Optional[Callable[[Dict], None]] = None,
) -> Dict:
    """Streams the inputs into sharded train/val/test positions and writes manifests.

    `max_games` is shared evenly between the inputs, so every monthly archive contributes. What
    one input cannot fill is passed on to the ones after it.

    Memory is bounded by `batch_games` raw games in flight plus the duplicate-hash set.
    Output is identical for any worker count because results are consumed in input order.
    """
    if abs(train_ratio + val_ratio + test_ratio - 1.0) > 1e-6:
        raise ValueError("train/val/test ratios must sum to 1")
    for path in inputs:
        if not os.path.isfile(path):
            raise FileNotFoundError(f"Input PGN not found: {path}")

    shards_dir = os.path.join(output_dir, "shards")
    os.makedirs(shards_dir, exist_ok=True)
    writers = {s: _ShardWriter(shards_dir, s, shard_size_positions) for s in SPLITS}
    id_files = {s: _open_gzip_text(os.path.join(output_dir, f"{s}_game_ids.txt.gz")) for s in SPLITS}

    seen: set[int] = set()
    rejections: Dict[str, int] = {}
    results: Dict[str, int] = {r: 0 for r in RESULT_SCORES}
    ratings: Dict[str, int] = {}
    time_controls: Dict[str, int] = {}
    parsed = accepted = quota = 0
    per_input: List[Dict] = []
    started = time.time()
    last_report = started
    pool = Pool(workers) if workers > 1 else None

    def reject(reason: str) -> None:
        rejections[reason] = rejections.get(reason, 0) + 1

    def handle(record: Optional[Dict], reason: Optional[str]) -> bool:
        nonlocal accepted
        if record is None:
            reject(reason or "unknown")
            return False
        key = int(record["game_id"], 16)
        if key in seen:
            reject("duplicate")
            return False
        seen.add(key)
        split = assign_split(record["game_id"], seed, train_ratio, val_ratio)
        writers[split].write_game(record)
        id_files[split].write(record["game_id"] + "\n")
        accepted += 1
        results[record["result_str"]] += 1
        bucket = _rating_bucket(record["avg_elo"])
        ratings[bucket] = ratings.get(bucket, 0) + 1
        category = time_control_category(record["time_control"])
        time_controls[category] = time_controls.get(category, 0) + 1
        return max_games is not None and accepted >= quota

    try:
        for index, path in enumerate(inputs):
            parsed_before, accepted_before, done = parsed, accepted, False
            if max_games is not None:
                quota = accepted + math.ceil((max_games - accepted) / (len(inputs) - index))
                if quota == accepted:
                    break
            with open_pgn_text(path) as handle_in:
                batch: List[Tuple[str, GameFilter, int]] = []
                texts = iter_game_texts(handle_in)
                while not done:
                    exhausted = True
                    for text in texts:
                        exhausted = False
                        parsed += 1
                        reason = header_rejection(parse_headers(text), filters)
                        if reason:
                            reject(reason)
                        else:
                            batch.append((text, filters, seed))
                        if len(batch) >= batch_games:
                            break
                    if batch:
                        outcomes = pool.map(_process_game_text, batch, chunksize=64) if pool else map(_process_game_text, batch)
                        for record, reason in outcomes:
                            if handle(record, reason):
                                done = True
                                break
                        batch = []
                    now = time.time()
                    if progress is not None and (now - last_report >= 10 or exhausted or done):
                        last_report = now
                        share = 1.0 if exhausted or done else fraction_read(handle_in)
                        if max_games is not None:
                            share = max(share, (accepted - accepted_before) / (quota - accepted_before))
                        progress({"file": os.path.basename(path), "fraction": (index + share) / len(inputs),
                                  "file_done": exhausted or done, "games_read": parsed, "accepted": accepted,
                                  "file_games_read": parsed - parsed_before,
                                  "file_accepted": accepted - accepted_before,
                                  "positions": sum(w.positions for w in writers.values()),
                                  "games_per_sec": round(parsed / max(now - started, 1e-9))})
                    if exhausted:
                        break
            per_input.append({"name": os.path.basename(path), "bytes": os.path.getsize(path),
                              "games_read": parsed - parsed_before, "games_accepted": accepted - accepted_before})
    finally:
        if pool is not None:
            pool.close()
            pool.join()
        for w in writers.values():
            w.close()
        for f in id_files.values():
            f.close()

    splits = {
        s: {"game_count": w.games, "position_count": w.positions, "shards": w.files} for s, w in writers.items()
    }
    shard_checksums = {
        name: calculate_sha256(os.path.join(shards_dir, name)) for w in writers.values() for name in w.files
    }
    id_checksums = {s: calculate_sha256(os.path.join(output_dir, f"{s}_game_ids.txt.gz")) for s in SPLITS}
    totals = {
        "total_parsed_games": parsed,
        "total_valid_games": accepted,
        "total_positions": sum(w.positions for w in writers.values()),
        "duplicate_games": rejections.get("duplicate", 0),
        "rejected_games": sum(rejections.values()),
    }
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "source_name": source_name,
        "license": license_str,
        "inputs": per_input,
        "date_extracted": datetime.now(timezone.utc).isoformat(),
        "seed": seed,
        "ratios": {"train": train_ratio, "val": val_ratio, "test": test_ratio},
        "filters": asdict(filters),
        "max_games": max_games,
        "value_label": "final game score from White's perspective: 1 win, 0.5 draw, 0 loss",
        "totals": totals,
        "splits": splits,
        "shard_checksums": shard_checksums,
        "game_id_checksums": id_checksums,
    }
    report = {
        "schema_version": SCHEMA_VERSION,
        "elapsed_sec": round(time.time() - started, 1),
        **totals,
        "rejection_breakdown": dict(sorted(rejections.items())),
        "results_distribution": results,
        "rating_distribution": ratings,
        "time_control_distribution": time_controls,
        "splits_summary": {s: {"games": v["game_count"], "positions": v["position_count"]} for s, v in splits.items()},
        "leakage_check": "games assigned by hash of game id; duplicates removed before assignment",
    }
    with open(os.path.join(output_dir, "dataset_manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    with open(os.path.join(output_dir, "data_quality_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    return manifest


def process_pgn(
    pgn_path: str,
    output_dir: str,
    source_name: str = "PGN dataset",
    license_str: str = "unknown",
    train_ratio: float = 0.8,
    val_ratio: float = 0.1,
    test_ratio: float = 0.1,
    min_rating: Optional[int] = None,
    min_ply: int = 10,
    max_ply: Optional[int] = None,
    skip_opening_ply: int = 4,
    max_games: Optional[int] = None,
    seed: int = 42,
    shard_size_positions: int = 100_000,
) -> Dict:
    """Single-file wrapper around `extract_dataset` with the common filters."""
    filters = GameFilter(min_rating=min_rating, min_ply=min_ply, max_ply=max_ply, skip_opening_ply=skip_opening_ply)
    return extract_dataset(
        [pgn_path], output_dir, filters, train_ratio, val_ratio, test_ratio, seed,
        max_games=max_games, shard_size_positions=shard_size_positions,
        source_name=source_name, license_str=license_str,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Stream PGN games into sharded training positions.")
    parser.add_argument("--input", required=True, nargs="+", help="Input .pgn, .pgn.gz or .pgn.zst files")
    parser.add_argument("--output-dir", required=True, help="Output directory")
    parser.add_argument("--min-rating", type=int, default=None)
    parser.add_argument("--max-rating", type=int, default=None)
    parser.add_argument("--rated-only", action="store_true")
    parser.add_argument("--time-controls", nargs="+", default=None, choices=TIME_CONTROL_CATEGORIES)
    parser.add_argument("--min-ply", type=int, default=10)
    parser.add_argument("--max-ply", type=int, default=None)
    parser.add_argument("--skip-opening-ply", type=int, default=4)
    parser.add_argument("--sample-rate", type=float, default=1.0)
    parser.add_argument("--max-positions-per-game", type=int, default=None)
    parser.add_argument("--max-games", type=int, default=None, help="Accepted games, shared evenly between the inputs")
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    filters = GameFilter(
        min_rating=args.min_rating, max_rating=args.max_rating, rated_only=args.rated_only,
        time_controls=args.time_controls, min_ply=args.min_ply, max_ply=args.max_ply,
        skip_opening_ply=args.skip_opening_ply, sample_rate=args.sample_rate,
        max_positions_per_game=args.max_positions_per_game,
    )
    try:
        manifest = extract_dataset(args.input, args.output_dir, filters, seed=args.seed, workers=args.workers,
                                   max_games=args.max_games, progress=lambda p: print(p, flush=True))
    except (FileNotFoundError, ValueError, RuntimeError) as err:
        sys.exit(f"Error: {err}")
    print(json.dumps(manifest["totals"], indent=2))


if __name__ == "__main__":
    main()
