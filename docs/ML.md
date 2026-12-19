# Machine learning

RookSac can evaluate positions with a neural network as well as with its hand-written evaluation. It uses two networks, trained in PyTorch (`research/nn/`) on public Lichess games and run by plain C++ code inside the engine (`engine/src/neural_evaluator.cpp`):

| Network | Question it answers | Trained on | Used by |
| --- | --- | --- | --- |
| **Value network** (`value_net.py`) | Who is ahead, and by how much? | Stockfish evaluations that Lichess publishes in its archives | `EvalMode` `Neural` and `Hybrid` |
| **Policy network** (`model.py`) | Which move would a strong player choose? | Moves played by 1800+ players | `UsePolicy` move ordering |

Both are exported into one `.rks` file. Python is never used while the engine plays. This page explains what the networks see, how they are built and trained, what results they got, and how to use them.

## 1. What the policy network sees

Both Python (`research/nn/features.py`) and C++ (`rooksac::neural::encodePosition`) turn a position into the same input: **18 planes of 8×8 numbers** (1,152 floats, stored plane by plane, then rank by rank, then file by file).

| Planes | Meaning |
| --- | --- |
| 0–5 | White pawns, knights, bishops, rooks, queens, king: 1 on each square that holds that piece |
| 6–11 | The same six planes for Black |
| 12 | Side to move: the whole plane is 1 if White is to move, 0 if Black is |
| 13–16 | Castling rights: White kingside, White queenside, Black kingside, Black queenside; each plane is all 1 if the right exists |
| 17 | En passant: 1 on every square of the en-passant file, if there is one |

Rank 1 is row 0 and file a is column 0, so a1 is square 0 and h8 is square 63, as in the engine.

## 2. The moves the network can name

The policy output has **4,240 entries**, one per possible move (vocabulary version 2.0.0):

- **0–4095:** every from-square × to-square pair (`from × 64 + to`). Queen promotions use this plain from/to index.
- **4096–4167:** White underpromotions (to a knight, bishop or rook) from the 7th to the 8th rank: 8 files × 3 pieces × 3 directions (capture left, straight, capture right).
- **4168–4239:** the same 72 underpromotions for Black, from the 2nd to the 1st rank.

Both encoders reject anything that cannot be a real move: squares like `e9`, promotion pieces other than q, r, b or n, underpromotions from the wrong rank, and out-of-range indices.

## 3. The networks and their training targets

### The policy network

`PolicyValueNet` (`research/nn/model.py`) is a small residual network:

- **Trunk:** a 3×3 convolution from 18 to *C* channels, then *B* residual blocks (two 3×3 convolutions each), all with batch normalisation and ReLU. The trained models use **B = 4 blocks and C = 32 channels** (`research/configs/lichess.toml`).
- **Policy head:** a 1×1 convolution to 16 channels, then a linear layer to the 4,240 move scores. This layer holds most of the 4.4 million parameters.
- **Value head:** a 1×1 convolution to 4 channels, a 64-unit hidden layer, and a tanh output between −1 and +1.

**Training target:** for each position, the move the human actually played (policy) and the final result of the game from White's point of view (value: +1 White won, 0 draw, −1 Black won). The loss is the policy cross-entropy plus `value_weight` × the value's mean squared error (`value_weight = 1.0`).

This network also has a value head, from before the value network existed. The engine uses it only for format version 2 files, which have no value network.

### The value network

A search needs hundreds of thousands of evaluations per second, which a convolutional network cannot give. The value network (`research/nn/value_net.py`) is the idea behind NNUE in its simplest form:

- **Input:** 768 yes/no features, one for each (own or enemy piece, piece type, square). A position has at most 32 of them switched on.
- **Two views:** each side sees the board from its own point of view. For Black the colours are swapped and the ranks flipped, so one weight matrix serves both sides and the evaluation is exactly symmetric.
- **First layer:** 256 numbers per side, the sum of the weight rows of the pieces on the board. The result is clipped to 0–1 and squared.
- **Output:** the two sides, side to move first, go through one of 8 output rows chosen by how many pieces are left. The result is a logit; `tanh(logit)` is the expected score.
- **Size:** 200,968 weights, against 4.4 million in the policy network.

**Why it is fast:** one move changes two to four of the 768 inputs. The engine keeps the first-layer sums of the last position it evaluated and adds or removes only the rows of the pieces that differ. Weights are rounded to multiples of 2^-16 on load, which makes those float additions exact, so the score never depends on the order of evaluation.

**Training target:** about 13% of the 2014 games carry a Stockfish score after each move (`[%eval 0.35]`). Each quiet position (not in check, and the move played is not a capture or promotion) becomes one example with target `0.8 × tanh(evaluation) + 0.2 × game result`. The network therefore learns to imitate Stockfish's judgement; it contains none of its code or weights.

### From value to centipawns

 the engine searches in centipawns, so it converts the value from the side to move's point of view with `cp = 400 × log10((1 + v) / (1 − v))`. For example, v = 0.5 becomes about +191 cp, and v = −0.5 becomes about −191 cp.

## 4. Training pipeline (one command)

`research/pipeline.py` takes Lichess `.pgn.zst` archives to an exported, natively verified `.rks` model:

```bash
uv sync --extra research                                   # torch, numpy, zstandard
cmake --build build --target rooksac_nn_probe              # native check used by the verify stage
uv run python -m research.pipeline run --smoke-test        # bundled 300-game fixture, about 30 s
uv run python -m research.pipeline run --config research/configs/lichess.toml \
    --input "/path/to/lichess_db_standard_rated_2014-*.pgn.zst"
```

Download monthly files from [database.lichess.org](https://database.lichess.org/) (CC0). They are never committed: put them in `research/data/lichess/` (git-ignored, the config's default input glob) or pass `--input`. Run commands from the repository root; relative paths in the config are resolved from there.

### Stages

| Stage | What it does | Output in the run directory |
| --- | --- | --- |
| `validate` | Expands input globs, checks gzip/zstd magic bytes (zstd skippable frames included), hashes every input | `stages/validate.json` |
| `extract` | Streams games, filters by header, replays moves, samples positions, splits by game, writes shards | `data/` (shards, `dataset_manifest.json`, `data_quality_report.json`, per-split game id lists) |
| `train` | Trains `PolicyValueNet` from streamed shards with early stopping on validation loss | `train/` (`last.pt`, `best.pt`, `training_metrics.csv`, `training_summary.json`) |
| `evaluate` | Scores `best.pt` on the held-out test split | `evaluation.json` |
| `value_data` | Streams the archives again, filters games by `[value_filters]` and keeps quiet positions that have a Stockfish evaluation, split by game | `value/data/*.npy` (69 bytes per position) |
| `value_train` | Trains the value network and scores the best epoch on its own test split | `value/best.pt` |
| `export` | Writes both networks to the `.rks` model with config, dataset/input hashes and test metrics in its metadata | `model/rooksac_policy_value.rks` |
| `verify` | Runs the exported model through the C++ engine (`rooksac_nn_probe`) and compares with PyTorch | `parity.json` |
| `report` | Summary for people and a machine-readable record of the run | `report.md`, `run_manifest.json` |

`run` executes all stages in order and stops at the first failure; any stage can be run alone (`python -m research.pipeline evaluate --config ...`). Default run directory: `research/runs/<config name>` (git-ignored). Console output is also appended to `logs/pipeline.log`.

**Reading the log:** every stage starts with its number and one sentence on what it does. Long stages print a bar every 15 seconds with the share done, the speed, the time spent and an estimate of the time left. Extraction ends with how many games were kept and why the others were not. Each training epoch ends with the error on held-back positions and says whether it was the best so far. `run` checks that the native probe starts before any work, so a missing compiler path shows at once and not hours later.

Options: `--config`, `--input`, `--output`, `--device auto|cpu|cuda`, `--smoke-test`, `--dry-run` (show what would run), `--resume` (continue training from `train/last.pt`), `--force` (redo stages and replace outputs).

Each completed stage records a fingerprint of its configuration and of the stages before it. Re-running skips stages that are up to date. A stage whose existing output came from a different configuration is refused unless `--force` is given, and an existing model file is never replaced without `--force`. Extraction writes to `data.partial/` and only replaces `data/` when it finishes.

### Data rules

- **Filters** (`[filters]`): rated games only, Lichess speed category (`ultrabullet`, `bullet`, `blitz`, `rapid`, `classical`, `correspondence`, from base + 40 × increment), minimum/maximum rating of both players, largest rating gap between them (`max_rating_gap`), results, excluded terminations (default `Abandoned`, `Rules infraction`), UTC date range, game length in plies. Non-standard variants, custom start positions, unknown results, malformed or truncated games and illegal moves are always rejected. Every rejected game is counted under its reason in `data_quality_report.json` and in the log.
- **Value network filters** (`[value_filters]`): the same rules applied to the analysed games. By default: at least 10 full moves, no bullet, no abandoned games or rules infractions, both players rated 1200 or more and at most 400 points apart, no repeated game within an archive. The evaluation comes from Stockfish, but 20% of the target is the game result, which says little when the clock or a mismatch decided it.
- **Every archive counts:** `data.max_games` is shared evenly between the archives, starting from the first games of each. What a small archive cannot fill passes to the later ones. The value network has no cap.
- **Sampling**: the first `skip_opening_ply` plies are skipped, each remaining position is kept with probability `sample_rate` (a seeded hash, so it is reproducible), and at most `max_positions_per_game` evenly spaced positions are kept per game.
- **Labels**: the played move (validated as legal) as the policy target, and the final game result from **White's perspective** as the value target (1 White win, 0 draw, −1 Black win). Each record also keeps the side to move, ply, game id and average rating.
- **Split**: each game goes to train/val/test by a seeded SHA-256 hash of its move list, after duplicates (same moves and result) are removed. A game's split does not depend on input order, worker count or the other games, and output is byte-identical across runs and worker counts. The manifest records the seed, shard checksums and checksums of the per-split game id lists.
- **Memory**: games are read and parsed in bounded batches; positions go straight to shards; training reads shards through a fixed shuffle buffer. The only structure that grows with the input is the duplicate-detection set (one 64-bit key per accepted game).

### Evaluation metrics

Computed on the test split (at most `evaluate.max_positions` positions): policy cross-entropy; top-1 and top-5 accuracy over the whole 4,240-action vocabulary and over legal moves only (what the engine chooses from); value MSE and MAE; game-result accuracy (value above 1/3 predicts a White win, below −1/3 a Black win, otherwise a draw); a five-bin calibration table; and the same numbers split by game phase (opening before ply 20, endgame with six or fewer pieces besides kings and pawns) and by average rating.

### Hardware, storage and runtime

- CPU-only works and is the default target. The value network always trains on the CPU. For the policy network, CUDA is used when `device = "auto"` finds it (mixed precision on CUDA only). `--device cuda` fails clearly when CUDA is unavailable.
- Measured on a 12-thread laptop CPU without CUDA: about 750 to 2,000 training positions/s for the default 4-block, 32-channel network and about 350/s for 4 × 64. The value network trains on 60,000 to 160,000 positions/s. The low figures are from long runs and from a laptop doing other work. Parsing runs in `data.workers` processes.
- Storage: one 2014 monthly archive is 110–260 MB compressed. Extracted shards take roughly 25–30 bytes per position compressed. The default model file is about 18 MB, most of it the 4,240-way policy layer.
- The default `research/configs/lichess.toml` is sized for the twelve 2014 archives: 240,000 games for the policy network (about 4.3M positions, 3 epochs) and every analysed game that passes the filters for the value network (8 epochs). Expect an overnight run on such a laptop. Lower `data.max_games` and `value.epochs` for a shorter one.

### Troubleshooting

- `Native probe not found`: build it (`cmake --build build --target rooksac_nn_probe`) or set `ROOKSAC_NN_PROBE` to its path.
- `... cannot start` for the probe on Windows: the MinGW runtime that built the engine must come first on `PATH` (see [DEVELOPMENT.md](DEVELOPMENT.md)).
- `different configuration`: the run directory holds results from other settings. Use a new `--output` or `--force`.
- `Extraction produced no val positions`: the filters or game cap left too few games for the split ratios.
- Interrupted training: run the same command with `--resume`. Finished stages are skipped and the policy network continues from its last epoch; `value_train` starts again from its first epoch.

### First real run (2026-12-11)

`research/configs/lichess.toml` on the January–March 2014 Lichess archives, CPU only, stopped after the first of three epochs to save time (the remaining stages were completed from that checkpoint with `--resume`):

- Read 640,337 games in 177 s with 8 workers. 40,000 games were accepted (cap reached in the January file), giving 723,928 positions. Rejections: 429,149 below 1800, 169,064 bullet or ultrabullet, 628 too short, 100 abandoned, 24 without ratings. Results: 49.6% White wins, 44.9% Black wins, 5.5% draws.
- Split (games / positions): train 35,954 / 651,134, val 2,060 / 36,950, test 1,986 / 35,844. No game id appears in two splits. 4.3% of test board positions also occur in train, reached by different games (transpositions shortly after the skipped opening plies).
- One epoch of the 4 × 32 network took 20 minutes (about 560 positions/s).
- Test split, first 20,000 positions:

| Metric | Value |
| --- | --- |
| Legal-move top-1 / top-5 accuracy | 25.5% / 59.0% |
| Top-1 / top-5 over the whole vocabulary | 23.0% / 54.1% |
| Policy cross-entropy | 3.08 |
| Value MSE (always predicting 0 would give 0.945) | 0.868 |
| Decisive games where the value's sign picks the winner | 58.4% |
| Three-way result accuracy (draw band ±1/3) | 19.5% |
| Calibration error (5 bins) | 0.030 |
| Legal top-1 by phase: opening / middlegame / endgame | 39.0% / 22.5% / 22.1% |

- Native C++ vs PyTorch on 64 test positions: max value difference 8.6e-7, max logit difference 3.1e-5 (passed).

So the policy is clearly learning human move choice, but after one epoch on 0.65M positions the value head is only slightly better than a constant. Section 5 covers how this model performs inside the engine.

### Second run: three epochs (2026-12-11)

The same configuration and data, run to completion as a new run (`--output research/runs/lichess-2014q1-3ep`) instead of resuming the first one. `--resume` is for finishing an interrupted run with the same configuration: raising `epochs` and resuming a finished run restarts the cosine learning-rate cycle, so train longer with a new run.

Each epoch took about 10 minutes on the CPU. Validation loss fell from 3.93 to 3.71 to 3.59; training accuracy (38.6%) is now well above validation accuracy (28.6%), so more epochs on the same 0.65M positions would mostly overfit.

| Test metric (same 20,000 positions) | 1 epoch | 3 epochs |
| --- | --- | --- |
| Legal-move top-1 / top-5 | 25.5% / 59.0% | 30.4% / 65.8% |
| Policy cross-entropy | 3.08 | 2.76 |
| Value MSE (constant 0 gives 0.945) | 0.868 | 0.863 |
| Decisive games, value sign picks the winner | 58.4% | 59.3% |
| Calibration error | 0.030 | 0.065 |
| Legal top-1: opening / middlegame / endgame | 39.0% / 22.5% / 22.1% | 44.0% / 27.7% / 26.6% |

Native parity passed (value 6.6e-7, logits 5.0e-5). The policy improved clearly; the value head barely moved, which is the part the engine relies on in Neural and Hybrid modes. The value network above replaced it.

The lower-level tools are still available: `python -m tools.pgn_extract`, `python -m research.nn.train`, `python -m tools.export_model`.

### Running the engine with a trained model
```bash
# Using UCI:
./build/rooksac
uci
setoption name ModelPath value research/runs/lichess/model/rooksac_policy_value.rks
setoption name EvalMode value Neural
setoption name UsePolicy value true
isready
position startpos
go depth 10
```

### Pilot value network (2026-12-19)

A short run to check the design before spending hours on it: one epoch, 256 units per side, on 7.04 million positions from the January–April 2014 archives. It was trained outside the pipeline with the same code.

| Validation metric | Pilot | Always answering "equal" |
| --- | ---: | ---: |
| Mean squared error against the Stockfish evaluation, on the −1 to 1 `tanh` scale | 0.068 | 0.359 |
| Median error | 36 centipawns | |

The full run on all twelve archives, with the current filters, has not been evaluated yet.

## 5. Using a model in the engine

The engine never needs a model: `Classical` is the default and works on every build, including Docker images without a model file.

### Modes
| `EvalMode` | Leaf evaluation | Without a loaded model |
|---|---|---|
| `Classical` | Hand-written tapered evaluation | Not applicable |
| `Neural` | The value network, in centipawns from the side to move's view | Load errors are reported at `setoption` and `isready`; every `go` prints `info string error: EvalMode Neural has no loaded model; searching with Classical evaluation` |
| `Hybrid` | `(1 - w) * classical + w * neural`, with `w = NeuralWeight / 100` | `isready` reports `model fallback active`; every `go` prints the same error line as `Neural` |

`UsePolicy true` reorders moves by the policy head at the root on every iteration and at interior nodes with depth ≥ 5, and only when a model is loaded. It sorts the existing legal move list, so the policy cannot introduce an illegal move. It works in every mode, including Classical.

Before every `bestmove` the engine prints what it actually used, for example `info string evalstats mode Hybrid value_evals 1123 policy_evals 0`. The mode is `Classical` whenever no model is loaded, and `Hybrid` with `NeuralWeight 0` runs no network at all. A failed load prints `info string model error: <reason>` on stdout (the file path stays on stderr). The backend passes all of this through, so the web app shows the mode used and the number of network evaluations for every search.

The backend accepts `eval_mode`, `neural_weight` and `use_policy` per request. A request that needs a model when none is loaded gets HTTP 409 instead of a silent Classical search. `GET /api/v1/health` reports `model_ready`, `model_error`, `model_details`, `available_modes` and whether a configured model-based default is falling back.

### Enabling a model in Docker

Put the `.rks` file in `models/` (git-ignored; see [models/README.md](../models/README.md)) and start Compose with, for example, `ENGINE_MODEL_PATH=/opt/rooksac/models/rooksac_policy_value.rks`. The directory is mounted read-only. `ENGINE_EVAL_MODE` sets the default for requests that do not choose a mode; it stays `Classical` unless you change it.

### Model path
1. `setoption name ModelPath value <file>`: loads immediately and overrides everything else.
2. The `ROOKSAC_MODEL_PATH` environment variable: a default path that is loaded when `EvalMode` switches to `Neural` or `Hybrid`.

There is no command-line flag. Set `ModelPath` before `EvalMode` so that the mode change finds the model already loaded. Either order works in the end, but the reverse order prints an error first.

### Validation on load
The loader rejects a file that fails any of these checks:
- magic `ROOKSAC2` and format version 2 or 3
- 18 input planes and a 4240-action vocabulary
- block and channel counts within bounds
- payload and total file size match the header
- no NaN or Inf weights
- SHA-256 trailer

Any load attempt first unloads the current model, so a failed reload leaves no model loaded rather than stale weights. The model is loaded once and shared by the search.

### Measured speed and strength (2026-12-19, pilot network)

| Mode | Nodes per second |
| --- | ---: |
| Classical | 490,000–560,000 |
| Neural | 385,000–395,000 |
| Neural without the incremental update | about 243,000 |
| Classical + policy ordering | about 164,000 |

Measured with other work running on the machine, so compare the rows with each other rather than with other pages.

`Neural` against `Classical`, 120 games from balanced openings at 5+0.05: +46 =22 −52, a 47.5% score, −17 Elo with a 95% interval of [−75, +39]. The two are too close to separate. `Hybrid` has not been matched with the new network.

<details>
<summary>Before the value network (2026-12-11): the CNN's value head at every leaf</summary>

Same laptop, 3-epoch model, 2 s per position, averaged over five positions:

| Mode | Nodes/s | Average depth |
| --- | ---: | ---: |
| Classical | ~847k | 10.4 |
| Classical + policy ordering | ~49k | 5.8 |
| Hybrid 50 | ~1.1k | 2.6 |
| Neural | ~1.0k | 2.2 |

| Hybrid 50 vs Classical, 20 games | W / D / L | Score | Elo [95% CI] |
| --- | --- | ---: | --- |
| 1-epoch model | 0 / 15 / 5 | 37.5% | −89 [−164, −21] |
| 3-epoch model | 0 / 11 / 9 | 27.5% | −168 [−280, −82] |

A search a thousand times smaller cost far more than the value head added. These matches were also played with the piece-square tables upside down.

</details>

### Troubleshooting
- `info string error: ... has no loaded model`: the path is wrong or the file was rejected. The `info string model error:` line (and `NeuralEvaluator error:` on stderr, with the path) gives the reason.
- `NeuralEvaluator error: Cannot access model file`: check the path, and pass it as written. Forward slashes work on Windows.
- `Incompatible model format`: re-export with `python -m tools.export_model`. Format versions 2 and 3 with 18 planes and 4240 actions are accepted.
- `SHA-256 checksum mismatch` or `File size mismatch`: the file is truncated or corrupted. Copy it again or re-export it.
- To check that native inference matches PyTorch for a model, run `research/nn/native_parity.py`. The pipeline's verify stage runs it automatically.
