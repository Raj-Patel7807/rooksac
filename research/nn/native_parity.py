"""Compares an exported `.rks` model run by the native C++ engine with the PyTorch model.

The native side is the `rooksac_nn_probe` executable (built with the engine). It reads FEN
lines on stdin and prints the raw value (White's perspective) and all policy logits.
"""

from __future__ import annotations

import json
import os
import subprocess
from typing import Dict, List, Sequence

import numpy as np
import torch

from research.nn.features import fen_to_tensor

# float32 forward passes differ only by summation order; observed differences are below 1e-6.
VALUE_TOLERANCE = 1e-4
LOGIT_TOLERANCE = 1e-3


def run_native_probe(probe_path: str, model_path: str, fens: Sequence[str], timeout: float = 300.0) -> List[Dict]:
    """Runs the probe executable (argument list, no shell) and parses its JSON lines."""
    if not os.path.isfile(probe_path):
        raise FileNotFoundError(
            f"Native probe not found at {probe_path}. Build it with: cmake --build build --target rooksac_nn_probe"
        )
    proc = subprocess.run(
        [os.path.abspath(probe_path), os.path.abspath(model_path)],
        input="\n".join(fens) + "\n",
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0:
        hint = ""
        if proc.returncode == 0xC0000139:  # Windows: a DLL entry point was not found
            hint = " (the MinGW runtime that built the engine must come first on PATH; see docs/DEVELOPMENT.md)"
        raise RuntimeError(f"Native probe failed (exit {proc.returncode}){hint}: {proc.stderr.strip()}")
    rows = [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]
    if len(rows) != len(fens):
        raise RuntimeError(f"Native probe returned {len(rows)} results for {len(fens)} positions")
    return rows


def compare_with_native(model: torch.nn.Module, probe_path: str, model_path: str, fens: Sequence[str]) -> Dict:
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
