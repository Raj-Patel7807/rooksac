"""Compares an exported `.rks` model run by the native C++ engine with the PyTorch model.

The native side is the `rooksac_nn_probe` executable (built with the engine). It reads FEN
lines on stdin and prints the CNN value (White's perspective), all policy logits and, if the model
has one, the output of the value network.
"""

from __future__ import annotations

import json
import os
import subprocess
from typing import Dict, List, Optional, Sequence

import chess
import numpy as np
import torch

from research.nn.features import fen_to_tensor
from research.nn.value_data import piece_features
from research.nn.value_net import ValueNet

# float32 forward passes differ only by summation order; observed differences are below 1e-6.
VALUE_TOLERANCE = 1e-4
LOGIT_TOLERANCE = 1e-3


def check_probe(probe_path: str) -> None:
    """Raises if the probe is missing or cannot start, before hours of training depend on it."""
    if not os.path.isfile(probe_path):
        raise FileNotFoundError(
            f"Native probe not found at {probe_path}. Build it with: cmake --build build --target rooksac_nn_probe"
        )
    code = subprocess.run([os.path.abspath(probe_path)], stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
                          check=False).returncode
    if code in (0xC0000135, 0xC0000139):  # Windows: a DLL, or an entry point in one, was not found
        raise RuntimeError(f"{probe_path} cannot start: the bin folder of the MinGW compiler that built the engine must "
                           "come first on PATH; see docs/DEVELOPMENT.md")


def run_native_probe(probe_path: str, model_path: str, fens: Sequence[str], timeout: float = 300.0) -> List[Dict]:
    """Runs the probe executable (argument list, no shell) and parses its JSON lines."""
    check_probe(probe_path)
    proc = subprocess.run(
        [os.path.abspath(probe_path), os.path.abspath(model_path)],
        input="\n".join(fens) + "\n",
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Native probe failed (exit {proc.returncode}): {proc.stderr.strip()}")
    rows = [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]
    if len(rows) != len(fens):
        raise RuntimeError(f"Native probe returned {len(rows)} results for {len(fens)} positions")
    return rows


def compare_with_native(model: torch.nn.Module, probe_path: str, model_path: str, fens: Sequence[str],
                        value_net: Optional[ValueNet] = None) -> Dict:
    """Returns the largest value/logit differences and whether they are within tolerance."""
    model.eval()
    with torch.no_grad():
        x = torch.from_numpy(np.stack([fen_to_tensor(f) for f in fens]))
        logits, values = model(x)
    native = run_native_probe(probe_path, model_path, fens)
    native_values = np.array([r["value"] for r in native], dtype=np.float64)
    native_logits = np.array([r["logits"] for r in native], dtype=np.float64)
    if native_logits.shape != tuple(logits.shape):
        raise RuntimeError(f"Logit shape mismatch: native {native_logits.shape} vs reference {tuple(logits.shape)}")
    value_diff = float(np.max(np.abs(native_values - values.squeeze(1).double().numpy())))
    logit_diff = float(np.max(np.abs(native_logits - logits.double().numpy())))
    if value_net is not None:
        boards = [chess.Board(f) for f in fens]
        pieces = torch.tensor([piece_features(b) for b in boards])
        with torch.no_grad():
            expected = value_net(pieces, torch.tensor([int(b.turn) for b in boards])).double().numpy()
        native_net = np.array([r["value_logit"] for r in native], dtype=np.float64)
        value_diff = max(value_diff, float(np.max(np.abs(native_net - expected))))
    same_top = int(np.sum(np.argmax(native_logits, 1) == np.argmax(logits.numpy(), 1)))
    return {
        "positions": len(fens),
        "max_value_abs_diff": value_diff,
        "max_logit_abs_diff": logit_diff,
        "same_top_policy_move": same_top,
        "value_tolerance": VALUE_TOLERANCE,
        "logit_tolerance": LOGIT_TOLERANCE,
        "passed": value_diff <= VALUE_TOLERANCE and logit_diff <= LOGIT_TOLERANCE and same_top == len(fens),
    }
