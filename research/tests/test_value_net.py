"""Value network: evaluated-position extraction, perspective handling and training."""

import os
import tempfile
import unittest

import chess
import numpy as np
import torch

from research.nn.value_data import (CP_LIMIT, NO_PIECE, VALUE_DTYPE, extract_value_data, game_records, game_rejection,
                                    load_split, parse_eval, piece_features)
from research.nn.value_net import ValueNet, load_value_net, targets, train_value_net
from tools.pgn_extract import GameFilter

FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "lichess_2014-01_first300.pgn.zst")


def forward(model, *fens):
    boards = [chess.Board(f) for f in fens]
    with torch.no_grad():
        return model(torch.tensor([piece_features(b) for b in boards]), torch.tensor([int(b.turn) for b in boards]))


class TestValueData(unittest.TestCase):
    def test_eval_comments(self):
        self.assertEqual(parse_eval("{ [%eval 0.34] }"), 34)
        self.assertEqual(parse_eval("{ [%eval -1.5] [%clk 0:01:00] }"), -150)
        self.assertEqual(parse_eval("{ [%eval #3] }"), CP_LIMIT)
        self.assertEqual(parse_eval("{ [%eval #-2] }"), -CP_LIMIT)
        self.assertIsNone(parse_eval("{ [%clk 0:01:00] }"))

    def test_only_quiet_positions_are_kept(self):
        moves = ("1. e4 { [%eval 0.2] } 1... d5?! { [%eval 0.5] } 2. exd5 { [%eval 0.4] } 2... Nf6 { [%eval 0.6] } "
                 "3. Bb5+ { [%eval 0.1] } 3... c6 { [%eval 0.1] } 1-0")
        records = list(game_records(moves, "1-0", skip_opening_ply=0))
        # Dropped: after 1...d5 (a capture follows), after 3.Bb5+ (check), the last move (nothing follows).
        self.assertEqual([(white, cp, result) for _, white, cp, result in records], [(0, 20, 1), (0, 40, 1), (1, 60, 1)])

    def test_meaningless_games_are_rejected(self):
        moves = "1. e4 { [%eval 0.2] } 1... e5 { [%eval 0.2] } 2. Nf3?! { [%eval 0.1] } 2... Nc6 { [%eval 0.2] } 1-0"
        filters = GameFilter(min_ply=4, min_rating=1200, max_rating_gap=400, time_controls=["blitz"])

        def reason(movetext=moves, **changes):
            headers = {"Event": "Rated Blitz game", "Result": "1-0", "WhiteElo": "1500", "BlackElo": "1600",
                       "TimeControl": "300+0", "Termination": "Normal", **changes}
            text = "".join(f'[{k} "{v}"]\n' for k, v in headers.items()) + "\n" + movetext
            return game_rejection(text, movetext, filters)[0]

        self.assertIsNone(reason())
        self.assertEqual(reason(moves.replace("2... Nc6 { [%eval 0.2] } ", "")), "too_few_ply")
        self.assertEqual(reason(TimeControl="60+0"), "time_control_filtered")
        self.assertEqual(reason(Termination="Abandoned"), "termination_filtered")
        self.assertEqual(reason(WhiteElo="1100"), "below_min_rating")
        self.assertEqual(reason(BlackElo="2000"), "rating_gap")
        self.assertEqual(reason(FEN="4k3/8/8/8/8/8/8/4K3 w - - 0 1"), "custom_start_position")
        self.assertEqual(reason(Result="*"), "unknown_result")

    def test_every_game_is_kept_or_counted(self):
        with tempfile.TemporaryDirectory() as tmp:
            counts = extract_value_data([FIXTURE], tmp, filters=GameFilter(min_ply=60), seed=42, train_ratio=0.6,
                                        val_ratio=0.2, workers=1)
        self.assertGreater(counts["games_used"], 0)
        self.assertEqual(counts["games_used"] + sum(counts["rejections"].values()), counts["games_read"])
        self.assertGreater(counts["rejections"]["too_few_ply"], 0)

    def test_sparse_layer_matches_embedding_bag(self):
        model = ValueNet(hidden=8)
        boards = [chess.Board(), chess.Board("4k3/7p/8/8/8/8/PPP5/4K3 b - - 0 1")]
        pieces = torch.tensor([piece_features(b) for b in boards])
        white_to_move = torch.tensor([1, 0])

        def reference(features):
            table = torch.cat([features, torch.zeros(1, 8)])
            flipped = torch.where(pieces == NO_PIECE, pieces, ((pieces + 384) % 768) ^ 56)
            views = [torch.nn.functional.embedding_bag(p, table, mode="sum", padding_idx=NO_PIECE) + model.feature_bias
                     for p in (pieces, flipped)]
            own = torch.stack([views[0][0], views[1][1]])
            other = torch.stack([views[1][0], views[0][1]])
            hidden = torch.cat([own, other], dim=1).clamp(0.0, 1.0).square()
            return model.output(hidden)[[0, 1], [7, 1]]

        model(pieces, white_to_move).sum().backward()
        expected = model.features.detach().clone().requires_grad_()
        reference(expected).sum().backward()
        self.assertTrue(torch.allclose(model(pieces, white_to_move), reference(expected), atol=1e-5))
        self.assertTrue(torch.allclose(model.features.grad, expected.grad, atol=1e-5))

    def test_piece_features_cover_the_board(self):
        features = piece_features(chess.Board())
        self.assertEqual(len(set(features)), 32)
        self.assertIn(8, features)  # white pawn on a2
        self.assertIn((6 + 5) * 64 + 60, features)  # black king on e8
        self.assertEqual(piece_features(chess.Board("4k3/8/8/8/8/8/8/4K3 w - - 0 1")).count(NO_PIECE), 30)

    def test_targets_follow_the_side_to_move(self):
        batch = np.array([([NO_PIECE] * 32, 1, 400, 1), ([NO_PIECE] * 32, 0, 400, 1)], dtype=VALUE_DTYPE)
        white, black = targets(batch, result_weight=0.0)
        self.assertAlmostEqual(float(white), 9 / 11, places=5)  # 400 cp is ten to one
        self.assertAlmostEqual(float(black), -float(white), places=6)


class TestValueNet(unittest.TestCase):
    def test_mirrored_positions_score_the_same(self):
        torch.manual_seed(1)
        board = chess.Board("r1bqk2r/pp2bppp/2n1pn2/2pp4/3P4/2N1PN2/PPP1BPPP/R1BQK2R w KQkq - 0 7")
        original, mirrored = forward(ValueNet(16), board.fen(), board.mirror().fen())
        self.assertAlmostEqual(float(original), float(mirrored), places=5)

    def test_training_learns_and_reloads(self):
        with tempfile.TemporaryDirectory() as tmp:
            counts = extract_value_data([FIXTURE], tmp, filters=GameFilter(skip_opening_ply=6), seed=42, train_ratio=0.6, val_ratio=0.2, workers=1)
            self.assertEqual(counts["train"], len(load_split(tmp, "train")))
            path = os.path.join(tmp, "best.pt")
            result = train_value_net(tmp, path, hidden=16, epochs=3, batch_size=64, lr=5e-3, result_weight=0.2, seed=1)
            losses = [h["train_loss"] for h in result["history"]]
            self.assertLess(losses[-1], losses[0])
            self.assertEqual(load_value_net(path).hidden, 16)


if __name__ == "__main__":
    unittest.main()
