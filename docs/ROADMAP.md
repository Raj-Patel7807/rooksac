# Roadmap

The single source for planned work. Current facts are in [PROJECT_STATUS](PROJECT_STATUS.md).
Phases run in order. A phase finishes when its criteria are met and its tests have been run. Nothing here is complete until the status page says so.

| Phase | Goal | Done when |
| --- | --- | --- |
| 01 Repository cleanup | Honest docs, one roadmap, dev guide, CI matches the repo | Status page verified against tests; obsolete reports removed |
| 02 Core correctness | Prove rules, make/unmake, hashing and input handling | Rule/edge-case matrix covered by tests; perft at documented depths; sanitizer run or limitation recorded; invalid FEN/UCI rejected safely |
| 03 Search, evaluation, endgame | Better decisions, measured | Each change has before/after bench and match evidence; endgame tests (K+P, rook, pawn races); unused research code kept or removed with reasons |
| 04 Data and one-command training | Lichess `.pgn.zst` → trained `.rks` with `python scripts/train.py --config configs/default.yaml` | Streaming `.zst` extraction; filters with reported counts; game-level split; stage reuse and resume; CPU first, CUDA optional; smoke test in automated tests; real metrics from a real run, or a plain statement that none exists |
| 05 Native model integration | Trained model used safely by the engine | Python/C++ parity on a golden corpus; classical always works; neural mode fails clearly without a model; classical vs neural vs hybrid match report |
| 06 Backend | Reliable engine interaction | Input validation, bounded workers, timeouts/cancellation, no cross-session UCI state, honest health; one test against a real engine process |
| 07 Frontend | Smooth play vs engine | Side choice, real difficulty levels, clocks, promotions, move navigation, PGN import/export, analysis, responsive layout, loading/error/reconnect states; no dead controls |
| 08 Final verification | Clean, demo-ready repository | All suites re-run and recorded; end-to-end game through the UI; README matches reality; classical-only release stated plainly if no trained model exists |

Status (2026-12-11): phases 01–08 are done; v1.0.0-rc.1 is a classical-only release candidate ([release notes](releases/v1.0.0-rc.1.md)).

## Next steps

- A fast neural evaluation (incrementally updated network) so a model can compete with classical search at equal time.
- Longer training runs on more data, judged by engine matches rather than loss alone.
- Playwright E2E and the sanitizer build in CI.
- A larger, quieter match against the previous release to settle the inconclusive strength result.

## Known risks

- Full Lichess dumps are tens of GB; Phase 04 must stream and filter, and training must fit a laptop-class CPU/GPU.
- A slower neural evaluator may weaken play at fixed time. Phase 05 must measure this rather than assume a gain.
- Strength claims need paired-colour matches with enough games; small samples are reported as inconclusive.
