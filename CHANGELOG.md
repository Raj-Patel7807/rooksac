# Changelog

All notable changes to RookSac are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Second audit and redesign (2026-12-19)

- **Engine:** piece-square tables were upside down; corrected (+296 Elo against the previous build).
  Exact king-and-pawn endings, table-driven slider attacks, pin-aware legality, AVX2 build, static
  pruning and logarithmic reductions (+165 Elo). `go infinite` waits for `stop`.
- **ML:** a small value network trained on Stockfish-evaluated Lichess positions replaces the CNN
  for leaf scores. A pilot network is about level with Classical; the full run is still to come. `.rks` format version 3 (version 2 still loads). New pipeline stages
  `value_data` and `value_train`.
- **Training data:** the default config uses all twelve 2014 archives for both networks, with the game
  cap shared evenly between months. The value network now skips short, bullet, abandoned, mismatched
  and repeated games (`[value_filters]`); `max_rating_gap` is new. `train.log_every` and
  `value.skip_opening_ply` are gone (the latter moved to `[value_filters]`).
- **Training logs:** each stage explains itself and shows progress, speed and time left. A native probe
  that cannot start is reported before training and not after it.
- **Fixed:** the pipeline test failed in CI, where no engine is built. The model checksum in the report
  is now that of the file, so `sha256sum` confirms it.
- **Analysis:** results stream after every finished depth.
- **Frontend:** every page redesigned around a scoresheet identity with a new logo, typeface and
  dark and light palettes. Home replays Kasparov v Topalov 1999. Seven lessons. Delete asks for
  confirmation. Phones keep the board in place while moves are played.
- **Deployment:** Compose limits come from the environment; nginx accepts PGNs up to the backend's
  limit; CI builds both images.

### First product upgrade

Product upgrade (merged in #3). The findings that drove it are in
[docs/PRODUCT_AUDIT.md](docs/PRODUCT_AUDIT.md).

### Documentation

- Rewritten README with screenshots, architecture and request-flow diagrams, depth-8 benchmarks,
  evaluation-mode speeds, model metrics and match results. PRD, ENGINE, ML, DEVELOPMENT and
  CONTRIBUTING brought up to date; a low-depth evaluation swing is recorded as a known issue.

### Engine

- `info string model error: <reason>` on stdout when a model cannot be loaded (including a missing
  configured path), and `info string evalstats mode … value_evals … policy_evals …` before every
  `bestmove`, so the mode actually used is always visible.
- Hybrid with `NeuralWeight 0` skips the network; weight 100 runs Neural only.

### Backend

- `eval_mode`, `neural_weight` and `use_policy` per request (REST and WebSocket); 409 when a
  request needs a model that is not loaded. Results report the mode used and network call counts.
- `/health` reports model readiness, load errors, model size, available modes and fallback.
- Settings validated at startup. PGN import reports the correct move count.

### Docker

- Optional model directory mounted read-only; mode, weight, policy and model path set from the
  environment. Backend port published on 127.0.0.1 only; the rate limit sees real client
  addresses through the frontend proxy. `make docker-health`.

### Frontend

- Branding, a dark-first design system with a light theme, and real page addresses: Home, Play,
  Analysis, Learn, Games, Settings, About and a 404 page.
- Board: seven colour themes, three piece sets, animation speed, premoves, right-click arrows and
  square marks (with a tap mode for touch screens), fullscreen.
- Play: evaluation mode choice, draw offers, start from FEN or PGN, copy FEN/PGN, PGN download,
  per-move time caps in timed games.
- Analysis: mode used, network calls, speed and time; best-move arrow; whole-game evaluation graph.
- Learn: five tactics exercises. About: live server and model status.

### ML

- Three-epoch run on the same data: legal top-1 30.4% (was 25.5%), value MSE 0.863 (was 0.868).
  Hybrid with it scored 27.5% against Classical over 20 games, so Classical stays the default.

---

## [1.0.0-rc.1] — 2026-12-11

Release candidate. Classical-only: the engine ships without a trained model, and the one real-data
model produced so far is weaker than classical play. Verification results are in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#release-checklist).

### Engine

- Rule hardening: impossible FEN positions rejected; 23-position perft reference suite with a
  full-tree make/unmake and Zobrist invariant walk; ASan/UBSan run recorded.
- Search: check extension, repetition detection against UCI game history, full PV output, per-depth
  UCI `info` lines, `score mate N` for mate scores.
- Evaluation: endgame mop-up and passed-pawn terms (king distance, rule of the square, rook behind
  passer). NNUE placeholder removed.
- Neural: `.rks` v2 loader with SHA-256 check, value-only forward path, `ROOKSAC_MODEL_PATH`,
  clear per-`go` fallback message when a model cannot be used; a failed reload unloads the model.

### ML pipeline

- One command (`python -m research.pipeline run`) from `.pgn`/`.pgn.gz`/`.pgn.zst` to an exported
  `.rks` with streaming filters, game-level split, resumable fingerprinted stages and a native
  parity check. Smoke test in the automated suite.

### Backend

- Liveness/readiness/health endpoints, bounded engine pool with deadlines, kill-on-cancel and crash
  restart, FEN validation, versioned WebSocket analysis protocol, `pv` and `time_ms` in results.
- Docker image runs as a non-root user, holds no model and defaults to Classical.
- Frontend image healthcheck probes `127.0.0.1` (it probed `localhost`, which resolved to IPv6 and
  always failed).

### Frontend

- Rebuilt play flow: side choice, depth levels, clocks, promotion, keyboard input, move navigation,
  saved games and PGN, live analysis with reconnect, persisted settings. Playwright E2E against the
  real backend and engine.

### Documentation

- Documentation consolidated into README, ARCHITECTURE, ENGINE, ML, MODEL_FORMAT, PRD, DECISIONS,
  DEVELOPMENT and PROVENANCE; release checklist and third-party notices for bundled dependencies.

---

## [0.1.0] — 2026-11-03

First complete internal milestone of the RookSac chess engine and web application (not a public release).

### Engine (C++20)

#### Added

- Core chess primitives: `Square`, `Piece`, `Color`, `Move` (compact 16-bit encoding), `MoveList`
  bounded stack, bitboard helpers, and compile-time leaper attack tables.
- `Position` with piece bitboards, square mailbox, side-to-move, castling rights, en-passant
  target, ply/fifty-move counters, and transactional FEN parsing / serialization.
- Reversible `makeMove` / `unmakeMove` with full `UndoState` including incremental Zobrist hash
  updates.
- Compile-time leaper attack generation; ray-stepping slider attacks; square-attack detection.
- Staged pseudo-legal move generation (captures, quiet moves, special moves).
- Legal move filtering via make-check-unmake; check, checkmate, stalemate, and fifty-move draw
  detection.
- Perft certification suite validated against known node counts at depths 1–5 for multiple
  positions.
- `RandomAgent` and `GreedyAgent` baseline policies with match harness.
- Fail-soft Negamax search with iterative deepening, aspiration windows, and PV extraction.
- Quiescence search resolving capture / promotion chains; cooperative stop token.
- Staged move ordering: PV-move first (score 40 000), then MVV-LVA captures, then quiet moves
  ordered by killer heuristic, history heuristic, and PST deltas.
- Alpha-Beta pruning with null-move pruning, late-move reduction (depth-scaled formula), and
  principal variation search.
- Classical tapered evaluation: PSTs, pawn structure (doubled, isolated, passed), king safety,
  mobility, and game-phase blending.
- Zobrist hashing with 64 MB transposition table (4 M entries) and generational aging.
- `SearchOptions` compile-time configuration; `SearchBenchmark` perft + speed harness.
- Texel tuning: MSE objective, sigmoid, SPRT statistical testing, and parameter serializer.
- Native neural evaluator: 18-plane feature encoding, HalfKP-style NNUE sparse accumulator with
  incremental updates, and value calibration.
- Supervised policy-value network (PyTorch, 18-plane input) with training pipeline and dataset
  split isolation.
- Universal Chess Interface (`EngineSession`): `uci`, `isready`, `position`, `go depth/movetime`,
  `stop`, `setoption`, `ucinewgame`, `quit`; `setoption name Hash value N` (MB).
- Standalone `rooksac` UCI executable and `rooksac_bench` benchmark binary.
- Match execution harness (`rooksac_match_harness`).
- History heuristic: 12 × 64 table updated on beta cutoffs with depth² bonus.
- Depth-scaled LMR (`base + depth/5`); progressive aspiration window doubling on failure.

### Backend (Python / FastAPI)

#### Added

- FastAPI service with `/api/v1/health`, `/api/v1/analysis`, `/api/v1/pgn/import` endpoints.
- `BoundedEnginePool` with persistent UCI worker processes; eliminates ~800 ms per-request
  startup overhead.
- Graceful `shutdown()` lifecycle method for worker cleanup.
- `resolve_engine_binary()` with environment override, build-directory scan, and PATH fallback.
- PGN parser (`tools/pgn_extract`) with result validation; import endpoint with size guard.
- CORS, request-size, and depth-limit guards.

### Frontend (React / TypeScript)

#### Added

- React TypeScript chess application: interactive board, play mode, analysis mode, and saved games.
- Production build with Vite; unit tests with Vitest.

### Infrastructure

#### Added

- CMake C++20 build with Ninja; `cmake --preset release` and `cmake --preset debug`.
- CTest suite: 13 test targets across primitives, position, movegen, perft, agents, search, UCI,
  transposition table, evaluation, tuning, neural evaluation, and NNUE.
- GitHub Actions CI: C++ build + CTest (Ubuntu, GCC), Python backend + ML tests, and frontend
  build + test.
- `.clang-format`, `.editorconfig`, `.gitattributes`, and `.gitignore`.
- Production multi-stage Docker packaging with security hardening.
- Architecture Decision Records (ADRs) 001–025 covering all major design decisions.

### Performance (measured on release build, GCC 14.2.0)

| Benchmark                   | Before                  | After                   |
| --------------------------- | ----------------------- | ----------------------- |
| `rooksac_bench` depth-4 NPS | ~1 383 000              | ~1 469 000 (+6%)        |
| Startpos depth 8 wall time  | ~800 ms (incl. startup) | 112 ms                  |
| Kiwipete depth 8 wall time  | ~2 260 ms               | ~1 780 ms (−21%)        |
| Backend per-request startup | ~800 ms                 | ~0 ms (persistent pool) |

---

[Unreleased]: https://github.com/Raj-Patel7807/rooksac/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Raj-Patel7807/rooksac/releases/tag/v0.1.0
