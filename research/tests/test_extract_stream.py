"""Tests for the streaming extractor on a compressed fixture of real Lichess games.

The fixture holds the first 300 games of the January 2014 Lichess standard rated database
(CC0) followed by one deliberately truncated game.
"""

import gzip
import json
import os
import tempfile
import unittest

import chess

from research.nn.features import decode_move, encode_move, parse_uci_move
from research.nn.dataset import StreamingShardDataset
from tools.pgn_extract import GameFilter, extract_dataset, iter_game_texts, open_pgn_text, time_control_category

FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "lichess_2014-01_first300.pgn.zst")

SPECIAL_MOVES_PGN = """[Event "Rated Blitz game"]
[White "w"]
[Black "b"]
[Result "1/2-1/2"]
[WhiteElo "2000"]
[BlackElo "2000"]
[TimeControl "300+0"]

1. e4 a6 2. e5 d5 3. exd6 Nf6 4. dxc7 Qd7 5. cxb8=N e5 6. Nf3 Bd6 7. Bd3 O-O 8. O-O b5 9. Nxd7 Bxd7 1/2-1/2

[Event "Rated Blitz game"]
[White "w2"]
[Black "b2"]
[Result "0-1"]
[WhiteElo "2000"]
[BlackElo "2000"]
[TimeControl "300+0"]

1. d4 e5 2. Nc3 exd4 3. Bf4 dxc3 4. Qd2 cxb2 5. e3 bxa1=Q+ 6. Ke2 Qxa2 7. Nf3 Nc6 0-1
"""


def read_positions(out_dir):
    with open(os.path.join(out_dir, "dataset_manifest.json"), encoding="utf-8") as f:
        manifest = json.load(f)
    rows = {}
    for split, info in manifest["splits"].items():
        rows[split] = []
        for name in info["shards"]:
            with gzip.open(os.path.join(out_dir, "shards", name), "rt", encoding="utf-8") as f:
                rows[split].extend(json.loads(line) for line in f)
    return manifest, rows


class TestStreamingExtraction(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.tmp.cleanup()

    def out(self, name):
        return os.path.join(self.tmp.name, name)

    def test_compressed_input_counts_every_game(self):
        extract_dataset([FIXTURE], self.out("all"), GameFilter())
        with open(os.path.join(self.out("all"), "data_quality_report.json"), encoding="utf-8") as f:
            report = json.load(f)
        self.assertEqual(report["total_parsed_games"], 301)
        self.assertEqual(report["rejection_breakdown"].get("truncated_game"), 1)
        self.assertEqual(report["total_valid_games"] + report["rejected_games"], 301)

    def test_filters_report_reasons(self):
        filters = GameFilter(rated_only=True, time_controls=["blitz", "rapid", "classical"], min_rating=1600)
        extract_dataset([FIXTURE], self.out("f"), filters)
        with open(os.path.join(self.out("f"), "data_quality_report.json"), encoding="utf-8") as f:
            report = json.load(f)
        reasons = report["rejection_breakdown"]
        self.assertGreater(reasons.get("time_control_filtered", 0), 0)
        self.assertGreater(reasons.get("below_min_rating", 0), 0)
        self.assertGreater(report["total_valid_games"], 0)
        self.assertEqual(report["total_valid_games"] + report["rejected_games"], 301)
        self.assertNotIn("bullet", report["time_control_distribution"])

    def test_labels_moves_and_perspective(self):
        extract_dataset([FIXTURE], self.out("labels"), GameFilter(skip_opening_ply=0))
        manifest, rows = read_positions(self.out("labels"))
        sides = set()
        for split_rows in rows.values():
            for row in split_rows:
                board = chess.Board(row["fen"])
                move = chess.Move.from_uci(row["move"])
                self.assertIn(move, board.legal_moves)
                self.assertEqual(row["stm"], "w" if board.turn == chess.WHITE else "b")
                self.assertIn(row["result"], (0.0, 0.5, 1.0))
                idx = encode_move(*parse_uci_move(row["move"]))
                frm, to, promo = decode_move(idx)
                self.assertEqual(frm + to, row["move"][:4])
                if promo is not None:
                    self.assertEqual(promo, row["move"][4])
                sides.add(row["stm"])
        self.assertEqual(sides, {"w", "b"})
        self.assertEqual(manifest["totals"]["total_positions"], sum(len(r) for r in rows.values()))

    def test_split_is_game_level_and_reproducible(self):
        m1 = extract_dataset([FIXTURE], self.out("w1"), GameFilter(), workers=1, seed=7)
        m2 = extract_dataset([FIXTURE], self.out("w2"), GameFilter(), workers=2, seed=7, batch_games=50)
        self.assertEqual(m1["shard_checksums"], m2["shard_checksums"])
        self.assertEqual(m1["game_id_checksums"], m2["game_id_checksums"])
        _, rows = read_positions(self.out("w1"))
        ids = {s: {r["game_id"] for r in rs} for s, rs in rows.items()}
        self.assertTrue(ids["train"].isdisjoint(ids["val"]))
        self.assertTrue(ids["train"].isdisjoint(ids["test"]))
        self.assertTrue(ids["val"].isdisjoint(ids["test"]))
        m3 = extract_dataset([FIXTURE], self.out("w3"), GameFilter(), seed=8)
        self.assertNotEqual(m1["game_id_checksums"], m3["game_id_checksums"])

    def test_sampling_and_game_limit(self):
        full = extract_dataset([FIXTURE], self.out("full"), GameFilter())
        half = extract_dataset([FIXTURE], self.out("half"), GameFilter(sample_rate=0.5))
        capped = extract_dataset([FIXTURE], self.out("cap"), GameFilter(max_positions_per_game=5))
        limited = extract_dataset([FIXTURE], self.out("lim"), GameFilter(), max_games=20)
        total = full["totals"]["total_positions"]
        self.assertLess(half["totals"]["total_positions"], 0.6 * total)
        self.assertGreater(half["totals"]["total_positions"], 0.4 * total)
        self.assertLessEqual(capped["totals"]["total_positions"], 5 * capped["totals"]["total_valid_games"])
        self.assertEqual(limited["totals"]["total_valid_games"], 20)

    def test_special_moves_extracted(self):
        path = self.out("special.pgn")
        with open(path, "w", encoding="utf-8") as f:
            f.write(SPECIAL_MOVES_PGN)
        extract_dataset([path], self.out("sp"), GameFilter(skip_opening_ply=0, min_ply=1),
                        train_ratio=1.0, val_ratio=0.0, test_ratio=0.0)
        _, rows = read_positions(self.out("sp"))
        moves = {r["move"]: r for r in rows["train"]}
        self.assertIn("e5d6", moves)  # en passant
        self.assertEqual(chess.Board(moves["e5d6"]["fen"]).ep_square, chess.D6)
        self.assertIn("c7b8n", moves)  # underpromotion with capture
        self.assertIn("b2a1q", moves)  # black queen promotion
        self.assertIn("e1g1", moves)  # white short castle
        self.assertIn("e8g8", moves)  # black short castle
        self.assertEqual(moves["e5d6"]["result"], 0.5)
        self.assertEqual(moves["b2a1q"]["result"], 0.0)

    def test_streaming_dataset_covers_split_and_reshuffles(self):
        extract_dataset([FIXTURE], self.out("ds"), GameFilter(), shard_size_positions=500)
        manifest = os.path.join(self.out("ds"), "dataset_manifest.json")
        ds = StreamingShardDataset.from_manifest(manifest, "train", shuffle_buffer=200, seed=1)
        ds.set_epoch(1)
        first = [int(policy) for _, policy, _ in ds]
        ds.set_epoch(2)
        second = [int(policy) for _, policy, _ in ds]
        plain = [int(policy) for _, policy, _ in StreamingShardDataset.from_manifest(manifest, "train")]
        self.assertEqual(len(first), len(ds))
        self.assertEqual(sorted(first), sorted(plain))
        self.assertEqual(sorted(second), sorted(plain))
        self.assertNotEqual(first, second)

    def test_missing_input_fails_clearly(self):
        with self.assertRaises(FileNotFoundError):
            extract_dataset([self.out("absent.pgn.zst")], self.out("x"), GameFilter())

    def test_time_control_categories(self):
        self.assertEqual(time_control_category("60+0"), "bullet")
        self.assertEqual(time_control_category("180+2"), "blitz")
        self.assertEqual(time_control_category("600+0"), "rapid")
        self.assertEqual(time_control_category("1800+30"), "classical")
        self.assertEqual(time_control_category("-"), "correspondence")
        self.assertEqual(time_control_category("?"), "unknown")

    def test_max_games_is_shared_between_archives(self):
        with open_pgn_text(FIXTURE) as handle:
            games = list(iter_game_texts(handle))
        paths = []
        for name, part in (("january", games[:5]), ("february", games[5:150]), ("march", games[150:])):
            paths.append(os.path.join(self.tmp.name, f"{name}.pgn"))
            with open(paths[-1], "w", encoding="utf-8") as f:
                f.write("\n".join(part))
        manifest = extract_dataset(paths, self.out("shared"), GameFilter(min_ply=1), max_games=60)
        kept = [i["games_accepted"] for i in manifest["inputs"]]
        self.assertEqual(sum(kept), 60)
        self.assertLessEqual(kept[0], 5)  # too small for its share of 20
        self.assertLessEqual(abs(kept[1] - kept[2]), 1)  # the others make up for it equally


if __name__ == "__main__":
    unittest.main()
