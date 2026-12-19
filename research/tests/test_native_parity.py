"""Native C++ inference must match PyTorch on an exported model.

Needs the `rooksac_nn_probe` executable. Set ROOKSAC_NN_PROBE to its path, or build it into
build/ (cmake --build build --target rooksac_nn_probe); the test is skipped otherwise.
"""

import os
import tempfile
import unittest

import torch

from research.nn.model import PolicyValueNet
from research.nn.native_parity import compare_with_native
from research.nn.value_net import ValueNet
from tools.export_model import export_rks

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def find_probe():
    candidates = [os.environ.get("ROOKSAC_NN_PROBE", "")]
    for build_dir in ("build", "build-audit"):
        for name in ("rooksac_nn_probe", "rooksac_nn_probe.exe"):
            candidates.append(os.path.join(ROOT, build_dir, name))
    return next((c for c in candidates if c and os.path.isfile(c)), None)


FENS = [
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R b Kq - 0 1",
    "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 b - - 0 1",
    "8/1P6/8/8/8/8/6p1/k6K w - - 0 1",
]


@unittest.skipIf(find_probe() is None, "rooksac_nn_probe not built")
class TestNativeParity(unittest.TestCase):
    def test_native_matches_pytorch(self):
        torch.manual_seed(3)
        model = PolicyValueNet(num_blocks=2, channels=32)
        model.train()
        with torch.no_grad():  # give BatchNorm non-trivial running statistics before export
            for _ in range(3):
                model(torch.rand(16, 18, 8, 8))
        model.eval()
        for value_net in (None, ValueNet(48).eval()):  # format version 2, then version 3
            with self.subTest(value_net=value_net is not None), tempfile.TemporaryDirectory() as tmp:
                path = os.path.join(tmp, "parity.rks")
                export_rks(model, path, value_net=value_net)
                result = compare_with_native(model, find_probe(), path, FENS, value_net)
                self.assertTrue(result["passed"], result)


if __name__ == "__main__":
    unittest.main()
