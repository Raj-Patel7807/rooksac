# Product requirements

This page describes what RookSac is meant to do and what it actually does today. Everything listed as a feature is implemented and covered by tests.

## Goals

RookSac is a personal learning project. It is built to understand and show:

1. **How a chess engine works:** rules, search and evaluation, built from first principles in C++20 and checked against reference data.
2. **How to train a neural network on real games and run it inside that engine:** with no Python at play time, and with honest measurement of whether it helps.
3. **How to put an engine behind a safe web service and a good browser interface.**

Correctness and honest measurement come before playing strength.

## Users

- **Players:** people who want to play the engine, play a friend on one device, analyse a position or practise tactics in the browser.
- **Chess program users:** people who load the `rooksac` binary into Arena, Cute Chess or another UCI program.
- **Developers and reviewers:** people reading the code to see how an engine, a training pipeline and a web stack fit together.

## Core features

| Area | Feature |
| --- | --- |
| Engine | Every chess rule, including castling, en passant, promotion and all draw rules; alpha-beta search with standard enhancements; a hand-written evaluation that blends middlegame and endgame; UCI with time controls |
| Engine | Optional Neural or Hybrid evaluation from a `.rks` model, and optional policy move ordering; the mode actually used is reported after every search |
| ML | One command from Lichess `.pgn.zst` archives to a verified `.rks` model; a smoke-test mode; resumable stages; CPU or CUDA |
| Backend | Analysis over REST and WebSocket with the evaluation mode chosen per request; health endpoints that report model status and errors |
| Web: Play | The engine (side, six depth levels, clocks, evaluation mode) or a two-player game on one device; premoves; draw offers; take back; start from a FEN or PGN |
| Web: Board | Right-click arrows and square highlights (tap mode on touch screens), 7 board themes, 3 piece sets, animation speed, fullscreen |
| Web: Analysis | Live evaluation bar, score, depth, nodes, speed, best line and best-move arrow; a whole-game evaluation graph; FEN and PGN import and export |
| Web: other pages | Home, Learn (tactics exercises), Games (saved games in the browser), Settings (dark, light or system theme), About (live server status), a 404 page |
| Ops | Docker images for the backend and frontend, health checks, a Compose file with an optional read-only model directory |

## User workflows

1. **Play a game:**
   - Open Play and choose the engine or two players, then a side, a level, a time control and (for the engine) the evaluation mode.
   - Move by click, drag or typing a move in SAN or UCI notation.
   - Queue a premove while the engine thinks, offer a draw, take back a move (untimed games only), resign, or play to the end. The result dialog explains how the game ended.
   - Save the game, copy or download its PGN, or open it in Analysis.
2. **Analyse:**
   - Load a FEN or PGN, step through the moves or play your own variations.
   - Watch the live evaluation and best line, and draw arrows to plan.
   - Evaluate the whole game to get a graph, then click the graph to jump to a move.
3. **Practise:** solve the tactics exercises on the Learn page.
4. **Review saved games:** open a saved game in Analysis, download it, or delete it.
5. **Use the engine in a chess program:** build `rooksac` and add it as a UCI engine.
6. **Train a model:**
   - Download Lichess archives and run the pipeline, or run the smoke test first.
   - Point the engine at the exported `.rks` file with `ModelPath`, or mount it in Docker.
   - Compare the modes with `tools/run_match.py`.

## Functional requirements

- **Legality:** the engine never plays an illegal move. Move generation matches published perft counts, and a FEN that describes an impossible position is rejected.
- **Input safety:** the engine accepts every standard UCI command used by chess programs, ignores malformed input, and keeps the previous position when a `position` command is invalid.
- **Always plays:** the engine returns a legal move under any time limit, and plays without a model file.
- **Model integrity:** a model file that fails its format or checksum checks is rejected, and the reason is reported over UCI and by the backend's `/health`. Native inference matches PyTorch within 1e-4 on the value and 1e-3 on the policy logits.
- **No silent fallback:** a request for Neural, Hybrid or policy ordering when no model is loaded is refused (HTTP 409) instead of quietly running Classical.
- **Backend validation:** the backend analyses only legal positions, limits depth, time and evaluation settings to fixed ranges, and never runs more engine processes than configured.
- **Clean cancellation:** a cancelled or timed-out job never leaks output into another job.
- **Premoves:** a premove is played only if it is legal when its turn comes; otherwise it is dropped with a notice.
- **Frontend:** shows the server's status, keeps working offline for two-player games, and reconnects analysis after a dropped connection.

## Non-functional requirements

- **Engine:** builds with GCC, Clang or MSVC as C++20, has no runtime dependencies, and passes all tests under ASan and UBSan.
- **Training:** fits a laptop. Data is streamed from compressed archives, CPU is the default, and CUDA is used when available.
- **Reproducibility:**
  - Pipeline stages are seeded and fingerprinted.
  - Benchmarks and matches record their conditions.
  - Results that were not measured are not claimed.
- **Security:** the containers run as non-root users, the backend port is published on localhost only, and there are no secrets in the frontend bundle.
- **Accessibility:** keyboard navigation, visible focus, labelled controls, reduced-motion support and a phone-friendly layout.
- **Code:** small and readable enough that one developer can explain every part.

## Out of scope

- online play, accounts, ratings, matchmaking, or server-side game storage
- pondering, an opening book, endgame tablebases, or multi-threaded search
- an efficiently updatable network (NNUE) or a large network
- Kubernetes, microservices, or a database

## Known limitations

- **Strength:** no Elo has been measured against other engines. The levels in the app are search depths, not ratings.
- **The models:** two models have been trained (one and three epochs on 0.65 million positions). Both make the engine weaker than Classical in Hybrid matches (37.5% and 27.5% over 20 games). Classical is the default, and no model is shipped.
- **Neural speed:** neural evaluation is about 1000× slower per position than classical, and policy ordering slows Classical search by about 17×.
- **Rate limit:** the backend rate limit is per process and held in memory.
- **Lessons:** the Learn page has five fixed exercises, not a puzzle database.
- **Licence:** the backend and research tools depend on python-chess (GPL-3.0-or-later); see [PROVENANCE.md](PROVENANCE.md).
- **Testing gaps:** browser end-to-end tests and sanitizers run locally, not in CI. Only Chromium is tested.

## Next steps

- A faster neural evaluation, so that a model can compete with classical search at equal time.
- Longer training on more data, judged by engine matches rather than loss alone.
- Browser end-to-end and sanitizer runs in CI.
- Larger matches to settle the inconclusive strength results.
