"""Positions with engine evaluations, the training data of the value network.

Some games in a Lichess archive (about 13% in 2014) were analysed by Stockfish on the site and
carry an `[%eval ...]` comment after every move. Those scores say far more about a position than
the final result of the game, so the value network learns mainly from them.

Games are selected with the same `GameFilter` rules as the policy data (length, speed, ratings,
termination, duplicates), because the result is part of the training target.

One record per quiet position (not in check, and the move played next is not a capture or a
promotion), because the engine only evaluates quiet positions after its capture search.
"""

from __future__ import annotations

import os
import re
from collections import Counter
from multiprocessing import Pool, RawArray
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple

import chess
import numpy as np

from research.progress import Progress, print_rejections
from tools.pgn_extract import (RESULT_SCORES, GameFilter, assign_split, compute_content_hash, fraction_read,
                               header_rejection, iter_game_texts, open_pgn_text, parse_headers)

MAX_PIECES = 32
NO_PIECE = 768  # padding index, one past the last (colour, piece, square) feature
CP_LIMIT = 2000  # mates and larger scores are stored as this many centipawns
VALUE_DTYPE = np.dtype([("pieces", "<u2", (MAX_PIECES,)), ("white_to_move", "u1"), ("cp", "<i2"), ("result", "i1")])

_TOKEN_RE = re.compile(r"\{[^}]*\}|\S+")
_EVAL_RE = re.compile(r"\[%eval (#?)(-?[\d.]+)")


def parse_eval(comment: str) -> Optional[int]:
    """Centipawns from White's side in an `[%eval]` comment, or None if it has no score."""
    match = _EVAL_RE.search(comment)
    if match is None:
        return None
    mate, number = match.groups()
    if mate:
        return -CP_LIMIT if number.startswith("-") else CP_LIMIT
    return int(np.clip(round(float(number) * 100), -CP_LIMIT, CP_LIMIT))


def piece_features(board: chess.Board) -> List[int]:
    """Feature indices (colour * 6 + piece) * 64 + square, White first, padded to 32 entries."""
    features = []
    for color_base, occupied in ((0, board.occupied_co[chess.WHITE]), (384, board.occupied_co[chess.BLACK])):
        for piece, squares in enumerate((board.pawns, board.knights, board.bishops, board.rooks, board.queens, board.kings)):
            base = color_base + piece * 64
            features.extend(base + sq for sq in chess.scan_forward(squares & occupied))
    return features + [NO_PIECE] * (MAX_PIECES - len(features))


def game_records(movetext: str, result: str, skip_opening_ply: int) -> Iterator[Tuple]:
    """Yields one VALUE_DTYPE tuple per quiet evaluated position of a game."""
    outcome = int(RESULT_SCORES[result] * 2 - 1)
    board = chess.Board()
    pending = None  # record of the current position, kept only if the next move is quiet
    for token in _TOKEN_RE.findall(movetext):
        if token[0] == "{":
            cp = parse_eval(token)
            if cp is not None and board.ply() >= skip_opening_ply and not board.is_check():
                pending = (piece_features(board), int(board.turn), cp, outcome)
        elif token[0].isalpha():
            move = board.parse_san(token.rstrip("?!"))
            if pending is not None and move.promotion is None and not board.is_capture(move):
                yield pending
            pending = None
            board.push(move)


def game_rejection(text: str, movetext: str, filters: GameFilter) -> Tuple[Optional[str], str]:
    """(reason the game is not used or None, id shared by games with the same moves and result)."""
    headers = parse_headers(text)
    reason = header_rejection(headers, filters)
    if reason:
        return reason, ""
    moves = [token.rstrip("?!") for token in _TOKEN_RE.findall(movetext) if token[0].isalpha()]
    if len(moves) < filters.min_ply:
        return "too_few_ply", ""
    if filters.max_ply is not None and len(moves) > filters.max_ply:
        return "too_many_ply", ""
    return None, compute_content_hash(moves, headers["Result"])


_live: Any = None  # per archive, shared with the parent: fraction read, games read, positions kept


def _share(live: Any) -> None:
    global _live
    _live = live


def _extract_file(index: int, path: str, out_prefix: str, filters: GameFilter, seed: int, train_ratio: float,
                  val_ratio: float) -> Dict:
    rows: Dict[str, List[Tuple]] = {"train": [], "val": [], "test": []}
    chunks: Dict[str, List[np.ndarray]] = {split: [] for split in rows}
    counts = {"games_read": 0, "games_used": 0}
    rejections: Counter = Counter()
    seen: set[str] = set()
    positions = 0
    with open_pgn_text(path) as handle:
        for text in iter_game_texts(handle):
            counts["games_read"] += 1
            if counts["games_read"] % 2000 == 0:
                _live[index * 3:index * 3 + 3] = [fraction_read(handle), counts["games_read"], positions]
            if "[%eval" not in text:
                rejections["no_engine_evaluation"] += 1
                continue
            movetext = text[text.rindex("]\n", 0, text.index("[%eval")) + 2:]
            reason, game_id = game_rejection(text, movetext, filters)
            if reason is None and game_id in seen:
                reason = "duplicate"
            if reason is None:
                try:
                    records = list(game_records(movetext, parse_headers(text)["Result"], filters.skip_opening_ply))
                except ValueError:
                    reason = "illegal_move_in_mainline"
            if reason is not None:
                rejections[reason] += 1
                continue
            seen.add(game_id)
            # The split follows from the moves, so a game repeated in another archive cannot leak.
            split = assign_split(game_id, seed, train_ratio, val_ratio)
            rows[split].extend(records)
            positions += len(records)
            counts["games_used"] += 1
            if len(rows[split]) >= 50_000:
                chunks[split].append(np.array(rows[split], dtype=VALUE_DTYPE))
                rows[split] = []
    for split, pending in rows.items():
        arrays = chunks[split] + [np.array(pending, dtype=VALUE_DTYPE)]
        merged = np.concatenate(arrays)
        np.save(f"{out_prefix}.{split}.npy", merged)
        counts[split] = len(merged)
    _live[index * 3:index * 3 + 3] = [1.0, counts["games_read"], positions]
    return {**counts, "rejections": dict(rejections)}


def extract_value_data(inputs: Sequence[str], out_dir: str, *, filters: GameFilter, seed: int, train_ratio: float,
                       val_ratio: float, workers: int) -> Dict:
    """Writes `<archive>.<split>.npy` files for every input and returns the summed counts."""
    os.makedirs(out_dir, exist_ok=True)
    sizes = np.array([os.path.getsize(path) for path in inputs], dtype=float)
    live = RawArray("d", 3 * len(inputs))
    totals: Counter = Counter()
    rejections: Counter = Counter()
    progress = Progress("Reading games")
    with Pool(max(1, min(workers, len(inputs))), _share, (live,)) as pool:
        pending = {path: pool.apply_async(_extract_file, (
            index, path, os.path.join(out_dir, os.path.basename(path).split(".")[0]), filters, seed, train_ratio,
            val_ratio)) for index, path in enumerate(inputs)}
        while pending:
            next(iter(pending.values())).wait(1.0)
            for path in [p for p, result in pending.items() if result.ready()]:
                counts = pending.pop(path).get()
                rejections.update(counts.pop("rejections"))
                totals.update(counts)
                print(f"  Finished {os.path.basename(path)}: {counts['games_read']:,} games read, "
                      f"{counts['games_used']:,} kept, {counts['train'] + counts['val'] + counts['test']:,} positions",
                      flush=True)
            state = np.array(live).reshape(-1, 3)
            progress.update(float((state[:, 0] * sizes).sum() / sizes.sum()),
                            f"{state[:, 1].sum():,.0f} games read, {state[:, 2].sum():,.0f} positions found",
                            force=not pending)
    print(f"  {totals['games_used']:,} games kept. The others were left out because:")
    print_rejections(rejections)
    return {**totals, "rejections": dict(rejections)}


def load_split(data_dir: str, split: str) -> np.ndarray:
    """All records of one split, concatenated in memory (69 bytes per position)."""
    names = sorted(n for n in os.listdir(data_dir) if n.endswith(f".{split}.npy"))
    if not names:
        raise FileNotFoundError(f"No value data for split '{split}' in {data_dir}")
    return np.concatenate([np.load(os.path.join(data_dir, n), mmap_mode="r") for n in names])
