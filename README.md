<div align="center">

<img src="app/frontend/public/favicon.svg" width="72" alt="">

# RookSac

**A chess engine built from scratch in C++20, neural networks trained on real games, and a web app to play and analyse with them.**

[![CI](https://github.com/Raj-Patel7807/rooksac/actions/workflows/ci.yml/badge.svg)](https://github.com/Raj-Patel7807/rooksac/actions/workflows/ci.yml)
![C++20](https://img.shields.io/badge/C%2B%2B-20-00599C?logo=cplusplus&logoColor=white)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-training-EE4C2C?logo=pytorch&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

![RookSac analysis board with the engine's evaluation, best line and best-move arrow](docs/images/analysis.png)

</div>

## What is RookSac?

RookSac is a complete chess project in one repository. It has three parts:

1. **A chess engine** written in C++20 with no libraries. It knows every rule of chess, searches hundreds of thousands of positions per second, and speaks the standard UCI protocol, so it works inside any chess program.
2. **A machine-learning pipeline** in Python and PyTorch. It reads real games from the Lichess database and trains two neural networks: one judges who is ahead, the other predicts good moves. Both are exported to one binary file, and the engine runs them in plain C++, with no Python involved.
3. **A web app** with a FastAPI backend and a React frontend. You can play the engine, analyse positions with live engine lines, graph a whole game, practise tactics, and keep your games.

It is a personal learning project. The goal is to understand every layer of a modern chess engine, build each one properly, test it hard, and **report the results honestly**, including the ones that are not good.

## At a glance

| | |
| --- | --- |
| **Search speed** | about **890,000 positions per second** on one laptop core |
| **Move generator** | matches the published counts on a **23-position perft suite**, up to depth 7 |
| **Neural networks** | a 0.2-million-weight value network (pilot run) and a 4.4-million-weight policy network, trained on public Lichess games |
| **C++ vs PyTorch** | the engine's network output is checked against PyTorch after every export |
| **Tests** | 15 C++ test suites, 88 Python tests, 58 frontend unit tests and 10 real-browser tests |
| **Code size** | about 25,000 lines of C++, Python and TypeScript, including tests |
| **Deployment** | two Docker images that run as non-root users, with health checks |

## Screenshots

| Home | Play |
| --- | --- |
| ![Home page with a replay of Kasparov v Topalov, 1999](docs/images/home.png) | ![A game against the engine, with the move list beside the board](docs/images/play.png) |

| Learn (light theme) | Games |
| --- | --- |
| ![Smothered mate exercise in the light theme](docs/images/learn-light.png) | ![Games saved in the browser](docs/images/games.png) |

| Settings | On a phone |
| --- | --- |
| ![Board, piece and theme settings with a live preview](docs/images/settings.png) | <img src="docs/images/play-mobile.png" width="260" alt="A game against the engine on a phone"> |

## Features

### The engine (C++20, no dependencies)

- **Bitboards:** the board is stored as twelve 64-bit numbers, one per piece type, so finding moves is fast bit arithmetic.
- **Correct rules:** castling, en passant, promotion, check, checkmate, stalemate, the fifty-move rule, repetition and insufficient material. Impossible positions (two white kings, pawns on the back rank and so on) are rejected.
- **Search:** alpha-beta with iterative deepening, aspiration windows, principal variation search, a transposition table, null-move pruning, futility and late move pruning, late move reductions, check extensions, killer and history moves, and static exchange evaluation (SEE).
- **Hand-written evaluation:** material, piece-square tables, pawn structure, king safety, mobility, the bishop pair and rook files. It blends smoothly from the middlegame into the endgame, can mate with king and rook against a lone king, and plays king-and-pawn endings from an exact table.
- **Time management:** it plans its time for any clock (3+2, 15+10 and so on) and always keeps a safety margin.
- **UCI protocol:** works in Arena, Cute Chess, Banksia and any other UCI chess program.

### The neural networks

- **Value network:** judges a position. It is a small network in the style of NNUE: 768 piece-and-square inputs, 256 units for each side, trained on positions that Lichess had already analysed with Stockfish. The engine updates it piece by piece instead of recomputing it, so Neural mode searches at roughly two thirds to three quarters of Classical's speed.
- **Policy network:** scores each of 4,240 possible moves. It is a residual convolutional network (4.4 million weights) trained on moves played by strong players.
- **Runs inside the engine:** the C++ code computes both networks itself, with no Python and no ONNX runtime. The model file has a header, metadata and a SHA-256 checksum, and broken or tampered files are rejected.
- **Three evaluation modes**, chosen per game or per analysis:
  - **Classical:** the hand-written evaluation (the default).
  - **Neural:** the value network.
  - **Hybrid:** a weighted mix of the two.
  - Optional **policy ordering** lets the network decide which moves to look at first.
- **Honest reporting:** every search reports the mode it really used and how many times it ran the network. If no model is loaded, the engine says so instead of quietly using Classical.

### The training pipeline

- **One command:** goes from Lichess `.pgn.zst` archives to a checked model file.
- **Streaming:** reads compressed archives without unpacking them, using 8 worker processes.
- **Filters:** rated games only, both players rated 1800+, no bullet games, no abandoned games.
- **Two kinds of labels:** the moves people played (policy) and Stockfish's published evaluations (value).
- **No data leaks:** games, not positions, are split into training, validation and test sets, so one game never appears in two sets.
- **Evaluation:** move accuracy, value error and calibration, also broken down by game phase and rating.
- **Verification:** after export, the C++ engine and PyTorch evaluate the same 64 test positions and must agree.
- **Resumable and reproducible:** every stage is seeded and fingerprinted, and an interrupted run continues where it stopped. A 2-minute smoke test runs the whole pipeline on a small sample.

### The web app

- **Seven pages:** Home, Play, Analysis, Learn, Games, Settings and About, each with its own address.
- **Play:**
  - Choose a side, one of six engine levels, a time control and the evaluation mode.
  - Or play a friend on the same device.
  - Move by drag, click or typing (`e4`, `Nf3`, `e7e8q`).
  - Premoves, take back, resign and draw offers. The engine accepts a draw only when it is clearly worse.
  - Start from any FEN or PGN.
- **Board:**
  - Right-click arrows and square highlights in four colours, with a tap mode for phones.
  - 8 board themes and 3 piece sets.
  - Coordinates, legal-move hints and adjustable animations.
  - A fullscreen mode.
- **Analysis:**
  - Live engine lines over WebSocket, updated after every depth: evaluation bar, best-move arrow, nodes, speed, time and the full best line.
  - A **whole-game evaluation graph**; click any point to jump to that move.
  - Load and export FEN and PGN.
- **Learn:** seven tactics exercises, from the fork to the rook sacrifice.
- **Games:** save, import, export and re-open games. They are kept in your browser.
- **About:** live server, engine and model status.
- **Settings:** dark, light or system theme, plus every board option, all saved in the browser.

### The backend

- A **pool of engine processes**, with a queue limit, a deadline for every job and clean cancellation. A cancelled job can never leak output into the next one.
- **Strict input checks:** every FEN is parsed and checked for legality before it reaches the engine, so no one can inject UCI commands.
- **Security:**
  - a per-IP rate limit that trusts `X-Forwarded-For` only from known proxies
  - CORS limited to a configured list of origins
  - security headers
  - JSON request logs that never include request bodies
- **Health endpoints:**
  - `/live`
  - `/ready`
  - `/health`, which reports engine and model status, any model error, and the available modes

## How it works

```mermaid
flowchart LR
    Browser[React web app] -->|REST + WebSocket| API[FastAPI backend]
    API -->|UCI over stdin/stdout| Pool[pool of engine processes]
    GUI[Any UCI chess program] -->|UCI| Engine
    Pool --- Engine[rooksac engine, C++20]
    Engine --> Search[alpha-beta search + hash table]
    Search --> Eval{evaluation}
    Eval --> Classical[hand-written]
    Eval --> Neural[value network in C++]
    Lichess[(Lichess games)] --> Pipeline[PyTorch training pipeline]
    Pipeline -->|.rks model file| Neural
```

**The one hard rule:** Python is never inside the engine's thinking loop. The networks are trained offline, saved to a file, and run by C++ code. The engine builds and plays with no Python, no internet connection and no model at all.

### What happens when you make a move

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant E as Engine process
    B->>B: chess.js checks that your move is legal
    B->>A: POST /api/v1/analysis {fen, depth, movetime_ms, eval_mode}
    A->>A: validate the FEN, take a free engine worker
    A->>E: ucinewgame, position fen ..., go depth 8 movetime ...
    E-->>A: info depth ... score ... pv ...
    E-->>A: info string evalstats mode Classical value_evals 0 policy_evals 0
    E-->>A: bestmove g1f3
    A-->>B: best move, score, depth, nodes, speed, mode used
    B->>B: play the move, update the clock and the move list
```

### How the engine thinks

1. **Iterative deepening:** search 1 move deep, then 2, then 3, and so on. Every finished depth gives a usable move, so the engine can stop at any moment and still play.
2. **Alpha-beta and PVS:** skip branches that cannot change the result, and check the expected best line first.
3. **Transposition table:** remember positions already searched, because the same position is often reached by different move orders.
4. **Pruning and reductions:** null-move pruning, futility pruning and late move reductions spend less time on moves that are probably bad.
5. **Move ordering:** try the most promising moves first (the remembered best move, good captures, killer moves, then history). Good ordering makes pruning far more effective.
6. **Quiescence search:** at the end of the search, keep following captures, so the engine never judges a position in the middle of a trade.

Full details are in [docs/ENGINE.md](docs/ENGINE.md).

## Benchmarks

All numbers were measured on one laptop: Intel Core i5-12450H, 16 GB RAM, Windows 11, GCC 14.2 with `-O3`, **one search thread**. Speed changes with system load, so node counts are the reliable way to compare builds.

### Search (2026-12-19)

| Change | Before | After |
| --- | ---: | ---: |
| Faster move generation: speed on an identical search tree | 276,000 positions/s | **891,000 positions/s** |
| New pruning: positions needed for depth 12 (five test positions) | 49.5 million | **4.5 million** |

### Correctness

| Check | Result |
| --- | --- |
| Perft suite: 23 positions, depths 4–7, with castling, en passant, promotion and pin edge cases | every count matches, in about 2 s |
| Full-tree walk: hash, make/unmake and FEN round trip checked at every node | passes |
| AddressSanitizer + UndefinedBehaviorSanitizer on Linux (GCC 13.3, 2026-12-19) | 15/15 suites, no reports |
| C++ vs PyTorch network output on 64 positions | matches; checked after every export |

### Engine matches

Balanced openings, each played once with each colour, at 5 seconds + 0.05 s per move. Elo differences come with a 95% confidence interval.

| Match (2026-12-19) | Games | Win / Draw / Loss | Score | Result |
| --- | ---: | --- | ---: | --- |
| Corrected piece tables vs the build before | 120 | 97 / 9 / 14 | 84.6% | **+296 Elo** [+226, +393] |
| New pruning vs the build before | 120 | 71 / 31 / 18 | 72.1% | **+165 Elo** [+111, +227] |
| Neural (pilot network) vs Classical | 120 | 46 / 22 / 52 | 47.5% | −17 Elo [−75, +39], too close to call |

### The networks so far

| | Value network (pilot) | Policy network |
| --- | --- | --- |
| Training | 1 pass over 7 million positions | 3 passes over 0.65 million positions |
| Result on games it never saw | typical error of 36 centipawns against Stockfish's published evaluation | the human's move is its first choice 30.4% of the time, and in its top five 65.8% |

### What the numbers mean

- **Classical is the default.** It needs no model file, and no neural mode has been shown to beat it.
- **The value network is a pilot.** It was trained for one short pass to prove the design. The network used before it lost clearly to Classical; this one is about level. A full run on all of 2014 is the next step.
- **No Elo rating against other engines has been measured**, so none is claimed. The six levels in the app are search depths, not ratings.

## Quick start

### Option 1: Docker (easiest)

You only need Docker:

```bash
git clone https://github.com/Raj-Patel7807/rooksac.git
cd rooksac
docker compose -f deploy/docker/docker-compose.yml up --build -d
```

Open **http://localhost:8080**. The engine uses Classical evaluation and needs no model file.

To use a trained model, copy its `.rks` file into `models/` and start with its path:

```bash
ENGINE_MODEL_PATH=/opt/rooksac/models/rooksac_policy_value.rks \
  docker compose -f deploy/docker/docker-compose.yml up -d
make docker-health      # shows "model_ready": true
```

### Option 2: Run it locally

You need:
- a C++20 compiler (GCC 13+, Clang 16+ or MSVC 2022)
- CMake 3.23+
- Python 3.12 with [uv](https://docs.astral.sh/uv/)
- Node.js 22+

```bash
# 1. Build and test the engine
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
ctest --test-dir build --output-on-failure

# 2. Start the backend (it finds build/rooksac by itself)
uv sync --frozen
uv run uvicorn app.backend.main:app --port 8000

# 3. Start the frontend in a second terminal
cd app/frontend
npm ci
npm run dev            # then open http://localhost:3000
```

On Windows with MinGW, put the compiler's `bin` folder first on `PATH`.

### Make shortcuts

If you have `make`, short commands cover everything:

| Command | What it does |
| --- | --- |
| `make setup` | install the Python and frontend dependencies |
| `make build` | build the engine, tools and tests |
| `make dev` | run the backend and frontend together |
| `make test` | run the C++, Python and frontend tests |
| `make check` | run all tests plus the browser tests |
| `make bench` | run the engine benchmark |
| `make uci` | talk to the engine directly |
| `make train-smoke` | run the whole training pipeline on a small sample |
| `make docker-up` / `make docker-down` | start or stop the Docker stack |

`make help` lists every command.

## Use the engine in a chess program

`build/rooksac` is a standard UCI engine. Add it to Arena, Cute Chess or Banksia, or type commands yourself:

```text
uci
setoption name Hash value 128
position startpos moves e2e4 e7e5
go movetime 1000
```

| Option | Values | Meaning |
| --- | --- | --- |
| `Hash` | 1–1024 MB (default 64) | size of the transposition table |
| `EvalMode` | `Classical`, `Neural`, `Hybrid` | how positions are evaluated |
| `ModelPath` | path to a `.rks` file | the neural network to load |
| `NeuralWeight` | 0–100 (default 50) | the Hybrid mix: 0 is all classical, 100 is all neural |
| `UsePolicy` | `true` / `false` (default false) | let the network order moves |

## Train your own model

```bash
uv sync --extra research
cmake --build build --target rooksac_nn_probe     # used to verify the export

# A 2-minute check that the whole pipeline works
uv run python -m research.pipeline run --smoke-test --output research/runs/smoke

# Real training on archives from https://database.lichess.org/
uv run python -m research.pipeline run --config research/configs/lichess.toml \
    --input "/path/to/lichess_db_standard_rated_2014-*.pgn.zst" \
    --output research/runs/my-run
```

The run folder gets:
- a readable report (`report.md`)
- metrics and checkpoints
- the model file `model/rooksac_policy_value.rks`

The default config is meant for all twelve archives of 2014 and an overnight run on a laptop CPU:
- every month contributes to both networks
- games that teach little are left out: shorter than 10 moves, bullet, abandoned, badly mismatched, duplicated
- the log explains each step in plain words, with progress, speed and the time left

The policy network uses a CUDA GPU when one is available; the value network trains on the CPU. [docs/ML.md](docs/ML.md) explains every stage and metric.

## Testing

| Layer | What is tested | Command |
| --- | --- | --- |
| Engine (15 suites) | rules, perft, hashing, search, tactics, endgames, UCI, time control, model loading | `ctest --test-dir build` |
| Backend (35 tests) | API, validation, rate limit, worker pool, timeouts, cancellation, crashes, eval modes, using real engine processes | `uv run python -m unittest discover -s app/backend/tests` |
| ML pipeline (51 tests) | features, move encoding, dataset, training, export, a full smoke run, C++ parity | `uv run python -m unittest discover -s research/tests` |
| Tools (7 tests) | model download checks, Dockerfiles | `uv run python -m unittest discover -s tools/tests` |
| Frontend (58 tests) | rules, clocks, premoves, annotations, settings, lessons, the play flow | `cd app/frontend && npm test` |
| End-to-end (10 tests) | a real browser against the real backend and engine: play, checkmate, promotion, analysis, pages, settings, phone layout | `cd app/frontend && npm run e2e` |

GitHub Actions builds and tests the engine, runs the Python suites and the frontend checks, and builds both Docker images on every push and pull request to `main`.

## Tech stack

| Part | Technology |
| --- | --- |
| Engine | C++20, CMake, CTest, sanitizers, clang-format |
| Machine learning | Python 3.12, PyTorch, NumPy, python-chess, zstandard, uv |
| Backend | FastAPI, Uvicorn, Pydantic, WebSockets |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, chess.js, react-chessboard, lucide-react |
| Testing | CTest, unittest, Vitest, Testing Library, Playwright |
| Deployment | Docker (multi-stage, non-root), Docker Compose, nginx, GitHub Actions |

## Project structure

```text
rooksac/
├── engine/                C++20 engine
│   ├── include/rooksac/   public headers
│   ├── src/               board, move generation, search, evaluation, UCI, neural network
│   ├── apps/              rooksac (UCI), rooksac_bench, rooksac_nn_probe, match harness
│   └── tests/             15 test suites
├── research/              training pipeline, PyTorch model, configs, tests
├── tools/                 PGN extraction, model export, match runner, opening suites
├── app/
│   ├── backend/           FastAPI service and engine pool
│   └── frontend/          React web app and Playwright tests
├── deploy/docker/         Dockerfiles, Compose file, nginx config
├── models/                put trained .rks files here (git-ignored)
└── docs/                  detailed documentation, benchmark data and screenshots
```

## Documentation

| Document | What you will find |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | how the parts fit together, the API and WebSocket protocol, the frontend, deployment |
| [ENGINE](docs/ENGINE.md) | board, rules, search, evaluation, time management, UCI, tests, benchmarks, matches |
| [ML](docs/ML.md) | network inputs and outputs, the training pipeline, results of each run, using a model |
| [MODEL_FORMAT](docs/MODEL_FORMAT.md) | the `.rks` model file, byte by byte |
| [DEVELOPMENT](docs/DEVELOPMENT.md) | building, running, testing, training, configuration, Docker, release checklist |
| [DECISIONS](docs/DECISIONS.md) | the key design decisions and their trade-offs |
| [PRD](docs/PRD.md) | goals, users, requirements and scope |
| [PRODUCT_AUDIT](docs/PRODUCT_AUDIT.md) | audit findings and how each one was fixed |
| [PROVENANCE](docs/PROVENANCE.md) | licences and the source of every third-party item |
| [CHANGELOG](CHANGELOG.md) | release history |

## Limitations and next steps

**Limitations today:**
- No Elo rating against other engines has been measured.
- The value network has only had a short pilot run, and Neural mode is no stronger than Classical yet.
- The search uses one thread, with no pondering, opening book or endgame tablebases.
- The web app has no accounts or online play; games are kept in the browser.
- The backend uses python-chess, which is GPL-3.0-or-later (see [PROVENANCE](docs/PROVENANCE.md)).

**Next steps:**
- The full value-network run, judged by engine matches rather than by loss alone.
- A measured rating against known engines.
- Browser tests and sanitizer runs in CI.

## License

RookSac is released under the [MIT License](LICENSE). Third-party notices are in [NOTICE](NOTICE). Training data comes from the [Lichess database](https://database.lichess.org/) (CC0).
