/** Short tactics lessons. Each solution is one legal move, checked by the unit tests. */
export interface Lesson {
    id: string;
    title: string;
    idea: string;
    fen: string;
    /** Prompt shown above the board. */
    task: string;
    solution: { from: string; to: string };
    explanation: string;
}

export const LESSONS: Lesson[] = [
    {
        id: "fork",
        title: "The fork",
        idea: "One piece attacks two targets at once, and only one can be saved.",
        fen: "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1",
        task: "White to move. Find the knight move that attacks two pieces.",
        solution: { from: "d5", to: "c7" },
        explanation: "Nc7+ checks the king and attacks the rook on a8. Black must deal with the check, then the rook falls.",
    },
    {
        id: "pin",
        title: "The pin",
        idea: "A piece cannot move because a more valuable piece stands behind it.",
        fen: "4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1",
        task: "White to move. Pin the knight to the king.",
        solution: { from: "f1", to: "b5" },
        explanation: "Bb5 puts the knight on c6 between the bishop and the king on e8. Moving the knight would be illegal.",
    },
    {
        id: "skewer",
        title: "The skewer",
        idea: "A pin in reverse: the valuable piece is in front and must move, exposing the one behind it.",
        fen: "4q3/8/4k3/8/8/8/8/R5K1 w - - 0 1",
        task: "White to move. Win the queen.",
        solution: { from: "a1", to: "e1" },
        explanation: "Re1+ checks the king along the e-file. Once the king steps aside, the rook takes the queen on e8.",
    },
    {
        id: "back-rank",
        title: "Back-rank mate",
        idea: "A king boxed in by its own pawns can be mated on the back rank.",
        fen: "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1",
        task: "White to move. Checkmate in one.",
        solution: { from: "a1", to: "a8" },
        explanation: "Ra8# gives check along the eighth rank, and the pawns on f7, g7 and h7 take away every flight square.",
    },
    {
        id: "discovery",
        title: "Discovered check",
        idea: "Moving one piece uncovers an attack from another behind it.",
        fen: "4k3/8/8/8/4N3/8/8/4R1K1 w - - 0 1",
        task: "White to move. Move the knight so that both pieces give check.",
        solution: { from: "e4", to: "f6" },
        explanation: "Nf6+ uncovers the rook on the e-file and the knight also checks. Against a double check only a king move helps.",
    },
    {
        id: "smothered-mate",
        title: "Smothered mate",
        idea: "A king surrounded by its own pieces has nowhere to go when a knight gives check.",
        fen: "6rk/6pp/8/6N1/8/8/8/6K1 w - - 0 1",
        task: "White to move. Checkmate in one.",
        solution: { from: "g5", to: "f7" },
        explanation: "Nf7# gives check, and the rook and pawns around the king take away every escape.",
    },
    {
        id: "rook-sacrifice",
        title: "The rook sacrifice",
        idea: "Material is worth giving up when it drags the king to a square where it can be mated.",
        fen: "5rk1/5pp1/6P1/8/8/8/3Q4/1K5R w - - 0 1",
        task: "White to move. Give up the rook to force mate.",
        solution: { from: "h1", to: "h8" },
        explanation: "Rh8+ forces Kxh8. Then Qh2+ Kg8 and Qh7 is mate, because the pawn on g6 protects the queen.",
    },
];
