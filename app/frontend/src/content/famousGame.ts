/** The rook sacrifice replayed on the home page. Moves of a played game are facts, not assets. */
export const FAMOUS_GAME = {
    white: "Garry Kasparov",
    black: "Veselin Topalov",
    event: "Wijk aan Zee, 1999",
    /** Half-moves before 24.Rxd4, where the replay starts. */
    startPly: 46,
    /** Last half-move shown: 31.Qxf6. */
    endPly: 61,
    pgn: `[Event "Hoogovens"]
[Site "Wijk aan Zee"]
[Date "1999.01.20"]
[White "Kasparov, Garry"]
[Black "Topalov, Veselin"]
[Result "1-0"]

1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6 9. Qxh6 Bb7
10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6 17. g3 Kb8
18. Na5 Ba8 19. Bh3 d5 20. Qf4+ Ka7 21. Rhe1 d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4
25. Re7+ Kb6 26. Qxd4+ Kxa5 27. b4+ Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3
32. Qxa6+ Kxb4 33. c3+ Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7 38. Bxc4 bxc4
39. Qxh8 Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0`,
    /** Marks given by most annotators, shown next to the move. */
    marks: { 47: "!!", 49: "!!" } as Record<number, string>,
    notes: {
        46: "White to move. Material is level.",
        47: "A rook for a pawn. If Black takes, the king on a7 loses its cover.",
        48: "Topalov accepts.",
        49: "The second rook. Taking it with the queen allows mate in four.",
        51: "The king can only run forward.",
        54: "Move 27, and Black's king stands on a4.",
        61: "White has won nearly everything back and the king is still running. Topalov resigned on move 44.",
    } as Record<number, string>,
};
