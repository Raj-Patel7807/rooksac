"""
research/nn/dataset.py

PyTorch Dataset for position tensors, move policy targets, and game outcome values.
Supports:
1. In-memory sample dictionaries.
2. Sharded JSONL / JSONL.GZ files loaded lazily per index or indexed via line offsets.
3. Loading directly from dataset_manifest.json or dataset directories.
"""

import gzip
import json
import os
import random
from typing import Dict, Iterator, List, Optional, Tuple

import torch
from torch.utils.data import Dataset, IterableDataset, get_worker_info

from research.nn.features import fen_to_tensor, encode_move


def encode_sample(item: Dict) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    """Turns one position record into (input planes, policy target index, value target).

    The value target is the final game score from White's perspective mapped to [-1, 1]
    (White win 1, draw 0, Black win -1), matching the network's value head and the C++ side.
    """
    x = fen_to_tensor(item["fen"])
    move = item["move"]
    if isinstance(move, str):
        from_sq, to_sq = move[0:2], move[2:4]
        promo = move[4].lower() if len(move) > 4 else None
    elif len(move) == 2:
        from_sq, to_sq = move
        promo = None
    else:
        from_sq, to_sq, promo = move
    move_idx = encode_move(from_sq, to_sq, promo)
    val_target = (float(item["result"]) - 0.5) * 2.0
    return (
        torch.from_numpy(x).float(),
        torch.tensor(move_idx, dtype=torch.long),
        torch.tensor([val_target], dtype=torch.float32),
    )


def iter_shard_records(path: str) -> Iterator[Dict]:
    open_fn = gzip.open if path.endswith(".gz") else open
    with open_fn(path, "rt", encoding="utf-8") as f:
        for line_idx, line in enumerate(f):
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError as err:
                raise ValueError(f"Corrupted JSON in shard {path} line {line_idx}: {err}") from err


def manifest_shard_paths(manifest_path: str, split: str) -> Tuple[List[str], int]:
    """Returns the shard paths and position count of one split in a dataset manifest."""
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    splits = manifest.get("splits", {})
    if split not in splits:
        raise ValueError(f"Split '{split}' not found in manifest. Available: {list(splits.keys())}")
    base_dir = os.path.dirname(manifest_path)
    paths = []
    for name in splits[split].get("shards", []):
        for candidate in (os.path.join(base_dir, "shards", name), os.path.join(base_dir, name)):
            if os.path.exists(candidate):
                paths.append(candidate)
                break
        else:
            raise FileNotFoundError(f"Shard file not found next to manifest: {name}")
    return paths, int(splits[split].get("position_count", 0))


class StreamingShardDataset(IterableDataset):
    """Streams position records from shards without holding the split in memory.

    Shard order is reshuffled every epoch and records pass through a fixed-size shuffle
    buffer, so memory stays bounded by `shuffle_buffer` records. With several DataLoader
    workers each worker reads a disjoint subset of shards.
    """

    def __init__(self, shard_paths: List[str], length: int, shuffle_buffer: int = 0, seed: int = 0):
        self.shard_paths = list(shard_paths)
        self.length = length
        self.shuffle_buffer = shuffle_buffer
        self.seed = seed
        self.epoch = 0

    @classmethod
    def from_manifest(cls, manifest_path: str, split: str, shuffle_buffer: int = 0, seed: int = 0):
        paths, count = manifest_shard_paths(manifest_path, split)
        return cls(paths, count, shuffle_buffer, seed)

    def set_epoch(self, epoch: int) -> None:
        self.epoch = epoch

    def __len__(self) -> int:
        return self.length

    def __iter__(self):
        info = get_worker_info()
        worker_id, num_workers = (info.id, info.num_workers) if info is not None else (0, 1)
        rng = random.Random(f"{self.seed}:{self.epoch}:{worker_id}")
        shards = self.shard_paths[worker_id::num_workers]
        if self.shuffle_buffer > 0:
            rng.shuffle(shards)
        buffer: List[Dict] = []
        for path in shards:
            for record in iter_shard_records(path):
                if self.shuffle_buffer <= 0:
                    yield encode_sample(record)
                    continue
                if len(buffer) < self.shuffle_buffer:
                    buffer.append(record)
                    continue
                idx = rng.randrange(len(buffer))
                yield encode_sample(buffer[idx])
                buffer[idx] = record
        rng.shuffle(buffer)
        for record in buffer:
            yield encode_sample(record)


class ShardedChessDataset(Dataset):
    """
    Indexed sharded chess dataset.
    Loads JSONL / JSONL.GZ files and indexes byte offsets or records for random access.
    For high-performance training, reads records with robust error checking for corrupted lines.
    """

    def __init__(self, shard_paths: Optional[List[str]] = None, samples: Optional[List[Dict]] = None):
        self.samples: List[Dict] = []
        if samples is not None:
            self.samples.extend(samples)

        if shard_paths is not None:
            for p in shard_paths:
                if not os.path.exists(p):
                    raise FileNotFoundError(f"Shard file not found: {p}")
                open_fn = gzip.open if p.endswith(".gz") else open
                try:
                    with open_fn(p, "rt", encoding="utf-8") as f:
                        for line_idx, line in enumerate(f):
                            line = line.strip()
                            if not line:
                                continue
                            try:
                                record = json.loads(line)
                                if "fen" not in record or "move" not in record or "result" not in record:
                                    raise ValueError(f"Missing required fields in shard {p} line {line_idx}")
                                self.samples.append(record)
                            except json.JSONDecodeError as err:
                                raise ValueError(f"Corrupted JSON in shard {p} line {line_idx}: {err}") from err
                except gzip.BadGzipFile as err:
                    raise ValueError(f"Corrupted gzip shard file: {p}") from err

        if len(self.samples) == 0:
            # Allow empty instantiation if explicitly handled by caller, but mark length
            pass

    @classmethod
    def from_manifest(cls, manifest_path: str, split: str = "train") -> "ShardedChessDataset":
        """Loads dataset split directly from dataset_manifest.json and its associated shards."""
        if not os.path.exists(manifest_path):
            raise FileNotFoundError(f"Manifest not found: {manifest_path}")

        base_dir = os.path.dirname(manifest_path)
        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)

        splits = manifest.get("splits", {})
        if split not in splits:
            raise ValueError(f"Split '{split}' not found in manifest. Available: {list(splits.keys())}")

        shard_files = splits[split].get("shards", [])
        if not shard_files:
            # Check if there are no shards in this split
            return cls(samples=[])

        # Shards might be located in shards/ or relative to manifest
        shard_paths = []
        for sf in shard_files:
            candidate1 = os.path.join(base_dir, "shards", sf)
            candidate2 = os.path.join(base_dir, sf)
            if os.path.exists(candidate1):
                shard_paths.append(candidate1)
            elif os.path.exists(candidate2):
                shard_paths.append(candidate2)
            else:
                raise FileNotFoundError(f"Shard file not found in manifest directory: {candidate1} or {candidate2}")

        return cls(shard_paths=shard_paths)

    @classmethod
    def from_directory(cls, data_dir: str, split: str = "train") -> "ShardedChessDataset":
        """Loads dataset split from a directory containing dataset_manifest.json or split shards."""
        if not os.path.isdir(data_dir):
            raise FileNotFoundError(f"Dataset directory not found: {data_dir}")

        manifest_path = os.path.join(data_dir, "dataset_manifest.json")
        if os.path.exists(manifest_path):
            return cls.from_manifest(manifest_path, split=split)

        # Fallback: scan for matching shard files directly in directory or shards/ subdirectory
        shards = []
        for search_path in [data_dir, os.path.join(data_dir, "shards")]:
            if os.path.exists(search_path):
                for f in sorted(os.listdir(search_path)):
                    if f.startswith(f"{split}_shard_") and (f.endswith(".jsonl") or f.endswith(".jsonl.gz")):
                        shards.append(os.path.join(search_path, f))

        if not shards:
            raise FileNotFoundError(f"No shard files found for split '{split}' in {data_dir}")

        return cls(shard_paths=shards)

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int):
        if idx < 0 or idx >= len(self.samples):
            raise IndexError(f"Index {idx} out of range [0, {len(self.samples)})")

        return encode_sample(self.samples[idx])


# Backward-compatibility alias
ChessDataset = ShardedChessDataset
