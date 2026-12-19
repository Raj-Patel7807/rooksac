"""The value network: a small two-perspective model that is cheap enough for every search leaf.

Each side sees the board from its own point of view: 768 binary features (own or enemy piece,
type, square, with the board flipped for Black). One shared weight matrix turns the pieces on the
board into a vector per side, which costs about 32 row additions instead of a full convolution.
The two vectors, side to move first, are clipped, squared and combined by one output row chosen by
the number of pieces left. The output is a logit: tanh(logit) is the expected score in [-1, 1] and
logit * CP_PER_LOGIT is the same thing in centipawns.
"""

from __future__ import annotations

import math
import os
import time
import warnings
from typing import Dict

import numpy as np
import torch
import torch.nn as nn

from research.nn.value_data import NO_PIECE, load_split
from research.progress import Progress, duration

CP_PER_LOGIT = 800.0 / math.log(10.0)  # matches centipawns = 400 * log10((1 + v) / (1 - v))
OUTPUT_BUCKETS = 8


class _SparseSum(torch.autograd.Function):
    """rows @ weights for a sparse matrix of ones, with a sparse backward pass.

    Same result as nn.EmbeddingBag(mode="sum"), whose CPU backward pass is several times slower.
    """

    @staticmethod
    def forward(ctx, rows, columns, weights):
        ctx.columns = columns
        return rows @ weights

    @staticmethod
    def backward(ctx, grad):
        return None, None, ctx.columns @ grad


def _ones(starts: np.ndarray, indices: np.ndarray, shape) -> torch.Tensor:
    """Sparse matrix of ones in CSR form."""
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="Sparse CSR tensor support is in beta")
        return torch.sparse_csr_tensor(torch.from_numpy(starts.astype(np.int32)), torch.from_numpy(indices.astype(np.int32)),
                                       torch.ones(len(indices)), shape, check_invariants=False)


class ValueNet(nn.Module):
    def __init__(self, hidden: int = 256):
        super().__init__()
        self.hidden = hidden
        self.features = nn.Parameter(torch.empty(NO_PIECE, hidden).uniform_(-0.1, 0.1))
        self.feature_bias = nn.Parameter(torch.full((hidden,), 0.1))
        self.output = nn.Linear(2 * hidden, OUTPUT_BUCKETS)
        # Swapping the colour and flipping the rank turns a feature in White's view into Black's.
        self.register_buffer("black_view", ((torch.arange(NO_PIECE) + 384) % 768) ^ 56, persistent=False)

    def forward(self, pieces: torch.Tensor, white_to_move: torch.Tensor) -> torch.Tensor:
        """Logit from the side to move's perspective for (batch, 32) padded piece features."""
        present = pieces != NO_PIECE
        counts = present.sum(dim=1)
        features = pieces[present].numpy().astype(np.uint16)
        positions = np.repeat(np.arange(len(pieces)), counts.numpy())
        rows = _ones(np.append(0, np.cumsum(counts.numpy())), features, (len(pieces), NO_PIECE))
        per_feature = np.bincount(features, minlength=NO_PIECE)
        columns = _ones(np.append(0, np.cumsum(per_feature)), positions[np.argsort(features, kind="stable")],
                        (NO_PIECE, len(pieces)))
        # Both views use the same pieces, so one sparse product computes them side by side.
        views = _SparseSum.apply(rows, columns, torch.cat([self.features, self.features[self.black_view]], dim=1))
        views = (views + self.feature_bias.repeat(2)).clamp(0.0, 1.0).square()
        white, black = views.split(self.hidden, dim=1)
        white_moves = white_to_move.bool().unsqueeze(1)
        ordered = torch.cat([torch.where(white_moves, white, black), torch.where(white_moves, black, white)], dim=1)
        bucket = (counts.unsqueeze(1) - 1) // 4
        return self.output(ordered).gather(1, bucket).squeeze(1)


def targets(batch: np.ndarray, result_weight: float) -> np.ndarray:
    """Expected score for the side to move: mostly the engine evaluation, partly the result."""
    evaluation = np.tanh(batch["cp"] / CP_PER_LOGIT)
    blended = (1.0 - result_weight) * evaluation + result_weight * batch["result"]
    return (blended * np.where(batch["white_to_move"] == 1, 1.0, -1.0)).astype(np.float32)


def _tensors(batch: np.ndarray):
    return torch.from_numpy(batch["pieces"].astype(np.int64)), torch.from_numpy(batch["white_to_move"].astype(np.int64))


@torch.no_grad()
def evaluate_value_net(model: ValueNet, data: np.ndarray, batch_size: int = 32768) -> Dict[str, float]:
    """Error against the engine evaluation and the game result, with two reference points."""
    model.eval()
    logits = np.concatenate([model(*_tensors(data[i:i + batch_size])).numpy() for i in range(0, len(data), batch_size)])
    sign = np.where(data["white_to_move"] == 1, 1.0, -1.0)
    value, engine, result = np.tanh(logits), np.tanh(data["cp"] / CP_PER_LOGIT) * sign, data["result"] * sign
    close = np.abs(data["cp"]) <= 300
    decisive = result != 0
    bins = np.clip(((value + 1) * 5).astype(int), 0, 9)
    calibration = sum(abs(value[bins == b].mean() - result[bins == b].mean()) * (bins == b).mean()
                      for b in range(10) if (bins == b).any())
    return {
        "positions": len(data),
        "mse_vs_engine": float(np.mean((value - engine) ** 2)),
        "mse_vs_engine_constant": float(np.var(engine)),
        "median_cp_error_within_300cp": float(np.median(np.abs(logits[close] * CP_PER_LOGIT - (data["cp"] * sign)[close]))),
        "mse_vs_result": float(np.mean((value - result) ** 2)),
        "engine_mse_vs_result": float(np.mean((engine - result) ** 2)),
        "decisive_sign_accuracy": float(np.mean(np.sign(value[decisive]) == result[decisive])),
        "calibration_error_vs_result": float(calibration),
    }


def train_value_net(data_dir: str, output: str, *, hidden: int, epochs: int, batch_size: int, lr: float,
                    result_weight: float, seed: int) -> Dict:
    """Trains on every record for `epochs` passes and keeps the epoch with the best validation error."""
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    print("  Loading the positions into memory...", flush=True)
    train, val = load_split(data_dir, "train"), load_split(data_dir, "val")
    print(f"  {len(train):,} positions to learn from, {len(val):,} held back to check progress. The network sees all "
          f"of them {epochs} times (epochs).", flush=True)
    model = ValueNet(hidden)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)
    steps = epochs * math.ceil(len(train) / batch_size)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, steps, eta_min=lr / 100)
    history, best = [], math.inf
    progress = Progress("Training")
    for epoch in range(1, epochs + 1):
        started, total = time.time(), 0.0
        model.train()
        order = rng.permutation(len(train))
        for i in range(0, len(order), batch_size):
            batch = train[order[i:i + batch_size]]
            loss = ((torch.tanh(model(*_tensors(batch))) - torch.from_numpy(targets(batch, result_weight))) ** 2).mean()
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            optimizer.step()
            scheduler.step()
            total += loss.item() * len(batch)
            seen = i + len(batch)
            progress.update(((epoch - 1) * len(train) + seen) / (epochs * len(train)),
                            f"epoch {epoch} of {epochs} | {seen / max(time.time() - started, 1e-9):,.0f} positions/s | "
                            f"error {total / seen:.4f}", force=seen == len(train))
        metrics = evaluate_value_net(model, val)
        history.append({"epoch": epoch, "train_loss": total / len(train), **metrics})
        improved = metrics["mse_vs_engine"] < best
        print(f"  Epoch {epoch} of {epochs} done in {duration(time.time() - started)}. On held-back positions: error "
              f"{metrics['mse_vs_engine']:.4f} (lower is better; always guessing the average scores "
              f"{metrics['mse_vs_engine_constant']:.4f}), typically {metrics['median_cp_error_within_300cp'] / 100:.2f} "
              f"pawns away from Stockfish. {'Best so far, saved.' if improved else 'No improvement, not saved.'}",
              flush=True)
        if improved:
            best = metrics["mse_vs_engine"]
            os.makedirs(os.path.dirname(os.path.abspath(output)), exist_ok=True)
            torch.save({"hidden": hidden, "epoch": epoch, "model_state_dict": model.state_dict()}, output)
    return {"checkpoint": output, "best_val_mse": best, "train_positions": len(train), "history": history}


def load_value_net(path: str) -> ValueNet:
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    model = ValueNet(checkpoint["hidden"])
    model.load_state_dict(checkpoint["model_state_dict"])
    return model.eval()
