# ML and Neural Network Pipeline

RookSac includes a PyTorch-based supervised policy-value training pipeline located in `research/nn/` and a native zero-overhead C++ forward-pass inference engine in `engine/src/neural_evaluator.cpp`.

---

## 1. Feature Representation & Tensor Schema

Both Python (`research/nn/features.py`) and C++ (`rooksac::neural::encodePosition`) encode positions into an identical **$18 \times 8 \times 8$ float32 tensor** (1,152 floats total in C-major planar order: `channel * 64 + rank * 8 + file`).

### Plane Definitions

| Plane | Name / Description | Values |
| :--- | :--- | :--- |
| **0** | White Pawns | $1.0$ on squares occupied by White Pawns, else $0.0$ |
| **1** | White Knights | $1.0$ on squares occupied by White Knights, else $0.0$ |
| **2** | White Bishops | $1.0$ on squares occupied by White Bishops, else $0.0$ |
| **3** | White Rooks | $1.0$ on squares occupied by White Rooks, else $0.0$ |
| **4** | White Queens | $1.0$ on squares occupied by White Queens, else $0.0$ |
| **5** | White King | $1.0$ on the square occupied by White King, else $0.0$ |
| **6** | Black Pawns | $1.0$ on squares occupied by Black Pawns, else $0.0$ |
| **7** | Black Knights | $1.0$ on squares occupied by Black Knights, else $0.0$ |
| **8** | Black Bishops | $1.0$ on squares occupied by Black Bishops, else $0.0$ |
| **9** | Black Rooks | $1.0$ on squares occupied by Black Rooks, else $0.0$ |
| **10** | Black Queens | $1.0$ on squares occupied by Black Queens, else $0.0$ |
| **11** | Black King | $1.0$ on the square occupied by Black King, else $0.0$ |
| **12** | Side to Move | Entire $8 \times 8$ plane is $1.0$ if White to move; $0.0$ if Black to move |
| **13** | White Kingside Castling | Entire $8 \times 8$ plane is $1.0$ if White has K-side castling rights, else $0.0$ |
| **14** | White Queenside Castling | Entire $8 \times 8$ plane is $1.0$ if White has Q-side castling rights, else $0.0$ |
| **15** | Black Kingside Castling | Entire $8 \times 8$ plane is $1.0$ if Black has k-side castling rights, else $0.0$ |
| **16** | Black Queenside Castling | Entire $8 \times 8$ plane is $1.0$ if Black has q-side castling rights, else $0.0$ |
| **17** | En-Passant Target File | $1.0$ on all 8 ranks along the file of the en-passant square, else $0.0$ |

### Spatial Orientation
- **Rank (dimension 1)**: Ranks 1 to 8 map to row indices 0 through 7 ($0 = \text{Rank 1}, 7 = \text{Rank 8}$).
- **File (dimension 2)**: Files a to h map to column indices 0 through 7 ($0 = \text{a}, 7 = \text{h}$).
- **Square index**: $\text{sq} = \text{rank} \times 8 + \text{file}$ (e.g., $a1 = 0, h1 = 7, a8 = 56, h8 = 63$).

---

## 2. Action Vocabulary & Encoding Specification

**Vocabulary Version**: `2.0.0`  
**Total Actions**: `4240`

To ensure unambiguous policy targets during training and exact move ranking during C++ tree search, standard moves and underpromotions have distinct labels:

1. **Standard Moves and Queen Promotions (Indices $0 \dots 4095$)**:
   - Encoded as $\text{action} = \text{from\_idx} \times 64 + \text{to\_idx}$.
   - Queen promotions use this standard geometric transition index (since queen promotion is the default and most frequent move).
2. **White Underpromotions (Indices $4096 \dots 4167$, 72 slots)**:
   - Covers pawn moves from Rank 7 (index 6) to Rank 8 (index 7).
   - $\text{action} = 4096 + \text{from\_file} \times 9 + \text{piece\_idx} \times 3 + \text{dir\_idx}$.
   - $\text{from\_file} \in [0, 7]$ (Files a..h).
   - $\text{piece\_idx} \in \{0: \text{Knight}, 1: \text{Bishop}, 2: \text{Rook}\}$.
   - $\text{dir\_idx} \in \{0: \text{left capture } (-1), 1: \text{straight advance } (0), 2: \text{right capture } (+1)\}$.
3. **Black Underpromotions (Indices $4168 \dots 4239$, 72 slots)**:
   - Covers pawn moves from Rank 2 (index 1) to Rank 1 (index 0).
   - $\text{action} = 4168 + \text{from\_file} \times 9 + \text{piece\_idx} \times 3 + \text{dir\_idx}$.

### Error Handling & Strict Rejection
Both Python and C++ encoders:
- Strictly reject invalid algebraic squares (e.g. `e9`, `i4`).
- Strictly reject illegal promotion piece characters or types (anything other than `q`, `r`, `b`, `n`).
- Strictly reject underpromotion requests on non-promotion ranks or impossible file jumps ($|\Delta\text{file}| > 1$).
- Reject invalid action indices during decoding.

---

## 3. Architecture & Neural Pipeline

- **Dual-Headed ResNet (`PolicyValueNet`)**:
  - Backbone: initial $3 \times 3$ convolution to $N$ filters (default 64) with BatchNorm and ReLU, followed by residual blocks.
  - Policy Head: $1 \times 1$ conv (16 filters), BatchNorm, ReLU, and linear projection to **4,240 policy logits**.
  - Value Head: $1 \times 1$ conv (4 filters), BatchNorm, ReLU, linear layers with tanh activation yielding $v \in [-1, 1]$.
- **Training Loss**:
  $$\mathcal{L} = \mathcal{L}_{\text{CE}}(\mathbf{p}, \mathbf{\pi}) + c \cdot \mathcal{L}_{\text{MSE}}(v, z)$$
- **Value Calibration**:
  Converts $v \in [-1, 1]$ into integer centipawns:
  $$\text{cp} = -\frac{400}{K} \log_{10}\left(\frac{1 - v}{1 + v}\right)$$

---

## 4. Training Pipeline (one command)

`research/pipeline.py` takes Lichess `.pgn.zst` archives to an exported, natively verified `.rks` model:

```bash
uv sync --extra research                                   # torch, numpy, zstandard
cmake --build build --target rooksac_nn_probe              # native check used by the verify stage
uv run python -m research.pipeline run --smoke-test        # bundled 300-game fixture, about 30 s
uv run python -m research.pipeline run --config research/configs/lichess.toml \
    --input "/path/to/lichess_db_standard_rated_2014-0*.pgn.zst"
```

Download monthly files from [database.lichess.org](https://database.lichess.org/) (CC0). They are never committed: put them in `research/data/lichess/` (git-ignored, the config's default input glob) or pass `--input`. Run commands from the repository root; relative paths in the config are resolved from there.

### Stages

| Stage | What it does | Output in the run directory |
| --- | --- | --- |
| `validate` | Expands input globs, checks gzip/zstd magic bytes (zstd skippable frames included), hashes every input | `stages/validate.json` |
| `extract` | Streams games, filters by header, replays moves, samples positions, splits by game, writes shards | `data/` (shards, `dataset_manifest.json`, `data_quality_report.json`, per-split game id lists) |
| `train` | Trains `PolicyValueNet` from streamed shards with early stopping on validation loss | `train/` (`last.pt`, `best.pt`, `training_metrics.csv`, `training_summary.json`) |
| `evaluate` | Scores `best.pt` on the held-out test split | `evaluation.json` |
| `export` | Writes the `.rks` model with config, dataset/input hashes and test metrics in its metadata | `model/rooksac_policy_value.rks` |
| `verify` | Runs the exported model through the C++ engine (`rooksac_nn_probe`) and compares with PyTorch | `parity.json` |
| `report` | Summary for people and a machine-readable record of the run | `report.md`, `run_manifest.json` |

`run` executes all stages in order and stops at the first failure; any stage can be run alone (`python -m research.pipeline evaluate --config ...`). Default run directory: `research/runs/<config name>` (git-ignored). Console output is also appended to `logs/pipeline.log`.

Options: `--config`, `--input`, `--output`, `--device auto|cpu|cuda`, `--smoke-test`, `--dry-run` (show what would run), `--resume` (continue training from `train/last.pt`), `--force` (redo stages and replace outputs).

Each completed stage records a fingerprint of its configuration and of the stages before it. Re-running skips stages that are up to date. A stage whose existing output came from a different configuration is refused unless `--force` is given, and an existing model file is never replaced without `--force`. Extraction writes to `data.partial/` and only replaces `data/` when it finishes.

### Data rules

- **Filters** (`[filters]`): rated games only, Lichess speed category (`ultrabullet`, `bullet`, `blitz`, `rapid`, `classical`, `correspondence`, from base + 40 × increment), minimum/maximum rating of both players, results, excluded terminations (default `Abandoned`, `Rules infraction`), UTC date range, game length in plies. Non-standard variants, custom start positions, unknown results, malformed or truncated games and illegal moves are always rejected. Every rejected game is counted under its reason in `data_quality_report.json`.
- **Sampling**: the first `skip_opening_ply` plies are skipped, each remaining position is kept with probability `sample_rate` (a seeded hash, so it is reproducible), and at most `max_positions_per_game` evenly spaced positions are kept per game.
- **Labels**: the played move (validated as legal) as the policy target, and the final game result from **White's perspective** as the value target (1 White win, 0 draw, −1 Black win). Each record also keeps the side to move, ply, game id and average rating.
- **Split**: each game goes to train/val/test by a seeded SHA-256 hash of its move list, after duplicates (same moves and result) are removed. A game's split does not depend on input order, worker count or the other games, and output is byte-identical across runs and worker counts. The manifest records the seed, shard checksums and checksums of the per-split game id lists.
- **Memory**: games are read and parsed in bounded batches; positions go straight to shards; training reads shards through a fixed shuffle buffer. The only structure that grows with the input is the duplicate-detection set (one 64-bit key per accepted game).

### Evaluation metrics

Computed on the test split (at most `evaluate.max_positions` positions): policy cross-entropy; top-1 and top-5 accuracy over the whole 4,240-action vocabulary and over legal moves only (what the engine chooses from); value MSE and MAE; game-result accuracy (value above 1/3 predicts a White win, below −1/3 a Black win, otherwise a draw); a five-bin calibration table; and the same numbers split by game phase (opening before ply 20, endgame with six or fewer pieces besides kings and pawns) and by average rating.

### Hardware, storage and runtime

- CPU-only works and is the default target; CUDA is used when `device = "auto"` finds it (mixed precision on CUDA only). `--device cuda` fails clearly when CUDA is unavailable.
- Measured on a 12-thread laptop CPU without CUDA: about 750 training positions/s for the default 4-block, 32-channel network and about 350/s for 4 × 64. Parsing runs in `data.workers` processes.
- Storage: one 2014 monthly archive is 110–260 MB compressed. Extracted shards take roughly 25–30 bytes per position compressed. The default model file is about 18 MB, most of it the 4,240-way policy layer.
- The default `research/configs/lichess.toml` (40,000 games, about 0.8M positions, 3 epochs) is sized to finish in about an hour on such a laptop. Do not point it at a whole year of data without raising the game cap deliberately and checking the time per epoch first.

### Troubleshooting

- `Native probe not found`: build it (`cmake --build build --target rooksac_nn_probe`) or set `ROOKSAC_NN_PROBE` to its path.
- Probe exits with `0xC0000139` on Windows: the MinGW runtime that built the engine must come first on `PATH` (see [DEVELOPMENT.md](DEVELOPMENT.md)).
- `different configuration`: the run directory holds results from other settings. Use a new `--output` or `--force`.
- `Extraction produced no val positions`: the filters or game cap left too few games for the split ratios.
- Interrupted training: run the same command with `--resume`.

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

Native parity passed (value 6.6e-7, logits 5.0e-5). The policy improved clearly; the value head barely moved, which is the part the engine relies on in Neural and Hybrid modes. More data, not more epochs, is the likely next step.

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

## 5. Using a Model in the Engine

The engine never needs a model: `Classical` is the default and works on every build, including Docker images without a model file.

### Modes
| `EvalMode` | Leaf evaluation | Without a loaded model |
|---|---|---|
| `Classical` | Hand-written tapered evaluation | Not applicable |
| `Neural` | Value head, converted to centipawns with `cp = -400 * log10((1 - v) / (1 + v))` from the side to move's view | Load errors are reported at `setoption` and `isready`; every `go` prints `info string error: EvalMode Neural has no loaded model; searching with Classical evaluation` |
| `Hybrid` | `(1 - w) * classical + w * neural`, with `w = NeuralWeight / 100` | `isready` reports `model fallback active`; every `go` prints the same error line as `Neural` |

`UsePolicy true` reorders moves by the policy head at the root on every iteration and at interior nodes with depth ≥ 3, and only when a model is loaded. It sorts the existing legal move list, so the policy cannot introduce an illegal move. It works in every mode, including Classical.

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
- magic `ROOKSAC2` and format version 2
- 18 input planes and a 4240-action vocabulary
- block and channel counts within bounds
- payload and total file size match the header
- no NaN or Inf weights
- SHA-256 trailer

Any load attempt first unloads the current model, so a failed reload leaves no model loaded rather than stale weights. The model is loaded once and shared by the search.

### Measured cost and strength (4x32 model from section 4, Windows, MinGW `-O3`, one thread, 3 s per position)
| Mode | Start position | Middlegame (Queen's Gambit) |
|---|---|---|
| Classical | depth 12, ~850k NPS | depth 10, ~710k NPS |
| Neural (value-only forward pass) | depth 3, ~840 NPS | depth 2, ~770 NPS |
| Hybrid | depth 4, ~1.1k NPS | depth 2, ~810 NPS |

Leaf evaluation skips the 4240-wide policy layer. Before that change the neural modes measured about 500 and 410 NPS on these two positions.

### Engine speed by mode

3-epoch model, same machine, one thread, 2 s per position, averaged over five positions (start, Italian, Kiwipete, a rook endgame and a closed middlegame); measured with no other load:

| Mode | Nodes/s | Average depth | Network calls per 2 s search |
| --- | --- | --- | --- |
| Classical | ~847k | 10.4 | 0 |
| Classical + policy ordering | ~49k | 5.8 | ~440 policy |
| Hybrid 50 | ~1.1k | 2.6 | ~1,100 value |
| Neural | ~1.0k | 2.2 | ~1,200 value |
| Neural + policy ordering | ~0.5k | 1.4 | value and policy |

Policy ordering costs Classical search a factor of about 17 in speed and four plies of depth, which better ordering does not recover at these depths. Leave `UsePolicy` off unless you are experimenting.

Match (first model): `Hybrid` (`NeuralWeight 50`) against `Classical`, 20 games, 10 balanced opening pairs, 5+0.05: +0 =15 -5, a 37.5% score. The Elo estimate is -89 with a 95% CI of [-164, -21]. SPRT is inconclusive.

Match (3-epoch model), same settings and openings: +0 =11 -9, a 27.5% score, Elo estimate -168 with a 95% CI of [-280, -82]; SPRT inconclusive. The better policy does not help Hybrid, which uses only the value head, and the value head barely improved. Twenty games cannot separate the two models from each other, but both are clearly weaker than Classical.

The direction is clear even from these small samples. Searching about 1000 times fewer nodes costs far more than this weak value head adds, so `Classical` remains the recommended mode. Making the neural modes competitive needs a much faster forward pass, for example an efficiently updatable network, and a stronger value head. Neither exists yet.

### Troubleshooting
- `info string error: ... has no loaded model`: the path is wrong or the file was rejected. The `info string model error:` line (and `NeuralEvaluator error:` on stderr, with the path) gives the reason.
- `NeuralEvaluator error: Cannot access model file`: check the path, and pass it as written. Forward slashes work on Windows.
- `Incompatible model format`: re-export with `python -m tools.export_model`. Only format version 2 with 18 planes and 4240 actions is accepted.
- `SHA-256 checksum mismatch` or `File size mismatch`: the file is truncated or corrupted. Copy it again or re-export it.
- To check that native inference matches PyTorch for a model, run `research/nn/native_parity.py`. The pipeline's verify stage runs it automatically.
