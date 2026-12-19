"""Plain-language progress output shared by the training stages."""

from __future__ import annotations

import time
from typing import Dict, Optional

INTERVAL_SECONDS = 15.0
BAR_WIDTH = 24

# What each rejection reason of tools.pgn_extract and research.nn.value_data means to a reader.
REJECTION_TEXT = {
    "above_max_rating": "a player rated above the limit",
    "below_min_rating": "a player rated below the limit",
    "custom_start_position": "did not start from the normal position",
    "date_filtered": "outside the chosen dates",
    "duplicate": "the same game again",
    "illegal_move_in_mainline": "contains an illegal move",
    "malformed_pgn_syntax": "unreadable game text",
    "missing_date": "no date",
    "missing_ratings": "a player without a rating",
    "no_engine_evaluation": "no Stockfish scores in the file",
    "no_positions_sampled": "no usable position",
    "non_standard_variant": "a chess variant",
    "not_rated": "casual game",
    "rating_gap": "players too far apart in rating",
    "result_filtered": "result not wanted",
    "termination_filtered": "abandoned or ended by a rules violation",
    "time_control_filtered": "too fast (bullet) or another excluded speed",
    "too_few_ply": "too short",
    "too_many_ply": "too long",
    "truncated_game": "cut off in the file",
    "unknown_result": "no result",
}


def duration(seconds: float) -> str:
    """`45s`, `3m 05s` or `2h 07m`."""
    seconds = max(0, round(seconds))
    if seconds < 60:
        return f"{seconds}s"
    if seconds < 3600:
        return f"{seconds // 60}m {seconds % 60:02d}s"
    return f"{seconds // 3600}h {seconds % 3600 // 60:02d}m"


class Progress:
    """Prints a bar, the speed and the time left, at most once every INTERVAL_SECONDS."""

    def __init__(self, label: str):
        self.label = label
        self.started = self.last = time.monotonic()
        self.first_fraction: Optional[float] = None

    def update(self, fraction: float, detail: str = "", force: bool = False) -> None:
        now = time.monotonic()
        if self.first_fraction is None:
            self.first_fraction = fraction
        if not force and now - self.last < INTERVAL_SECONDS:
            return
        self.last = now
        fraction = min(max(fraction, 0.0), 1.0)
        elapsed = now - self.started
        filled = int(fraction * BAR_WIDTH)
        line = f"  {self.label} [{'#' * filled}{'.' * (BAR_WIDTH - filled)}] {fraction:4.0%}"
        if detail:
            line += f" | {detail}"
        line += f" | {duration(elapsed)} so far"
        gained = fraction - self.first_fraction
        if gained > 0.005 and fraction < 1.0:
            line += f", about {duration(elapsed * (1.0 - fraction) / gained)} left"
        print(line, flush=True)


def print_rejections(rejections: Dict[str, int]) -> None:
    """Lists why games were left out, most common reason first."""
    for reason, count in sorted(rejections.items(), key=lambda item: -item[1]):
        print(f"    {count:>12,}  {REJECTION_TEXT.get(reason, reason)}", flush=True)
