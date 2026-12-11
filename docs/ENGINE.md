# Engine

The C++20 engine in `engine/` is a standalone UCI program with no runtime dependencies beyond the standard library. This page explains how it works and how it is tested and measured. For how it fits into the rest of the project, see [ARCHITECTURE.md](ARCHITECTURE.md).

```text
engine/
  include/rooksac/   public headers (namespace rooksac)
  src/               implementation
  apps/              executables: rooksac (UCI), rooksac_bench, rooksac_nn_probe, rooksac_match_harness
  tests/             15 CTest suites
```

## Board and rules

- **Squares:** `a1 = 0` to `h8 = 63`. `Square::None` is an explicit sentinel. Bit helpers use C++20 `<bit>` and never shift by 64.
- **Position:** 12 piece bitboards, colour and total occupancy, and a 64-square mailbox for O(1) lookup. It also holds the side to move, castling rights, the en-passant square and both move counters.
- **Moves:** 16-bit encoding holding the from-square, the to-square and the promotion piece.
- **Make/unmake:** `makeMove(Move, UndoState&)` / `unmakeMove(Move, const UndoState&)` restore every field exactly, including the hash. No allocation happens during search.
- **FEN:** `Position::fromFen` is transactional and returns a result type. Besides syntax it rejects impossible positions:

  | Error | Rule |
  | --- | --- |
  | `InvalidKingCount` | exactly one king per side |
  | `PawnOnBackRank` | no pawns on rank 1 or 8 |
  | `SideNotToMoveInCheck` | the side that just moved cannot be in check |
  | `InconsistentCastlingRights` | each right needs its king and rook on their original squares |
  | `InconsistentEnPassantSquare` | the target and the pawn's origin are empty, and a pawn stands in front of the target |

- **Attacks:** precomputed `constexpr` tables for pawns, knights and kings. Bishops and rooks use ray stepping (not magic bitboards); a queen's attacks are the union of the two.
- **Move generation:** pseudo-legal captures and quiet moves, then legal filtering by make–check–unmake. Castling checks the king's start, transit and destination squares for attacks. En passant is simulated in full to catch discovered checks along the rank.
- **Game state:** `evaluateGameState` detects checkmate, stalemate and the fifty-move rule. `eval::hasInsufficientMaterial` covers K v K, K+minor v K, and same-coloured bishops.
- **Repetition:** the search scores a position that repeats one since the last irreversible move as a draw. It checks both its own path and the game history from UCI `position … moves`. It does not adjudicate threefold repetition at game level; the GUI or match runner does that.

## Hashing and transposition table

- **Zobrist keys:** 64-bit keys for each piece on each square, the side to move, the 16 castling states and the 8 en-passant files. They are updated incrementally in make/unmake. Tests compare them with a full `zobrist::computeHash` at every node of the perft invariant walk.
- **Entries:** the TT is a flat array of 16-byte entries holding:
  - the full key
  - the best move
  - the score (mate scores stored relative to the node, so they are independent of ply)
  - the depth
  - the bound (`Exact`, `Lower`, `Upper`)
  - the age
- **Replacement:** a new entry replaces an empty slot, the same key, an equal or shallower depth, or an older generation.
- **Size:** set with UCI `Hash` (default 64 MB, 1–1024).

## Search

Negamax alpha-beta (fail-soft) with iterative deepening, in `search.cpp`. Every enhancement is a flag in `SearchOptions`, and `SearchOptions::vanilla()` turns them all off for differential tests.

| Technique | Implementation |
| --- | --- |
| Iterative deepening | depth 1 upward; the last completed iteration's move is kept, and a legal move is always returned |
| Aspiration windows | ±50 cp around the previous score, doubled on fail-low/high, then a full window |
| Principal variation search | null window for non-PV moves, re-search on fail-high |
| Quiescence | captures and promotions with stand-pat, evasions when in check, max depth 32 |
| Transposition table | cutoffs from stored bounds, best move ordered first |
| Null-move pruning | R = 3, skipped in check, at PV nodes and without non-pawn material |
| Late move reductions | quiet moves from the fourth onward at depth ≥ 3: reduce `1 + depth / 5`, re-search on fail-high |
| Check extension | +1 ply when in check (up to ply 64) |
| Move ordering | PV/TT move, capture-promotions, promotions, MVV-LVA captures, SEE, two killers per ply, history |
| Mate scores | `30000 - ply`, reported over UCI as `score mate N` |

`searchMinimax` (no pruning) is kept next to `search` so tests can check that pruning does not change the result on quiet positions.

**Stopping:** a `SearchStopToken` (atomic flag) is checked every 1024 nodes and between iterations. An aborted iteration is discarded, and the result of the last completed one is returned.

## Evaluation

**Classical** (`evaluation.cpp`):
- A tapered score `(mg * phase + eg * (24 - phase)) / 24`. The phase comes from non-pawn material (N, B = 1, R = 2, Q = 4).
- Terms:
  - material and PeSTO piece-square tables
  - doubled, isolated and passed pawns
  - king shield and open files near the king
  - mobility
  - bishop pair
  - rooks on open and semi-open files
- All weights live in `EvalParameters`.

**Endgame terms** (endgame component only):
- **Mop-up:** when one side has no pawns and is at least a rook down, the stronger side gains `10 × (defending king's distance from the centre) + 4 × (14 − distance between kings)`. Without it the engine could not mate KRK from a corner within fifty moves.
- **Passed pawns:** each king is scored by its distance to the square in front of the pawn, weighted by how far the pawn has advanced. A pawn that a bare king can no longer catch (rule of the square) gains 400. A rook behind its own passer gains 20.

**Neural and hybrid** evaluation come from a `.rks` model; see [ML.md](ML.md#5-using-a-model-in-the-engine).

There is no opening book, no tablebase, and no position-specific code.

## Time management

`TimeManager::allocate` turns UCI limits into an `optimal` time (checked between iterations) and a `maximum` (a hard deadline inside the search):

- `movetime N`: optimal = maximum = N.
- Clock ≤ 100 ms: 1 ms.
- Clock ≤ 1500 ms (emergency): 30% of (clock − 100 ms), with no increment credit.
- Otherwise:
  - `base = (clock − 100) / movestogo` (40 if not given)
  - `optimal = base + min(¾ × increment, clock / 10)`
  - `maximum = min(clock − 100, 2 × optimal, clock / 5)`

At least 100 ms always stays on the clock, and no single move may use more than 20% of it. `uci-test.cpp` checks the schedule for 3+2, 10+0, 10+5, 15+10 and 30+0 clocks.

## UCI

| Command | Notes |
| --- | --- |
| `uci`, `isready`, `ucinewgame` | `ucinewgame` clears the TT and the game history |
| `position startpos\|fen <fen> [moves …]` | all-or-nothing: an invalid FEN or move leaves the previous position unchanged |
| `go depth/movetime/wtime/btime/winc/binc/movestogo/nodes/infinite` | the search runs on a worker thread and prints `info depth … score … nodes … nps … time … pv` each iteration |
| `stop`, `quit` | `quit` aborts an unfinished search |
| `bench` | fixed 8-position benchmark; the report goes to stderr, and only `info nodes N nps N` goes to stdout |

Options:
- `Hash`
- `EvalMode` (`Classical`, `Neural`, `Hybrid`)
- `ModelPath` (default from `ROOKSAC_MODEL_PATH`)
- `UsePolicy`
- `NeuralWeight`

Besides the standard `info` lines, the engine prints two `info string` lines that the backend relies on:
- `info string model error: <reason>` when a model cannot be loaded (missing file, bad magic, truncated, NaN weights, checksum mismatch). The path itself only goes to stderr.
- `info string evalstats mode <Classical|Neural|Hybrid> value_evals N policy_evals M` before every `bestmove`. It names the mode really used (Classical whenever no model is loaded) and how many network forward passes the search ran.

Stdout carries only protocol output; diagnostics go to stderr. Pondering is not supported. The engine identifies itself as `RookSac 0.1.0`.

## Testing

| Suite | Covers |
| --- | --- |
| `rooksac.core-types` | square, piece and move encoding |
| `rooksac.position` | FEN round trips, syntactic and semantic rejection, make/unmake for every move kind |
| `rooksac.movegen` | attacks, sliders with blockers, pseudo-legal moves |
| `rooksac.perft` | the perft reference suite and tree invariants (below) |
| `rooksac.zobrist_tt` | hashing, TT bounds, mate-score storage, replacement |
| `rooksac.search` | quiescence, stop token, fallback move, aspiration, null move, killers, search-path repetition |
| `rooksac.tactical` | mates and tactics from `tools/tactical_suite.epd` |
| `rooksac.eval`, `rooksac.endgame` | evaluation terms; KQK/KRK mates within fifty moves, K+P and pawn races promote |
| `rooksac.uci` | protocol, move parsing, malformed input, time controls, repetition through game history, `score mate` |
| `rooksac.neural_eval` | `.rks` loading and rejection, golden encoder tensors, forward pass on a synthetic model |
| `rooksac.agent`, `rooksac.tuning`, `rooksac.benchmark`, `rooksac.build-smoke` | baseline agents, tuning helpers, bench report |

**Perft:**
- Counts are checked for the six Chess Programming Wiki positions, plus a 23-position reference suite at depths 4–7. Every expected count was confirmed with an independent generator (python-chess). The suite covers:
  - castling rights lost by capture
  - pinned and discovered-check en passant
  - promotions into and out of check
  - underpromotion, self-stalemate and double check
- The full tree from every suite position is walked to depth 3. At each node the test checks:
  - the position's invariants
  - the incremental hash against a full recomputation
  - that the mover's king is not in check
  - that the FEN round trip works
  - that unmake restores the FEN and hash exactly
- The suite takes about 2 s in Release, about 5 min in Debug and about 10 min under ASan.

**Sanitizers:** `-DROOKSAC_ENABLE_SANITIZERS=ON` (or the `clang-asan-ubsan` preset) builds every test with ASan and UBSan. MinGW lacks the runtimes, so on Windows run them under WSL. The last run passed 15/15 with no reports (GCC 13.3, 2026-12-11).

## Benchmarks

`rooksac_bench [--depth N] [--reps N] [--json file] [--csv file]` and UCI `bench` search 8 fixed positions:
- the start position and Kiwipete
- a tactical middlegame and a kingside attack
- rook, queen and knight-pawn endgames
- a passed-pawn position

The report includes nodes, time, NPS, best move and score. Compare node counts between builds, because NPS depends on the machine and its load.

| Build (depth 4) | Total nodes | Data |
| --- | ---: | --- |
| Before pruning and SEE | 160,234 | [bench_depth4_before_pruning.json](benchmarks/bench_depth4_before_pruning.json) |
| After pruning and SEE | 39,079 | [bench_depth4_after_pruning.json](benchmarks/bench_depth4_after_pruning.json) |
| v1.0.0-rc.1 (with check extension) | 40,238 | UCI `bench` |

Depth 8 on the development laptop (Intel Core i5-12450H, Windows 11, GCC 14.2 `-O3`, one thread, 2026-12-11):

| Position | Nodes | Time | NPS | Best move |
| --- | ---: | ---: | ---: | --- |
| Startpos | 137,761 | 124 ms | 1,110,975 | g1f3 |
| Kiwipete | 1,231,623 | 1,921 ms | 641,136 | e2a6 |
| Tactical-Midgame | 177,218 | 246 ms | 720,398 | d1d3 |
| Rook-Endgame | 46,790 | 39 ms | 1,199,743 | b4f4 |
| Queen-Endgame | 162,091 | 67 ms | 2,419,268 | b2e5 |
| Knight-Pawn | 1 | 1 ms | — | e7e6 |
| Passed-Pawns | 4,652 | 2 ms | 2,326,000 | e3e2 |
| Kingside-Attack | 653,877 | 815 ms | 802,303 | c3d5 |
| **Total** | **2,414,013** | **3,215 ms** | **750,859** | |

The "Knight-Pawn" position (`8/4k3/8/5N2/8/8/4K3/8 b`) is king and knight against king, which the search recognises as a draw by insufficient material at the root, so it takes one node. Release NPS on this laptop ranges from about 470k to 1.1M depending on the position and the machine's load; the speed of each evaluation mode is in [ML.md](ML.md#engine-speed-by-mode).

## Strength measurement

No Elo rating has been measured. Changes are compared against the previous build with `tools/run_match.py` (see [DEVELOPMENT.md](DEVELOPMENT.md#matches)):
- Both sides use Classical with the same clock (5 s + 0.05 s).
- Paired openings come from `tools/openings_balanced.epd`: 200 positions within ±80 cp at depth 8, generated with `--generate-openings 200 --seed 1`.
- Each opening is played with both colours, with fresh engine processes per pair.
- Games end by mate, stalemate, insufficient material, the fifty-move rule, threefold repetition, or a 400-ply cap (counted as a draw).
- Reports give W/D/L, Elo with a 95% interval, and Wald SPRT (elo0 = 0, elo1 = 5, α = β = 0.05). A result whose interval includes zero is reported as inconclusive.

| Match | Candidate vs baseline | Games | W / D / L | Score | Elo [95% CI] |
| :-- | :-- | --: | :-- | --: | :-- |
| M-002 | mop-up evaluation vs previous build | 276 (stopped early) | 106 / 66 / 104 | 50.4% | ≈ +3 (±35) |
| M-003 | check extension vs M-002 | 120 | 34 / 54 / 32 | 50.8% | +5.8 [−40.5, +52.3] |
| M-004 | passed-pawn terms vs M-003 | 120 | 48 / 25 / 47 | 50.4% | +2.9 [−52.8, +58.8] |
| M-005 | 15 cp tempo bonus vs M-004 | 120 | 39 / 29 / 52 | 44.6% | −37.8 [−93.5, +16.1], rejected |
| rc.1 | `feat/endgame` vs `main` (5593b37) | 60 | 15 / 36 / 9 | 55.0% | +34.9 [−20.2, +91.7], SPRT inconclusive |

The kept changes are justified by their own tests; the matches only show that they did not cost measurable strength. Hybrid against Classical is in [ML.md](ML.md#5-using-a-model-in-the-engine).

The older `rooksac_match_harness` plays the built-in agents (random, greedy, negamax) against each other. A 20-game depth-2 negamax vs greedy smoke match won 20–0; this says nothing about rating.

## Known issues

- **Low-depth misjudgement with a large odd/even swing:** after `1.e4 Nc6 2.Nf3`, a depth-4 search plays `2...g5`, although `3.Nxg5` simply wins a pawn. With White to move after `2...g5`, depths 1–3 prefer `3.Nc3`. After `3.Nxg5`, the scores for Black at depths 1–4 are +152, +12, +74 and −35. Deeper searches (depth 5 and up) choose normal moves. The cause has not been found yet: the evaluation looks colour-symmetric, so quiescence and the side-to-move conversion are the next things to check. It mostly affects the low app levels (depths 1–4).
- **Odd/even score swing:** the start-position score alternates with depth (92 cp at depth 7, 0 at depth 8). A tempo bonus reduced the swing only slightly and lost M-005, so it was not kept.
- **Single-threaded search:** no pondering, opening book or tablebases.
- **No tuning loop:** `tuning.cpp` has the evaluation MSE, parameter JSON and an SPRT helper, but no optimiser loop; the default weights were not produced by tuning.
