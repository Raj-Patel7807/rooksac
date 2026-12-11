# RookSac

> Every sacrifice has a purpose.

RookSac is a chess engine written from scratch in C++20, with an offline PyTorch pipeline that trains a policy/value network on Lichess games and runs it natively inside the engine, plus a small web app for playing and analysing against it. It is a personal learning project: every part is built to be understood, tested and measured honestly.

## Features

- **Engine (C++20, no dependencies):**
  - Bitboard move generation, checked against a 23-position perft suite and a full-tree make/unmake and hash invariant walk.
  - Alpha-beta search with iterative deepening, aspiration windows, PVS, a transposition table, null-move pruning, LMR, check extension, killers, history and SEE.
  - Tapered classical evaluation with endgame terms.
  - UCI with time controls, so it works with any chess GUI.
- **Neural evaluation:**
  - A residual CNN, trained in PyTorch and exported to a checksummed `.rks` file.
  - The engine runs it in plain C++, and the output matches PyTorch to within 1e-6.
  - Neural and hybrid modes fall back to classical evaluation when no valid model is loaded.
- **Training pipeline:**
  - One command from Lichess `.pgn.zst` archives to a verified model: streaming extraction, filters, a train/val/test split by game, training, evaluation, export and a native parity check.
  - Stages are resumable; a smoke-test mode runs in about 2 minutes.
- **Web app:**
  - FastAPI backend with a bounded engine pool, input validation, deadlines and cancellation.
  - React frontend with Home, Play, Analysis, Learn, Games, Settings and About pages: games against the engine or two players with clocks, premoves and draw offers; right-click arrows and highlights; seven board themes, three piece sets and a light theme; live analysis over WebSocket and a whole-game evaluation graph.
  - Classical, Neural and Hybrid evaluation selectable per game or analysis, with the mode actually used reported back.

## Status

Release candidate **v1.0.0-rc.1, classical-only**. The engine plays with its hand-written evaluation and needs no model file.

The neural modes work but are not recommended:
- Neural evaluation runs about 1000× fewer nodes per second than classical search (about 1k against 850k).
- The first model (one epoch on 0.65M positions) scored 37.5% against Classical in Hybrid mode over 20 games. A three-epoch model has a better policy (legal top-1 30.4% against 25.5%) but scored 27.5% in the same match.

No Elo rating has been measured. See [Limitations](#limitations).

## Tech stack

| Part | Technology |
| --- | --- |
| Engine | C++20, CMake, CTest |
| ML | Python 3.12, PyTorch, python-chess, uv |
| Backend | FastAPI, Uvicorn, Pydantic |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, chess.js, react-chessboard, Vitest, Playwright |
| Packaging | Docker (multi-stage, non-root), nginx, GitHub Actions |

## Architecture

```mermaid
flowchart LR
  UI[React frontend] -->|REST / WebSocket| API[FastAPI backend]
  API -->|UCI over stdio| Engine[rooksac engine]
  GUI[Any UCI GUI] -->|UCI| Engine
  Engine --> Search[search + TT] --> Eval[classical / neural eval]
  Train[PyTorch pipeline] -. exports .rks .-> Eval
```

Python is never in the engine's search loop: the model is trained offline and evaluated natively. Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Getting started

You need a C++20 compiler, CMake 3.23+, Python 3.12 with [uv](https://docs.astral.sh/uv/), and Node 22. With `make` available, `make help` lists shortcuts for everything below.

```bash
# Engine
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
ctest --test-dir build --output-on-failure

# Web app: backend on :8000, frontend on http://localhost:3000
uv sync --frozen
uv run uvicorn app.backend.main:app --port 8000
cd app/frontend && npm ci && npm run dev

# Or both in Docker: http://localhost:8080
docker compose -f deploy/docker/docker-compose.yml up --build -d
```

On Windows with MinGW, put the compiler's `bin` directory first on `PATH`.

### Using the engine

`build/rooksac` is a UCI engine. Add it to Cute Chess, Arena or any UCI GUI, or type commands into it:

```text
uci
position startpos moves e2e4
go movetime 1000
```

### Training a model

```bash
uv sync --extra research
uv run python -m research.pipeline run --smoke-test --output research/runs/smoke
uv run python -m research.pipeline run --config research/configs/lichess.toml \
    --input "<lichess_db_standard_rated_YYYY-MM.pgn.zst>" --output research/runs/my-run
```

Load the result with `setoption name ModelPath value <run>/model/rooksac_policy_value.rks` and `setoption name EvalMode value Hybrid`. See [docs/ML.md](docs/ML.md).

### Running the tests

```bash
make test        # C++, Python and frontend suites
make check       # plus Playwright end-to-end tests against the real engine
```

The individual commands are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#tests).

## Limitations

- No measured Elo. The UI's six levels are search depths, not ratings, and engine-vs-engine results so far are inconclusive.
- Neural evaluation is far too slow to help at normal time controls, and the trained model is weak.
- Policy move ordering costs about 17× in search speed and is off by default.
- The Learn page has five fixed exercises, not a generated puzzle set.
- Single-threaded search, with no pondering, opening book or tablebases.
- The web app has no accounts or online play; saved games stay in the browser.
- The backend depends on python-chess, which is GPL-3.0-or-later (see [docs/PROVENANCE.md](docs/PROVENANCE.md)).

## Documentation

| Document | Contents |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Components, data flow, backend API and WebSocket protocol, frontend structure, deployment |
| [ENGINE](docs/ENGINE.md) | Rules, search, evaluation, time management, UCI, testing, benchmarks, match results |
| [ML](docs/ML.md) | Features, network, training pipeline, first real run, using a model in the engine |
| [MODEL_FORMAT](docs/MODEL_FORMAT.md) | The `.rks` binary format |
| [PRD](docs/PRD.md) | Goals, users, requirements, scope, limitations, next steps |
| [DECISIONS](docs/DECISIONS.md) | Key technical decisions and their trade-offs |
| [DEVELOPMENT](docs/DEVELOPMENT.md) | Build, run, test, train, configure, Docker, release checklist, troubleshooting |
| [PROVENANCE](docs/PROVENANCE.md) | Licences, third-party data and dependencies |
| [CHANGELOG](CHANGELOG.md) | Release history |

## Repository layout

```text
engine/      C++20 engine: include/rooksac, src, apps, tests
research/    training pipeline, PyTorch model, configs, tests
tools/       PGN extraction, model export/download, match runner, opening suites
app/         backend (FastAPI) and frontend (React)
deploy/      Dockerfiles, Compose, nginx
docs/        the documents above, plus benchmark data
```

## License

MIT, see [LICENSE](LICENSE). Third-party notices are in [NOTICE](NOTICE).
