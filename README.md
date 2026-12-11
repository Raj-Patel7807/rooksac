# RookSac

> Every sacrifice has a purpose.

RookSac is a personal learning project: a C++20 chess engine, an offline PyTorch pipeline for training a policy/value network on real games, native C++ inference for that network, and a small web app for playing against the engine.

What works today, and what does not, is tracked in [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md). Planned work is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Features (implemented and tested)

- **Rules:** bitboards, FEN, make/unmake, legal move generation (castling, en passant, promotions), perft-checked against Chess Programming Wiki positions.
- **Search:** negamax alpha-beta with iterative deepening, quiescence, transposition table, PVS, aspiration windows, null-move pruning, late move reductions, killer/history ordering, SEE.
- **Evaluation:** tapered classical evaluation (PeSTO piece-square tables, pawn structure, king safety, mobility). Optional neural or hybrid evaluation from a `.rks` model, with fallback to classical.
- **Protocol:** UCI, including time controls and engine options (`Hash`, `EvalMode`, `ModelPath`, …).
- **ML tooling:** PGN extraction with game-level train/val/test splits, training CLI, BatchNorm-fused export to `.rks` with a SHA-256 integrity check.
- **Web app:** FastAPI backend that manages a pool of engine processes, and a React frontend with clocks, move list and analysis view.

Not yet done: training on Lichess `.pgn.zst` dumps, a one-command training pipeline, a model trained on real data, and measured playing strength (no Elo estimate exists).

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
# Engine
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
ctest --test-dir build --output-on-failure
(printf "uci\nposition startpos\ngo depth 8\n"; sleep 2; echo quit) | ./build/rooksac   # quit aborts an unfinished search

# Backend
uv sync --frozen
uv run uvicorn app.backend.main:app --reload

# Frontend
cd app/frontend && npm ci && npm run dev
```

Full build, test and troubleshooting instructions: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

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
