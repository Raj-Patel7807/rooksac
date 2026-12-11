# Perft

Perft ("performance test") counts the leaf nodes of the legal move tree to a fixed depth. It says nothing about playing strength. Matching trusted counts is strong evidence that move generation and make/unmake are correct. `perft::divide` prints the count for each root move, which narrows a mismatch down to one move.

## What `rooksac.perft` checks

1. **Shallow per-depth counts** for the six Chess Programming Wiki positions (depths 1–4).
2. **A 23-position reference suite** at deeper depths. Every expected count was confirmed with an independent move generator (python-chess) before it was recorded.

   | Position | Depth | Nodes | Exercises |
   | --- | --- | --- | --- |
   | Start position | 5 | 4,865,609 | ordinary play |
   | Kiwipete | 4 | 4,085,603 | castling, pins, en passant, promotions |
   | CPW 3 / 4 / 4 mirrored / 5 / 6 | 5 / 4 / 4 / 4 / 4 | 674,624 / 422,333 / 422,333 / 2,103,487 / 3,894,594 | standard suite, colour symmetry |
   | `r3k2r/8/8/8/8/8/8/R3K2R w KQkq -` | 4 | 314,346 | castling both sides |
   | `n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - -` | 4 | 182,838 | promotions with captures |
   | 6 en passant / castling-check cases | 6 | various | en passant, pinned and discovered-check en passant, castling that gives check |
   | 2 castling-rights cases | 4 | 1,274,206 / 1,720,476 | rights lost by capture, castling through attacks |
   | 7 promotion / stalemate / check cases | 4–7 | various | promotion out of / into check, underpromotion, self-stalemate, double check |

   The full list is `testReferenceSuite` in `engine/tests/perft-test.cpp`.
3. **Tree invariants.** The full legal tree from every suite position is walked to depth 3. After each `makeMove`, the test checks the position invariants, compares the incremental Zobrist hash with a full recomputation, confirms the mover's king is not in check, and checks that `toFen()` re-parses as a valid FEN with the same hash. After each `unmakeMove`, it checks that the FEN and the hash are restored exactly.
4. **Rule regressions:** castling in check and through check, absolute pins, en-passant discovered check, checkmate, stalemate, and the fifty-move rule.

The whole test takes about 2 s in a Release build.
