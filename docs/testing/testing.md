# Testing

Tests establish confidence in actual behaviour; documentation and a passing compile do not. Add the smallest useful test at the layer where a regression can be isolated, keep a reproduction for every fixed defect, and record what was run.

## Suites

| Suite | Location | Covers |
| --- | --- | --- |
| C++ (CTest, 15 targets) | `engine/tests/` | core types, position/FEN, make/unmake, move generation, perft, agents, search, tactics, UCI, Zobrist/TT, evaluation, tuning, native inference, NNUE accumulator, benchmark |
| Backend | `app/backend/tests/` | health, analysis contract, validation, rate limiting, queue/timeout errors, WebSocket origin, pool lifecycle |
| Research | `research/tests/` | PGN extraction and splitting, feature encoding, training loop, export parity |
| Tools | `tools/tests/` | model download verification, Dockerfile static checks |
| Frontend (Vitest) | `app/frontend/src/test/` | API client, WebSocket client, env config, components |

Commands are in the [development guide](../DEVELOPMENT.md); the latest recorded results are in [project status](../PROJECT_STATUS.md).

## Priorities

Chess correctness first: perft against published references, make/unmake and hash restoration, checks, pins, castling, en passant, promotions, terminal and draw positions, malformed FEN/UCI input, and time interruption. See [Perft](perft.md).
