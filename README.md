# RookSac

> Every sacrifice has a purpose.

RookSac is a personal learning project: a C++20 chess engine, an offline PyTorch pipeline for training a policy/value network on real games, native C++ inference for that network, and a small web app for playing against the engine.

What works today, and what does not, is tracked in [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md). Planned work is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Features (implemented and tested)

- **Rules:** bitboards, FEN, make/unmake, legal move generation (castling, en passant, promotions), perft-checked against Chess Programming Wiki positions.
- **Search:** negamax alpha-beta with iterative deepening, quiescence, transposition table, PVS, aspiration windows, null-move pruning, late move reductions, check extension, killer/history ordering, SEE.
- **Evaluation:** tapered classical evaluation (PeSTO piece-square tables, pawn structure, passed pawns, king safety, mobility, mop-up in won endgames). Optional neural or hybrid evaluation from a `.rks` model.
- **Protocol:** UCI with time controls, `score cp`/`score mate`, full PV, and the options `Hash`, `EvalMode`, `ModelPath`, `UsePolicy`, `NeuralWeight`.
- **Training:** one command from Lichess `.pgn.zst` dumps to a verified `.rks` model (streaming extraction, filters, game-level splits, resumable stages, export, and a C++/PyTorch parity check).
- **Web app:**
  - FastAPI backend with a bounded engine pool, validation, deadlines and cancellation.
  - React frontend: games against the engine or two players, clocks, PGN, and live WebSocket analysis.

## Release status (v1.0.0-rc.1)

This release is **classical-only**. The engine plays with its hand-written evaluation, which needs no model file.

Neural and hybrid modes work, and match PyTorch to within 1e-6 on the value, but they are not recommended:
- The only real model was trained for one epoch on about 0.65M positions.
- Native inference runs about 1000 times fewer nodes per second than classical search.
- In a 20-game match, hybrid scored 37.5% against classical.

No Elo rating has been measured. Details: [release notes](docs/releases/v1.0.0-rc.1.md) and [PROJECT_STATUS](docs/PROJECT_STATUS.md).

## Architecture

```mermaid
flowchart LR
  UI[React frontend] -->|REST / WebSocket| API[FastAPI backend]
  API -->|UCI over stdio| Engine[rooksac engine]
  GUI[Any UCI GUI] -->|UCI| Engine
  Engine --> Search[Search + TT]
  Search --> Eval[Classical / neural eval]
  Train[research/ PyTorch training] -. exports .rks .-> Eval
```

Python is never in the engine's search loop; the model is trained offline and loaded natively.

## Quick start

```bash
# Engine (on Windows with MinGW, put its bin directory first on PATH)
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
ctest --test-dir build --output-on-failure

# Backend (port 8000)
uv sync --frozen
uv run uvicorn app.backend.main:app --port 8000

# Frontend (http://localhost:3000, proxies /api to the backend)
cd app/frontend && npm ci && npm run dev
```

Or use the `Makefile` shortcuts (`make help`): `make setup`, `make build`, `make test`, `make dev`, `make docker-up`. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#make-shortcuts).

### Using the engine from a chess GUI

`build/rooksac` is a UCI engine: add it to any UCI GUI (Cute Chess, Arena, Banksia), or drive it by hand:

```text
uci
setoption name Hash value 64
position startpos moves e2e4
go movetime 1000
```

### Training a model

```bash
uv sync --extra research
uv run python -m research.pipeline run --smoke-test --output research/runs/smoke   # about 2 minutes, on the test fixture
uv run python -m research.pipeline run --config research/configs/lichess.toml --input <lichess_db_standard_rated_YYYY-MM.pgn.zst> --output research/runs/my-run
```

The pipeline writes `model/rooksac_policy_value.rks`. To use the model, see [docs/ml/README.md, section 5](docs/ml/README.md#5-using-a-model-in-the-engine).

Full build, test and troubleshooting instructions: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). Release steps: [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md).

## Limitations

- No measured Elo; engine levels in the UI are search depths, not ratings.
- Neural evaluation is too slow to help at normal time controls.
- No pondering, multi-threaded search, opening book or endgame tablebases.
- The web app has no accounts or online play. Saved games stay in the browser.
- The rate limit is held in process memory, so it applies per backend process.
- The backend depends on python-chess, which is GPL-3.0-or-later (see [NOTICE](NOTICE)).

## Repository layout

```text
engine/      C++20 engine: include/rooksac, src, apps (rooksac, rooksac_bench), tests
research/    PyTorch model, features, dataset, training, tests
tools/       PGN extraction, model export/download, match and SPRT scripts
app/         backend (FastAPI) and frontend (React + Vite)
deploy/      Dockerfiles, Compose, environment variable reference
docs/        status, roadmap, architecture, engine/ML/web docs, decision records
```

## License

MIT, see [LICENSE](LICENSE). Third-party data (PeSTO tables, test suites) is listed in [docs/PROVENANCE.md](docs/PROVENANCE.md).
