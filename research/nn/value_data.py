"""Positions with engine evaluations, the training data of the value network.

About 5% of the games in a Lichess archive were analysed by Stockfish on the site and carry an
`[%eval ...]` comment after every move. Those scores say far more about a position than the final
result of the game, so the value network learns mainly from them.

One record per quiet position (not in check, and the move played next is not a capture or a
promotion), because the engine only evaluates quiet positions after its capture search.
"""

from __future__ import annotations

import os
import re
from multiprocessing import Pool
from typing import Dict, Iterator, List, Optional, Sequence, Tuple

import chess
import numpy as np

from tools.pgn_extract import RESULT_SCORES, assign_split, iter_game_texts, open_pgn_text, parse_headers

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


def _extract_file(args: Tuple[str, str, int, int, float, float]) -> Dict[str, int]:
    path, out_prefix, skip_opening_ply, seed, train_ratio, val_ratio = args
    rows: Dict[str, List[Tuple]] = {"train": [], "val": [], "test": []}
    chunks: Dict[str, List[np.ndarray]] = {split: [] for split in rows}
    counts = {"games_read": 0, "games_used": 0, "games_rejected": 0}
    with open_pgn_text(path) as handle:
        for text in iter_game_texts(handle):
            counts["games_read"] += 1
            if "[%eval" not in text:
                continue
            headers = parse_headers(text)
            result = headers.get("Result", "*")
            if result not in RESULT_SCORES or headers.get("FEN"):
                counts["games_rejected"] += 1
                continue
            movetext = text[text.rindex("]\n", 0, text.index("[%eval")) + 2:]
            try:
                records = list(game_records(movetext, result, skip_opening_ply))
            except ValueError:
                counts["games_rejected"] += 1
                continue
            split = assign_split(headers.get("Site", movetext), seed, train_ratio, val_ratio)
            rows[split].extend(records)
            counts["games_used"] += 1
            if len(rows[split]) >= 50_000:
                chunks[split].append(np.array(rows[split], dtype=VALUE_DTYPE))
                rows[split] = []
    for split, pending in rows.items():
        arrays = chunks[split] + [np.array(pending, dtype=VALUE_DTYPE)]
        merged = np.concatenate(arrays)
        np.save(f"{out_prefix}.{split}.npy", merged)
        counts[split] = len(merged)
    return counts


def extract_value_data(inputs: Sequence[str], out_dir: str, *, skip_opening_ply: int, seed: int, train_ratio: float,
                       val_ratio: float, workers: int) -> Dict[str, int]:
    """Writes `<archive>.<split>.npy` files for every input and returns the summed counts."""
    os.makedirs(out_dir, exist_ok=True)
    jobs = [(path, os.path.join(out_dir, os.path.basename(path).split(".")[0]), skip_opening_ply, seed, train_ratio,
             val_ratio) for path in inputs]
    totals: Dict[str, int] = {}
    with Pool(max(1, min(workers, len(jobs)))) as pool:
        for job, counts in zip(jobs, pool.imap(_extract_file, jobs)):
            print(f"  {os.path.basename(job[0])}: {counts}", flush=True)
            for key, value in counts.items():
                totals[key] = totals.get(key, 0) + value
    return totals


def load_split(data_dir: str, split: str) -> np.ndarray:
    """All records of one split, concatenated in memory (69 bytes per position)."""
    names = sorted(n for n in os.listdir(data_dir) if n.endswith(f".{split}.npy"))
    if not names:
        raise FileNotFoundError(f"No value data for split '{split}' in {data_dir}")
    return np.concatenate([np.load(os.path.join(data_dir, n), mmap_mode="r") for n in names])
