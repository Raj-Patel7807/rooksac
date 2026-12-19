"""One-command training pipeline: Lichess `.pgn.zst` archives -> verified `.rks` model.

    uv run python -m research.pipeline run --config research/configs/lichess.toml
    uv run python -m research.pipeline run --smoke-test          # tiny bundled fixture, ~1 min

Stages, in order: validate -> extract -> train -> evaluate -> value_data -> value_train -> export
-> verify -> report. The first four produce the policy CNN; the value stages train the small value
network on Stockfish evaluations found in the same archives; export merges both into one file.
Each stage can also be run on its own (`python -m research.pipeline train ...`).

Every completed stage writes `stages/<name>.json` with a fingerprint of its configuration and
of the stages it depends on. A later run skips a stage whose fingerprint matches, refuses to
touch a stage whose outputs exist with a different fingerprint unless `--force` is given, and
`--resume` continues an interrupted training run from its last checkpoint. All console output
is also written to `logs/pipeline.log` in the run directory.
"""

from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import tomllib
from importlib import metadata as importlib_metadata
from typing import Any, Callable, Dict, List, Optional

from research.progress import Progress, duration, print_rejections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGES = ("validate", "extract", "train", "evaluate", "value_data", "value_train", "export", "verify", "report")
STAGE_TEXT = {
    "validate": "Checking that every game archive is present and readable.",
    "extract": "Choosing good human games from every archive, for the network that suggests moves.",
    "train": "Teaching the move network to guess what strong players played.",
    "evaluate": "Testing the move network on games it has never seen.",
    "value_data": "Collecting positions with Stockfish scores, for the network that judges who is better.",
    "value_train": "Teaching the value network to judge positions the way Stockfish does.",
    "export": "Packing both networks into one model file for the engine.",
    "verify": "Checking that the C++ engine computes the same numbers as Python.",
    "report": "Writing the report.",
}
SMOKE_FIXTURE = os.path.join(ROOT, "research", "tests", "fixtures", "lichess_2014-01_first300.pgn.zst")

DEFAULT_CONFIG: Dict[str, Dict[str, Any]] = {
    "data": {
        "inputs": [],
        "source_name": "Lichess standard rated games",
        "license": "CC0 1.0 (database.lichess.org)",
        "max_games": None,
        "workers": max(1, (os.cpu_count() or 2) - 1),
        "shard_size": 100_000,
        "seed": 42,
        "train_ratio": 0.9,
        "val_ratio": 0.05,
        "test_ratio": 0.05,
    },
    "filters": {
        "rated_only": True,
        "time_controls": ["blitz", "rapid", "classical"],
        "min_rating": 1800,
        "max_rating": None,
        "max_rating_gap": None,
        "results": ["1-0", "0-1", "1/2-1/2"],
        "exclude_terminations": ["Abandoned", "Rules infraction"],
        "date_from": None,
        "date_to": None,
        "min_ply": 20,
        "max_ply": 300,
        "skip_opening_ply": 8,
        "sample_rate": 0.3,
        "max_positions_per_game": 24,
    },
    "model": {"blocks": 4, "channels": 32},
    "train": {
        "epochs": 4,
        "batch_size": 256,
        "lr": 1e-3,
        "weight_decay": 1e-4,
        "value_weight": 1.0,
        "patience": 2,
        "shuffle_buffer": 200_000,
        "num_workers": 0,
        "device": "auto",
    },
    "evaluate": {"max_positions": 50_000, "batch_size": 512},
    "value": {
        "inputs": [],  # archives with [%eval] comments; empty means data.inputs
        "train_ratio": 0.96,
        "val_ratio": 0.02,
        "hidden": 256,
        "epochs": 8,
        "batch_size": 16_384,
        "lr": 2e-3,
        "result_weight": 0.2,
    },
    "value_filters": {
        "rated_only": True,
        "time_controls": ["blitz", "rapid", "classical"],
        "min_rating": 1200,
        "max_rating": None,
        "max_rating_gap": 400,
        "exclude_terminations": ["Abandoned", "Rules infraction"],
        "min_ply": 20,
        "max_ply": 300,
        "skip_opening_ply": 6,
    },
    "verify": {"probe": "build/rooksac_nn_probe", "positions": 64},
}

SMOKE_OVERRIDES: Dict[str, Dict[str, Any]] = {
    "data": {"inputs": [SMOKE_FIXTURE], "max_games": 150, "workers": 1, "shard_size": 2_000,
             "train_ratio": 0.8, "val_ratio": 0.1, "test_ratio": 0.1},
    "filters": {"min_rating": None, "time_controls": None, "min_ply": 10, "skip_opening_ply": 4,
                "sample_rate": 1.0, "max_positions_per_game": None},
    "model": {"blocks": 1, "channels": 16},
    "train": {"epochs": 2, "batch_size": 64, "shuffle_buffer": 2_000, "patience": 2},
    "evaluate": {"max_positions": 2_000, "batch_size": 256},
    "value": {"train_ratio": 0.6, "val_ratio": 0.2, "hidden": 32, "epochs": 2, "batch_size": 128},
    "value_filters": {"min_rating": None, "time_controls": None, "max_rating_gap": None},
    "verify": {"positions": 16},
}


class PipelineError(RuntimeError):
    pass


EXPECTED_ERRORS = (PipelineError, FileNotFoundError, ValueError, RuntimeError)


# ─── Config and bookkeeping ─────────────────────────────────────────────────────────


def load_config(path: Optional[str], smoke: bool) -> Dict[str, Dict[str, Any]]:
    config = json.loads(json.dumps(DEFAULT_CONFIG))
    layers: List[Dict[str, Dict[str, Any]]] = []
    if path:
        if not os.path.isfile(path):
            raise PipelineError(f"Config file not found: {path}")
        with open(path, "rb") as f:
            layers.append(tomllib.load(f))
    if smoke:
        layers.append(SMOKE_OVERRIDES)
    for layer in layers:
        for section, values in layer.items():
            if section not in config:
                raise PipelineError(f"Unknown config section [{section}]")
            for key, value in values.items():
                if key not in config[section]:
                    raise PipelineError(f"Unknown config key {section}.{key}")
                config[section][key] = value
    return config


def fingerprint(*parts: Any) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]


def sha256_file(path: str) -> str:
    hasher = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            hasher.update(chunk)
    return hasher.hexdigest()


class Run:
    """Paths, stage markers and logging for one run directory."""

    def __init__(self, run_dir: str, config: Dict, force: bool, resume: bool, smoke: bool):
        self.dir = os.path.abspath(run_dir)
        self.config = config
        self.force = force
        self.resume = resume
        self.smoke = smoke
        self.data_dir = os.path.join(self.dir, "data")
        self.train_dir = os.path.join(self.dir, "train")
        self.model_path = os.path.join(self.dir, "model", "rooksac_policy_value.rks")

    def path(self, *parts: str) -> str:
        return os.path.join(self.dir, *parts)

    def marker(self, stage: str) -> Optional[Dict]:
        path = self.path("stages", f"{stage}.json")
        if not os.path.isfile(path):
            return None
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def complete(self, stage: str, fp: str, result: Dict) -> None:
        os.makedirs(self.path("stages"), exist_ok=True)
        with open(self.path("stages", f"{stage}.json"), "w", encoding="utf-8") as f:
            json.dump({"stage": stage, "fingerprint": fp, "completed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                       "result": result}, f, indent=2)

    def result(self, stage: str) -> Dict:
        marker = self.marker(stage)
        if marker is None:
            raise PipelineError(f"Stage '{stage}' has not completed in {self.dir}; run it first")
        return marker["result"]


class _Tee:
    def __init__(self, *streams):
        self.streams = streams

    def write(self, text: str) -> int:
        for s in self.streams:
            s.write(text)
            s.flush()
        return len(text)

    def flush(self) -> None:
        for s in self.streams:
            s.flush()


# ─── Stages ─────────────────────────────────────────────────────────────────────────


def resolve_inputs(patterns: List[str]) -> List[str]:
    files: List[str] = []
    for pattern in patterns:
        matches = sorted(glob.glob(pattern))
        if not matches:
            raise PipelineError(f"No input files match '{pattern}'")
        files.extend(matches)
    if not files:
        raise PipelineError("No inputs configured: set data.inputs in the config or pass --input")
    return [os.path.abspath(f) for f in dict.fromkeys(files)]


def looks_like_zstd(head: bytes) -> bool:
    """True for a zstd frame or a skippable frame (Lichess archives start with one)."""
    if head == b"\x28\xb5\x2f\xfd":
        return True
    return len(head) == 4 and head[1:] == b"\x2a\x4d\x18" and 0x50 <= head[0] <= 0x5F


def stage_validate(run: Run) -> Dict:
    inputs = resolve_inputs(run.config["data"]["inputs"])
    checked = []
    for path in inputs:
        with open(path, "rb") as f:
            head = f.read(4)
        if path.endswith(".zst") and not looks_like_zstd(head):
            raise PipelineError(f"Not a zstd file: {path}")
        if path.endswith(".gz") and head[:2] != b"\x1f\x8b":
            raise PipelineError(f"Not a gzip file: {path}")
        if not path.endswith((".pgn", ".pgn.gz", ".pgn.zst")):
            raise PipelineError(f"Unsupported input type (expected .pgn, .pgn.gz or .pgn.zst): {path}")
        print(f"  {os.path.basename(path)} ({os.path.getsize(path) / 1e6:.0f} MB)", flush=True)
        checked.append({"path": path, "name": os.path.basename(path), "bytes": os.path.getsize(path),
                        "sha256": sha256_file(path)})
    print(f"  {len(checked)} archive(s), {sum(i['bytes'] for i in checked) / 1e9:.1f} GB in total")
    return {"inputs": checked}


def stage_extract(run: Run) -> Dict:
    from tools.pgn_extract import GameFilter, extract_dataset

    inputs = [i["path"] for i in run.result("validate")["inputs"]]
    data = run.config["data"]
    filters = GameFilter(**run.config["filters"])
    partial = run.data_dir + ".partial"
    shutil.rmtree(partial, ignore_errors=True)
    bar = Progress("Reading games")

    def progress(p: Dict) -> None:
        bar.update(p["fraction"], f"{p['file']} | {p['games_read']:,} games read, {p['accepted']:,} kept")
        if p["file_done"]:
            print(f"  Finished {p['file']}: {p['file_games_read']:,} games read, {p['file_accepted']:,} kept", flush=True)

    manifest = extract_dataset(
        inputs, partial, filters,
        train_ratio=data["train_ratio"], val_ratio=data["val_ratio"], test_ratio=data["test_ratio"],
        seed=data["seed"], workers=data["workers"], max_games=data["max_games"],
        shard_size_positions=data["shard_size"], source_name=data["source_name"], license_str=data["license"],
        progress=progress,
    )
    totals = manifest["totals"]
    print(f"  {totals['total_valid_games']:,} games kept, giving {totals['total_positions']:,} positions. "
          "The others were left out because:")
    with open(os.path.join(partial, "data_quality_report.json"), encoding="utf-8") as f:
        print_rejections(json.load(f)["rejection_breakdown"])
    for split in ("train", "val", "test"):
        if manifest["splits"][split]["position_count"] == 0:
            raise PipelineError(f"Extraction produced no {split} positions; loosen the filters or add data")
    shutil.rmtree(run.data_dir, ignore_errors=True)
    os.replace(partial, run.data_dir)
    manifest_path = os.path.join(run.data_dir, "dataset_manifest.json")
    return {"manifest": manifest_path, "manifest_sha256": sha256_file(manifest_path),
            "totals": manifest["totals"],
            "splits": {s: {k: v for k, v in i.items() if k != "shards"} for s, i in manifest["splits"].items()}}


def _build_model(run: Run):
    from research.nn.model import PolicyValueNet

    return PolicyValueNet(in_channels=18, num_blocks=run.config["model"]["blocks"],
                          channels=run.config["model"]["channels"])


def stage_train(run: Run) -> Dict:
    from research.nn.dataset import StreamingShardDataset
    from research.nn.train import run_training_pipeline

    extract = run.result("extract")
    manifest = extract["manifest"]
    t = run.config["train"]
    seed = run.config["data"]["seed"]
    resume_from = None
    last = os.path.join(run.train_dir, "last.pt")
    if os.path.exists(last):
        if run.resume:
            resume_from = last
        elif not run.force:
            raise PipelineError(f"{run.train_dir} already holds checkpoints; use --resume to continue or --force to restart")
        else:
            shutil.rmtree(run.train_dir)
    train_ds = StreamingShardDataset.from_manifest(manifest, "train", shuffle_buffer=t["shuffle_buffer"], seed=seed)
    val_ds = StreamingShardDataset.from_manifest(manifest, "val")
    summary = run_training_pipeline(
        train_dataset=train_ds, val_dataset=val_ds, test_dataset=None, output_dir=run.train_dir,
        epochs=t["epochs"], batch_size=t["batch_size"], lr=t["lr"], weight_decay=t["weight_decay"],
        value_weight=t["value_weight"], num_blocks=run.config["model"]["blocks"],
        channels=run.config["model"]["channels"], num_workers=t["num_workers"], patience=t["patience"],
        seed=seed, resume_checkpoint=resume_from, is_smoke_test=run.smoke,
        dataset_manifest_checksum=extract["manifest_sha256"], device=t["device"],
    )
    best = os.path.join(run.train_dir, "best.pt")
    import torch

    epochs_run = int(torch.load(os.path.join(run.train_dir, "last.pt"), map_location="cpu", weights_only=False)["epoch"])
    best_ckpt = torch.load(best, map_location="cpu", weights_only=False)
    return {"best_checkpoint": best, "best_checkpoint_sha256": sha256_file(best),
            "best_epoch": int(best_ckpt["epoch"]), "best_val_loss": float(best_ckpt["best_metric"]),
            "epochs_run": epochs_run,
            "history": summary["history"], "device": summary["config"].get("device")}


def _load_best(run: Run):
    import torch

    model = _build_model(run)
    checkpoint = torch.load(run.result("train")["best_checkpoint"], map_location="cpu", weights_only=False)
    model.load_state_dict(checkpoint["model_state_dict"])
    model.eval()
    return model


def stage_evaluate(run: Run) -> Dict:
    from research.nn.evaluate import evaluate_split
    from research.nn.train import resolve_device

    device = resolve_device(run.config["train"]["device"])
    model = _load_best(run).to(device)
    e = run.config["evaluate"]
    metrics = evaluate_split(model, run.result("extract")["manifest"], "test",
                             max_positions=e["max_positions"], batch_size=e["batch_size"], device=device)
    with open(run.path("evaluation.json"), "w", encoding="utf-8") as f:
        json.dump(metrics, f, indent=2)
    print(f"  On {metrics['positions']:,} unseen positions its first choice was the played move "
          f"{metrics['legal_top1_acc']:.1%} of the time; the played move was in its top five {metrics['legal_top5_acc']:.1%}.")
    return metrics


def stage_value_data(run: Run) -> Dict:
    from research.nn.value_data import extract_value_data
    from tools.pgn_extract import GameFilter

    v = run.config["value"]
    data_dir = run.path("value", "data")
    shutil.rmtree(data_dir, ignore_errors=True)
    inputs = resolve_inputs(v["inputs"]) if v["inputs"] else [i["path"] for i in run.result("validate")["inputs"]]
    counts = extract_value_data(inputs, data_dir, filters=GameFilter(**run.config["value_filters"]), seed=run.config["data"]["seed"],
                                train_ratio=v["train_ratio"], val_ratio=v["val_ratio"], workers=run.config["data"]["workers"])
    for split in ("train", "val", "test"):
        if counts[split] == 0:
            raise PipelineError(f"No evaluated positions in the {split} split; add archives that contain [%eval] comments")
    return {"dir": data_dir, "inputs": [os.path.basename(p) for p in inputs], **counts}


def stage_value_train(run: Run) -> Dict:
    from research.nn.value_data import load_split
    from research.nn.value_net import evaluate_value_net, load_value_net, train_value_net

    v = run.config["value"]
    data_dir = run.result("value_data")["dir"]
    result = train_value_net(data_dir, run.path("value", "best.pt"), hidden=v["hidden"], epochs=v["epochs"],
                             batch_size=v["batch_size"], lr=v["lr"], result_weight=v["result_weight"],
                             seed=run.config["data"]["seed"])
    result["test_metrics"] = evaluate_value_net(load_value_net(result["checkpoint"]), load_split(data_dir, "test"))
    test = result["test_metrics"]
    print(f"  On {test['positions']:,} unseen positions: error {test['mse_vs_engine']:.4f}, typically "
          f"{test['median_cp_error_within_300cp'] / 100:.2f} pawns away from Stockfish. In decided games it favoured the "
          f"winner {test['decisive_sign_accuracy']:.0%} of the time.")
    return result


def stage_export(run: Run) -> Dict:
    from research.nn.features import VOCAB_SIZE, VOCAB_VERSION
    from research.nn.value_net import load_value_net
    from tools.export_model import export_rks

    if os.path.exists(run.model_path) and not run.force:
        raise PipelineError(f"{run.model_path} already exists; pass --force to replace it")
    evaluation = run.result("evaluate")
    train = run.result("train")
    value = run.result("value_train")
    meta = {
        "is_smoke_test": run.smoke,
        "feature_schema_version": "18 planes v2",
        "action_vocab_version": VOCAB_VERSION,
        "action_vocab_size": VOCAB_SIZE,
        "value_perspective": "White, -1..1",
        "training_config": run.config["train"],
        "model_config": run.config["model"],
        "data_filters": run.config["filters"],
        "dataset_manifest_sha256": run.result("extract")["manifest_sha256"],
        "source_inputs": [{k: i[k] for k in ("name", "sha256")} for i in run.result("validate")["inputs"]],
        "best_val_loss": train["best_val_loss"],
        "value_config": {k: x for k, x in run.config["value"].items() if k != "inputs"},
        "value_filters": run.config["value_filters"],
        "value_inputs": run.result("value_data")["inputs"],
        "value_test_metrics": value["test_metrics"],
        "test_metrics": {k: evaluation[k] for k in ("positions", "policy_top1_acc", "legal_top1_acc",
                                                    "legal_top5_acc", "value_mse", "result_accuracy",
                                                    "decisive_sign_accuracy")},
    }
    export_rks(_load_best(run), run.model_path, metadata_extra=meta, checkpoint_path=train["best_checkpoint"],
               value_net=load_value_net(value["checkpoint"]))
    return {"model": run.model_path, "sha256": sha256_file(run.model_path), "bytes": os.path.getsize(run.model_path)}


def probe_path(run: Run) -> str:
    probe = os.environ.get("ROOKSAC_NN_PROBE") or run.config["verify"]["probe"]
    if os.name == "nt" and not probe.endswith(".exe"):
        probe += ".exe"
    return probe if os.path.isabs(probe) else os.path.join(ROOT, probe)


def stage_verify(run: Run) -> Dict:
    from research.nn.dataset import iter_shard_records, manifest_shard_paths
    from research.nn.native_parity import compare_with_native
    from research.nn.value_net import load_value_net

    probe = probe_path(run)
    fens: List[str] = []
    paths, _ = manifest_shard_paths(run.result("extract")["manifest"], "test")
    for path in paths:
        for record in iter_shard_records(path):
            fens.append(record["fen"])
            if len(fens) >= run.config["verify"]["positions"]:
                break
        if len(fens) >= run.config["verify"]["positions"]:
            break
    result = compare_with_native(_load_best(run), probe, run.result("export")["model"], fens,
                                 load_value_net(run.result("value_train")["checkpoint"]))
    with open(run.path("parity.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    if not result["passed"]:
        raise PipelineError(f"Native inference does not match PyTorch: {result}")
    print(f"  {result['positions']} positions compared: the engine and Python agree.")
    return result


def _package_versions() -> Dict[str, str]:
    versions = {"python": platform.python_version()}
    for name in ("torch", "numpy", "chess", "zstandard"):
        try:
            versions[name] = importlib_metadata.version(name)
        except importlib_metadata.PackageNotFoundError:
            versions[name] = "not installed"
    return versions


def _git_commit() -> str:
    try:
        out = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=False)
        dirty = subprocess.run(["git", "status", "--porcelain"], cwd=ROOT, capture_output=True, text=True, check=False)
        return out.stdout.strip() + ("-dirty" if dirty.stdout.strip() else "") if out.returncode == 0 else "unknown"
    except OSError:
        return "unknown"


def stage_report(run: Run) -> Dict:
    stages = {s: run.marker(s) for s in STAGES[:-1]}
    manifest = {
        "smoke_test": run.smoke,
        "git_commit": _git_commit(),
        "platform": platform.platform(),
        "packages": _package_versions(),
        "config": run.config,
        "stages": {s: {"fingerprint": m["fingerprint"], "completed_at": m["completed_at"]} for s, m in stages.items() if m},
        "inputs": run.result("validate")["inputs"],
        "dataset": run.result("extract"),
        "training": {k: v for k, v in run.result("train").items() if k != "history"},
        "evaluation": run.result("evaluate"),
        "value_data": run.result("value_data"),
        "value_training": run.result("value_train"),
        "model": run.result("export"),
        "native_parity": run.result("verify"),
    }
    with open(run.path("run_manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, default=str)

    ev = manifest["evaluation"]
    totals = manifest["dataset"]["totals"]
    lines = [
        "# RookSac training run" + (" (SMOKE TEST: fixture data, not a usable model)" if run.smoke else ""),
        "",
        f"- Commit: `{manifest['git_commit']}`",
        f"- Inputs: {', '.join(i['name'] for i in manifest['inputs'])}",
        f"- Games: {totals['total_parsed_games']} read, {totals['total_valid_games']} accepted, "
        f"{totals['total_positions']} positions",
        f"- Splits (games / positions): " + ", ".join(
            f"{s} {v['game_count']} / {v['position_count']}" for s, v in manifest["dataset"]["splits"].items()),
        f"- Model: {run.config['model']['blocks']} blocks x {run.config['model']['channels']} channels, "
        f"{manifest['training']['epochs_run']} epochs on {manifest['training']['device']}, "
        f"best validation loss {manifest['training']['best_val_loss']:.4f}",
        "",
        f"## Test split ({ev['positions']} positions)",
        "",
        "| Metric | Value |",
        "| --- | --- |",
    ]
    for key in ("policy_loss", "policy_top1_acc", "policy_top5_acc", "legal_top1_acc", "legal_top5_acc",
                "value_mse", "value_mae", "result_accuracy", "decisive_sign_accuracy", "value_calibration_error"):
        lines.append(f"| {key} | {ev[key]} |")
    lines += ["", "| Phase | Positions | Legal top-1 | Value MSE |", "| --- | --- | --- | --- |"]
    lines += [f"| {k} | {v['positions']} | {v['legal_top1_acc']} | {v['value_mse']} |" for k, v in ev["by_phase"].items()]
    lines += ["", "| Rating | Positions | Legal top-1 | Value MSE |", "| --- | --- | --- | --- |"]
    lines += [f"| {k} | {v['positions']} | {v['legal_top1_acc']} | {v['value_mse']} |" for k, v in ev["by_rating"].items()]
    value = manifest["value_training"]
    lines += ["", f"## Value network ({value['train_positions']} training positions, "
              f"{run.config['value']['hidden']} hidden units)", "", "| Test metric | Value |", "| --- | --- |"]
    lines += [f"| {k} | {v:.4f} |" if isinstance(v, float) else f"| {k} | {v} |" for k, v in value["test_metrics"].items()]
    parity = manifest["native_parity"]
    lines += [
        "",
        f"## Export",
        "",
        f"- `{manifest['model']['model']}` ({manifest['model']['bytes']} bytes, sha256 `{manifest['model']['sha256']}`)",
        f"- Native C++ vs PyTorch on {parity['positions']} test positions: max value difference "
        f"{parity['max_value_abs_diff']:.2e}, max logit difference {parity['max_logit_abs_diff']:.2e}, "
        f"{'passed' if parity['passed'] else 'FAILED'}",
        "",
    ]
    with open(run.path("report.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return {"report": run.path("report.md"), "manifest": run.path("run_manifest.json")}


STAGE_FUNCS: Dict[str, Callable[[Run], Dict]] = {
    "validate": stage_validate, "extract": stage_extract, "train": stage_train, "evaluate": stage_evaluate,
    "value_data": stage_value_data, "value_train": stage_value_train, "export": stage_export, "verify": stage_verify,
    "report": stage_report,
}


def stage_fingerprint(run: Run, stage: str) -> str:
    """Hash of what a stage's output depends on: its own config plus its upstream stages."""
    c = run.config
    own = {
        "validate": [c["data"]["inputs"]],
        "extract": [c["data"], c["filters"]],
        "train": [c["model"], {k: v for k, v in c["train"].items() if k not in ("log_every", "num_workers", "device")}],
        "evaluate": [c["evaluate"]],
        "value_data": [{k: c["value"][k] for k in ("inputs", "train_ratio", "val_ratio")}, c["value_filters"]],
        "value_train": [c["value"]],
        "export": [],
        "verify": [c["verify"]],
        "report": [],
    }[stage]
    upstream = []
    for prev in STAGES[: STAGES.index(stage)]:
        marker = run.marker(prev)
        upstream.append(marker["fingerprint"] if marker else None)
    return fingerprint(stage, own, upstream, run.smoke)


def run_stages(run: Run, stages: List[str], dry_run: bool) -> None:
    if len(stages) > 1 and not dry_run:
        from research.nn.native_parity import check_probe

        check_probe(probe_path(run))  # needed by the verify stage, hours from now
    for stage in stages:
        fp = stage_fingerprint(run, stage)
        marker = run.marker(stage)
        if marker and marker["fingerprint"] == fp and not run.force:
            print(f"[{stage}] up to date, skipping")
            continue
        if marker and marker["fingerprint"] != fp and not (run.force or run.resume):
            raise PipelineError(
                f"[{stage}] existing output in {run.dir} was produced with a different configuration; "
                "use --force to redo it or choose another --output")
        if dry_run:
            print(f"[{stage}] would run")
            continue
        print(f"\n[{stage}] Step {STAGES.index(stage) + 1} of {len(STAGES)}. {STAGE_TEXT[stage]}", flush=True)
        started = time.time()
        result = STAGE_FUNCS[stage](run)
        run.complete(stage, stage_fingerprint(run, stage), result)
        print(f"[{stage}] Done in {duration(time.time() - started)}.", flush=True)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="RookSac data + training pipeline", formatter_class=argparse.RawDescriptionHelpFormatter,
                                     epilog=__doc__)
    parser.add_argument("command", choices=("run",) + STAGES, help="'run' executes every stage in order")
    parser.add_argument("--config", help="TOML config (see research/configs/lichess.toml)")
    parser.add_argument("--input", nargs="+", help="Input .pgn/.pgn.gz/.pgn.zst files or globs (overrides data.inputs)")
    parser.add_argument("--output", help="Run directory (default research/runs/<config name> or research/runs/smoke)")
    parser.add_argument("--device", choices=("auto", "cpu", "cuda"), help="Training device (overrides train.device)")
    parser.add_argument("--smoke-test", action="store_true", help="Use the bundled 300-game fixture and a tiny model")
    parser.add_argument("--resume", action="store_true", help="Continue an interrupted run (training from last.pt)")
    parser.add_argument("--force", action="store_true", help="Redo stages and replace their outputs")
    parser.add_argument("--dry-run", action="store_true", help="Show which stages would run, change nothing")
    args = parser.parse_args(argv)

    try:
        config = load_config(args.config, args.smoke_test)
        if args.input:
            config["data"]["inputs"] = args.input
        if args.device:
            config["train"]["device"] = args.device
        name = "smoke" if args.smoke_test else os.path.splitext(os.path.basename(args.config or "default"))[0]
        run = Run(args.output or os.path.join(ROOT, "research", "runs", name), config, args.force, args.resume,
                  args.smoke_test)
        stages = list(STAGES) if args.command == "run" else [args.command]
        if args.dry_run:
            print(f"Run directory: {run.dir}")
            print("Inputs:", *(f"  {p}" for p in resolve_inputs(config["data"]["inputs"])), sep="\n")
            run_stages(run, stages, dry_run=True)
            return 0
        os.makedirs(run.path("logs"), exist_ok=True)
        with open(run.path("logs", "pipeline.log"), "a", encoding="utf-8") as log:
            stdout, stderr = sys.stdout, sys.stderr
            sys.stdout, sys.stderr = _Tee(stdout, log), _Tee(stderr, log)
            try:
                print(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} {' '.join(sys.argv)}")
                print(f"Results, checkpoints and this log go to {run.dir}")
                run_stages(run, stages, dry_run=False)
                if args.command == "run":
                    print(f"\nAll steps finished.\n  Model:  {run.model_path}\n  Report: {run.path('report.md')}")
            except Exception as err:
                print(f"Pipeline failed: {err}", file=sys.stderr)
                if isinstance(err, EXPECTED_ERRORS):
                    return 1
                raise
            finally:
                sys.stdout, sys.stderr = stdout, stderr
        return 0
    except EXPECTED_ERRORS as err:
        print(f"Pipeline failed: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
