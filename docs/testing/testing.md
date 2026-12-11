# Testing

Tests establish confidence in actual behaviour; documentation and a passing compile do not. Add the smallest useful test at the layer where a regression can be isolated, keep a reproduction for every fixed defect, and record what was run.

## Suites

| Suite | Location | Covers |
| --- | --- | --- |
| C++ (CTest, 16 targets) | `engine/tests/` | core types, position/FEN, make/unmake, move generation, perft, agents, search, tactics, UCI, Zobrist/TT, evaluation, endgame conversion, tuning, native inference, NNUE accumulator, benchmark |
| Backend | `app/backend/tests/` | health, analysis contract, validation, rate limiting, queue/timeout errors, WebSocket origin, pool lifecycle |
| Research | `research/tests/` | PGN extraction and splitting, feature encoding, training loop, export parity |
| Tools | `tools/tests/` | model download verification, Dockerfile static checks |
| Frontend (Vitest) | `app/frontend/src/test/` | API client, WebSocket client, env config, components |

Commands are in the [development guide](../DEVELOPMENT.md); the latest recorded results are in [project status](../PROJECT_STATUS.md).

## Rules correctness matrix

| Rule / invariant | Where it is tested |
| --- | --- |
| Square, piece and 16-bit move encoding | `rooksac.core-types` |
| FEN syntax, semantic validation, round trip | `rooksac.position` (`testFenCorpus`, `testSemanticFenValidation`) |
| Attacks, sliders with blockers, pseudo-legal moves | `rooksac.movegen` |
| Legal moves: pins, checks, double check, evasions | `rooksac.perft` reference suite and regression corpus |
| Castling: rights, through/into/out of check, lost by capture | `rooksac.perft` reference suite (castling cases), `testSpecialRulesRegressionCorpus` |
| En passant incl. pinned and discovered-check cases | `rooksac.perft` reference suite, `testSpecialRulesRegressionCorpus` |
| Promotions and underpromotions | `rooksac.perft`, `rooksac.uci` (`testMoveFormattingAndParsing`) |
| Make/unmake restores every field and the hash | `rooksac.perft` (`verifyTreeInvariants`), `rooksac.position` |
| Incremental Zobrist = full recomputation | `rooksac.perft` (`verifyTreeInvariants`), `rooksac.zobrist_tt` |
| Checkmate, stalemate, fifty-move rule | `rooksac.perft` (`testCheckmateAndStalemate`), `rooksac.search` |
| Insufficient material | `rooksac.eval` |
| Repetition (search path and game history) | `rooksac.search` (`testSearchPathRepetitionDetection`), `rooksac.uci` (`testGameHistoryRepetitionThroughUci`) |
| UCI move parsing, malformed and illegal input, all-or-nothing `position` | `rooksac.uci` |

Not covered: threefold-repetition adjudication in `evaluateGameState` (it has no game history; the GUI or match runner adjudicates).

## Sanitizers

The `clang-asan-ubsan` preset, or `-DROOKSAC_ENABLE_SANITIZERS=ON` with GCC/Clang on Linux, builds every test with AddressSanitizer and UndefinedBehaviorSanitizer. MinGW does not ship the sanitizer runtimes, so on Windows run it under WSL.

## Priorities

Chess correctness first: perft against published references, make/unmake and hash restoration, checks, pins, castling, en passant, promotions, terminal and draw positions, malformed FEN/UCI input, and time interruption. See [Perft](perft.md).
