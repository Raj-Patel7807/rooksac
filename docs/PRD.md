# Product requirements

This describes what RookSac is meant to do and what it actually does. Everything listed as a feature is implemented and covered by tests.

## Goals

RookSac is a personal learning project, built to understand and demonstrate:

1. how a chess engine works: rules, search and evaluation, built from first principles in C++20 and checked against reference data
2. how to train a neural network on real game data and run it natively inside that engine
3. how to put an engine behind a small, safe web service and a usable browser interface

Correctness and honest measurement come before playing strength.

## Users

- **Players:** people who want a game against the engine, or a quick analysis of a position, in the browser.
- **Chess GUI users:** people who load the `rooksac` binary into Arena, Cute Chess or another UCI GUI.
- **Developers and reviewers:** people reading the code to see how an engine, a training pipeline and a web stack fit together.

## Core features

| Area | Feature |
| --- | --- |
| Engine | Legal chess including castling, en passant, promotions and draw rules; alpha-beta search with standard enhancements; classical tapered evaluation; UCI with time controls |
| Engine | Optional neural or hybrid evaluation from a `.rks` model, with classical fallback |
| ML | One command from Lichess `.pgn.zst` archives to a verified `.rks` model; a smoke-test mode; resumable stages; CPU or CUDA |
| Web | Play the engine (side choice, six depth levels, clocks) or a two-player game on one device |
| Web | Live analysis: evaluation bar, score, depth, principal variation, best-move arrow |
| Web | Game library in the browser: save, import and export PGN, open in analysis |
| Ops | Docker images for backend and frontend, health endpoints, Compose file |

## User workflows

1. **Play a game:**
   - Open the app and choose the engine or two players, then a side, a level and a time control.
   - Move by click, drag or typed SAN/UCI.
   - Resign, take back (untimed games only) or play to the end; the result dialog explains how the game ended.
   - Save the game or copy its PGN.
2. **Analyse:** load a FEN or PGN, step through the moves or play variations, and watch the live evaluation and best line.
3. **Review saved games:** open a saved game in analysis, download it, or delete it.
4. **Use the engine in a GUI:** build `rooksac` and add it as a UCI engine.
5. **Train a model:**
   - Download Lichess archives and run the pipeline (or the smoke test).
   - Point the engine at the exported `.rks` with `ModelPath`.
   - Compare the modes with `tools/run_match.py`.

## Functional requirements

- **Legality:** the engine never plays an illegal move. Move generation matches published perft counts, and FEN input describing an impossible position is rejected.
- **Input safety:** the engine accepts every standard UCI command used by GUIs, ignores malformed input, and keeps the previous position when a `position` command is invalid.
- **Always plays:** the engine returns a legal move under any time limit, and plays without a model file.
- **Model integrity:** a model file that fails its format or checksum checks is rejected with a clear message. Native inference matches PyTorch within 1e-4 on the value and 1e-3 on the policy logits.
- **Backend validation:** the backend analyses only legal positions, bounds depth and time, and never runs more engine processes than configured.
- **Clean cancellation:** a cancelled or timed-out job never leaks output into another job.
- **Frontend:** shows the server's status, keeps working offline for two-player games, and reconnects analysis after a dropped connection.

## Non-functional requirements

- **Engine:** builds with GCC, Clang or MSVC as C++20; no runtime dependencies; passes all tests under ASan and UBSan.
- **Training:** fits a laptop. Data is streamed from compressed archives, CPU is the default, and CUDA is used when available.
- **Reproducibility:**
  - Pipeline stages are seeded and fingerprinted.
  - Benchmarks and matches record their conditions.
  - Results that were not measured are not claimed.
- **Security:** the containers run as non-root users; there are no secrets in the frontend bundle.
- **Code:** small and readable enough that one developer can explain every part.

## Out of scope

- online play, accounts, ratings, matchmaking, or server-side game storage
- draw offers to the engine, premoves, and pondering
- an opening book, endgame tablebases, or multi-threaded search
- an efficiently updatable network (NNUE) or a large network
- Kubernetes, microservices, or a database

## Known limitations

- **Strength:** no Elo has been measured. The UI levels are search depths, not ratings.
- **The model:** the only real model (one epoch, 0.65M positions) is much weaker than classical evaluation in the engine. The release is classical-only, and no model is shipped.
- **Neural speed:** neural evaluation is about 1000× slower than classical.
- **Rate limit:** the backend rate limit is per process and held in memory.
- **Licence:** the backend and research tools depend on python-chess (GPL-3.0-or-later); see [PROVENANCE.md](PROVENANCE.md).
- **Testing gaps:** end-to-end tests and sanitizers run locally, not in CI. Only Chromium is tested.

## Next steps

- A faster neural evaluation, so that a model can compete with classical search at equal time.
- Longer training on more data, judged by engine matches rather than loss alone.
- End-to-end and sanitizer runs in CI.
- Larger matches to settle the inconclusive strength results.
