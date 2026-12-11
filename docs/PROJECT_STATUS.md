# Project status

Factual snapshot of what the repository does today. Planned work lives in the [roadmap](ROADMAP.md).
Last verified: 2026-12-11 on Windows 11, GCC 14.2 (MinGW), Python 3.12 (uv), Node 22.

RookSac is a personal learning project: a C++20 chess engine, a supervised policy/value
network trained offline in PyTorch, and a small web app for playing against the engine.

## Implemented and verified by automated tests

| Area | What exists | Evidence |
| --- | --- | --- |
| Core rules | Bitboards, FEN parsing with rejection of impossible positions, make/unmake with `UndoState`, legal move generation (castling, en passant, promotions), checkmate/stalemate/50-move/insufficient material | `rooksac.position`, `rooksac.movegen`, `rooksac.perft` (23-position reference suite to depth 4–7, full-tree invariant walk) |
| Hashing | Incremental Zobrist keys, checked against full recomputation at every perft-walk node | `rooksac.zobrist_tt`, `rooksac.perft` |
| Search | Negamax alpha-beta, iterative deepening, quiescence, TT, PVS, aspiration windows, null-move pruning, LMR, killers, history, SEE, check extension; full PV in UCI output; repetition draws along the search path and against UCI game history | `rooksac.search`, `rooksac.uci`, `rooksac.tactical` |
| Evaluation | Tapered classical evaluation (PeSTO PSTs, pawn structure, king safety, mobility, bishop pair, rook files); endgame mop-up and passed-pawn terms (king distance, rule of the square, rook behind passer) | `rooksac.eval`, `rooksac.endgame` (KQK/KRK mates within fifty moves, K+P and pawn-race promotions) |
| Time / UCI | Time manager (movetime, clocks, increments), UCI session incl. `EvalMode`, `ModelPath`, `UsePolicy`, `NeuralWeight`, `Hash`, `bench` | `rooksac.uci` |
| Native inference | `.rks` v2 loader with SHA-256 check, residual CNN forward pass, 18-plane encoding matching Python golden tensors, policy move ordering, reported classical fallback; loaded-model path tested with a synthetic model generated at test time | `rooksac.neural_eval`, `rooksac.uci` |
| ML pipeline | One command (`python -m research.pipeline run`) from `.pgn`/`.pgn.gz`/`.pgn.zst` through streaming header filters, sampling, game-level hash split, streamed training, held-out evaluation, `.rks` export and a native C++ parity check, with fingerprinted resumable stages | `research/tests` (smoke test of the whole pipeline on a 300-game Lichess fixture) |
| Backend | FastAPI `/live`, `/ready`, `/health`, `/analysis`, `/pgn/import`, versioned WebSocket analysis with cancel; bounded pool with deadlines, kill-on-cancel and crash restart; FEN legality validation; rate limiting | `app/backend/tests` (includes real-engine runtime tests) |
| Frontend | React 19 app: engine or two-player games with side choice, depth-based levels, clocks with flag fall, move navigation, keyboard move input, promotion, results, saved games and PGN; live WebSocket analysis with PV; persisted settings | `app/frontend` Vitest suite, Playwright E2E (`npm run e2e`) |

## Implemented but not adequately tested

- C++ inference against a trained model runs only when an ignored local `research/checkpoints/model_test.rks` exists. The synthetic-model test and the Python parity test (`research/tests/test_native_parity.py`, which needs a built probe) cover the same code path otherwise.
- Frontend E2E: Playwright runs against the real backend and engine locally. It is not part of CI, and only Chromium (desktop and Pixel 7 emulation) is tested.
- Docker and Render/Vercel configuration: static Dockerfile checks are automated. Both images were built and run together by hand in Phase 08 (see below); `docker compose up` itself was not run, and Render/Vercel deploys were never tried.

## Partially implemented

- **Difficulty:** six levels set only the search depth; they are not calibrated to any rating scale.
- **Strength measurement:** match harness and SPRT tooling exist; the only recorded match (depth-2 negamax vs greedy, 20 games) is not a rating.

## Not implemented

- A well-trained model. The only real-data model so far is a first run of 1 epoch (see [ML pipeline](ml/README.md#first-real-run-2026-12-11)); it predicts the played move about a quarter of the time and its value head is weak. Inside the engine it is far weaker than classical: about 1000 times fewer nodes per second, and Hybrid scored 37.5% over 20 games (see [ML docs, section 5](ml/README.md#5-using-a-model-in-the-engine)).
- A fast neural evaluation (incrementally updated network); the current CNN forward pass manages under 1.1k NPS.
- PGN export in the play view (not verified to exist).

## Kept but outside the core path

`tuning.cpp` (evaluation MSE, parameter JSON, SPRT calculator; no optimiser loop) and the random/greedy/negamax agents used by `rooksac_match_harness`. Both are small and tested, so they were kept in Phase 03. The NNUE placeholder, which had fixed weights and was never called, was removed.

## Known defects

- **Odd/even score swing:** the start-position score still alternates with depth (92 cp at depth 7, 0 at depth 8), the usual odd/even effect: in odd-depth searches White makes one more developing move. A 15 cp tempo bonus only reduced the swing slightly and lost a 120-game match (44.6%, M-005), so it was not kept. The PV is now reported in full.

## Verification results (2026-12-11)

Run on Windows 11 with GCC 14.2 (MinGW runtime first on `PATH`), Python 3.12, Node 22.

| Suite | Command | Result |
| --- | --- | --- |
| C++ engine (clean Release build) | `ctest --test-dir build --output-on-failure` | 15/15 passed |
| Backend | `uv run python -m unittest discover -s app/backend/tests` | 10/10 passed |
| Research | `uv run python -m unittest discover -s research/tests` | 22/22 passed |
| Tools | `uv run python -m unittest discover -s tools/tests` | 7/7 passed |
| Frontend | `npm run lint` · `npx tsc -b` · `npm test` · `npm run build` · `npm run e2e` | clean · clean · 37/37 passed · built · 6/6 passed |

Phase 02 (2026-12-11): all 15 C++ suites also pass under AddressSanitizer + UndefinedBehaviorSanitizer (GCC 13.3, Debug, WSL Ubuntu 24.04, `-DROOKSAC_ENABLE_SANITIZERS=ON`) with no sanitizer reports. The Release perft suite takes about 2 s; under ASan it takes about 10 min.

Phase 03 (2026-12-11): 15/15 C++ suites pass (new `rooksac.endgame`, NNUE placeholder test removed); tools 7/7. Change-by-change match results are in [ENGINE_STRENGTH.md](ENGINE_STRENGTH.md); the three kept changes are inconclusive, and the rejected tempo bonus measured negative.

Phase 04 (2026-12-11): C++ 15/15, research 39/39 (includes the pipeline smoke test and the native parity test), tools 7/7, backend 10/10. One real pipeline run on January–March 2014 Lichess data, stopped after one epoch to save time.

Phase 06 (2026-12-11): C++ 15/15, research 39/39, tools 7/7, backend 27/27 (17 new runtime tests, most starting real engine processes). Backend image built with Docker 29.5 and run by hand:
- runs as uid 10001
- `/live` and `/ready` return 200
- `/health` reports Classical with no model
- mate-in-one analysis returns `score_mate: 1`
- an illegal FEN returns 400
- `docker stop` exits with code 0 in about 1 s

Phase 07 (2026-12-11): frontend lint, typecheck and build are clean; Vitest 37/37 and Playwright 6/6 pass against the real backend and engine. Backend 28/28.

Phase 08 (2026-12-11, release candidate v1.0.0-rc.1, classical-only):
- clean Release and Debug builds: 15/15 each
- ASan + UBSan (WSL): 15/15, no sanitizer reports
- backend 28/28, research 39/39, tools 7/7
- frontend from a clean `npm ci`: lint and typecheck clean, Vitest 37/37, build OK, Playwright 6/6
- the backend and frontend images were built and run together on a private network: backend healthy as uid 10001, frontend healthy as `nginx` (uid 101; its healthcheck was fixed to probe `127.0.0.1`), serves the app and proxies `/api` to the backend, and a mate-in-one analysis through the proxy returns `score_mate: 1`; both containers stop cleanly
- real-model parity re-checked (64 positions)
- match against `main`: 60 games, 55.0%, inconclusive

Details and the release gate are in the [release notes](releases/v1.0.0-rc.1.md).

Not run: clang-tidy, `docker compose up` with the checked-in file (its fixed container names clashed with other local containers), CI on GitHub, a real UCI GUI.
