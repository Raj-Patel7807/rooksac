"""Held-out evaluation of a policy/value checkpoint on a dataset split.

Reports, over the split (or its first `max_positions` positions):
- policy cross-entropy, top-1/top-5 accuracy over the whole action vocabulary, and the same
  accuracies with illegal moves masked out (what the engine would actually choose from);
- value MSE/MAE, game-result accuracy (value > 1/3 predicts a White win, < -1/3 a Black win,
  otherwise a draw), the share of decisive games whose winner the value's sign picks, and a
  five-bin calibration table;
- the same core numbers broken down by game phase and by average player rating.
"""

from __future__ import annotations

from typing import Dict, Iterator, List, Optional

import chess
import numpy as np
import torch
import torch.nn.functional as F

from research.nn.dataset import encode_sample, iter_shard_records, manifest_shard_paths
from research.nn.features import encode_move, parse_uci_move
from research.progress import Progress

RESULT_THRESHOLD = 1.0 / 3.0


def _phase(board: chess.Board, ply: int) -> str:
    pieces = sum(len(board.pieces(t, c)) for t in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN)
                 for c in (chess.WHITE, chess.BLACK))
    if pieces <= 6:
        return "endgame"
    return "opening" if ply < 20 else "middlegame"


def _rating_band(elo: Optional[int]) -> str:
    if elo is None:
        return "unknown"
    if elo < 1500:
        return "<1500"
    if elo < 1800:
        return "1500-1799"
    if elo < 2100:
        return "1800-2099"
    return "2100+"


def _legal_indices(board: chess.Board) -> List[int]:
    return [encode_move(*parse_uci_move(m.uci())) for m in board.legal_moves]


class _Accumulator:
    def __init__(self) -> None:
        self.n = 0
        self.policy_loss = 0.0
        self.top1 = self.top5 = self.legal_top1 = self.legal_top5 = 0
        self.value_se = self.value_ae = 0.0
        self.result_correct = 0
        self.decisive = self.decisive_correct = 0

    def summary(self) -> Dict[str, float]:
        n = max(self.n, 1)
        return {
            "positions": self.n,
            "policy_loss": round(self.policy_loss / n, 5),
            "policy_top1_acc": round(self.top1 / n, 5),
            "policy_top5_acc": round(self.top5 / n, 5),
            "legal_top1_acc": round(self.legal_top1 / n, 5),
            "legal_top5_acc": round(self.legal_top5 / n, 5),
            "value_mse": round(self.value_se / n, 5),
            "value_mae": round(self.value_ae / n, 5),
            "result_accuracy": round(self.result_correct / n, 5),
            "decisive_sign_accuracy": round(self.decisive_correct / max(self.decisive, 1), 5),
        }


def _batches(manifest_path: str, split: str, max_positions: Optional[int], batch_size: int) -> Iterator[List[Dict]]:
    paths, _ = manifest_shard_paths(manifest_path, split)
    batch: List[Dict] = []
    seen = 0
    for path in paths:
        for record in iter_shard_records(path):
            batch.append(record)
            seen += 1
            if len(batch) == batch_size:
                yield batch
                batch = []
            if max_positions is not None and seen >= max_positions:
                if batch:
                    yield batch
                return
    if batch:
        yield batch


def evaluate_split(
    model: torch.nn.Module,
    manifest_path: str,
    split: str = "test",
    max_positions: Optional[int] = None,
    batch_size: int = 256,
    device: torch.device = torch.device("cpu"),
) -> Dict:
    model.eval()
    overall = _Accumulator()
    by_phase: Dict[str, _Accumulator] = {}
    by_rating: Dict[str, _Accumulator] = {}
    bin_edges = np.linspace(-1.0, 1.0, 6)
    bin_pred = np.zeros(5)
    bin_target = np.zeros(5)
    bin_count = np.zeros(5, dtype=np.int64)

    available = manifest_shard_paths(manifest_path, split)[1]
    total = max(min(available, max_positions or available), 1)
    progress = Progress("Testing")
    with torch.no_grad():
        for records in _batches(manifest_path, split, max_positions, batch_size):
            samples = [encode_sample(r) for r in records]
            x = torch.stack([s[0] for s in samples]).to(device)
            target_policy = torch.stack([s[1] for s in samples]).to(device)
            target_value = torch.stack([s[2] for s in samples]).to(device).squeeze(1)
            logits, value = model(x)
            logits = logits.float()
            value = value.float().squeeze(1)
            losses = F.cross_entropy(logits, target_policy, reduction="none")
            top5 = torch.topk(logits, k=5, dim=1).indices

            for i, record in enumerate(records):
                board = chess.Board(record["fen"])
                target = int(target_policy[i])
                legal = _legal_indices(board)
                legal_logits = logits[i, legal]
                legal_order = [legal[j] for j in torch.argsort(legal_logits, descending=True)[:5].tolist()]
                v = float(value[i])
                t = float(target_value[i])
                predicted = 1 if v > RESULT_THRESHOLD else (-1 if v < -RESULT_THRESHOLD else 0)

                groups = [overall,
                          by_phase.setdefault(_phase(board, record.get("ply", 0)), _Accumulator()),
                          by_rating.setdefault(_rating_band(record.get("elo")), _Accumulator())]
                for acc in groups:
                    acc.n += 1
                    acc.policy_loss += float(losses[i])
                    acc.top1 += int(int(top5[i, 0]) == target)
                    acc.top5 += int(target in top5[i].tolist())
                    acc.legal_top1 += int(legal_order[0] == target)
                    acc.legal_top5 += int(target in legal_order)
                    acc.value_se += (v - t) ** 2
                    acc.value_ae += abs(v - t)
                    acc.result_correct += int(predicted == round(t))
                    if t != 0.0:
                        acc.decisive += 1
                        acc.decisive_correct += int((v > 0) == (t > 0))

                b = min(int(np.searchsorted(bin_edges, v, side="right")) - 1, 4)
                b = max(b, 0)
                bin_pred[b] += v
                bin_target[b] += t
                bin_count[b] += 1
            progress.update(overall.n / total, f"{overall.n:,} of {total:,} positions")

    if overall.n == 0:
        raise ValueError(f"Split '{split}' has no positions to evaluate")
    calibration = []
    weighted_error = 0.0
    for b in range(5):
        if bin_count[b] == 0:
            continue
        mean_pred = bin_pred[b] / bin_count[b]
        mean_target = bin_target[b] / bin_count[b]
        weighted_error += bin_count[b] * abs(mean_pred - mean_target)
        calibration.append({
            "bin": f"[{bin_edges[b]:.1f}, {bin_edges[b + 1]:.1f})",
            "positions": int(bin_count[b]),
            "mean_predicted": round(float(mean_pred), 4),
            "mean_outcome": round(float(mean_target), 4),
        })
    return {
        "split": split,
        **overall.summary(),
        "value_calibration_error": round(weighted_error / overall.n, 5),
        "calibration": calibration,
        "by_phase": {k: v.summary() for k, v in sorted(by_phase.items())},
        "by_rating": {k: v.summary() for k, v in sorted(by_rating.items())},
    }
