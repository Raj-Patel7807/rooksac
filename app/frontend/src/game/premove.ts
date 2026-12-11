/**
 * Premoves: a move queued while the opponent is thinking. When queued, a premove only has
 * to be geometrically possible for the piece (pieces may move or be captured before it
 * runs). It is checked against the real position with chess.js when it is executed, and
 * dropped if it is not legal then, so an illegal premove can never be played.
 */
import { Chess } from "chess.js";
import type { Color, PieceSymbol, Square } from "chess.js";

export interface Premove {
    from: string;
    to: string;
    promotion?: PieceSymbol;
}

const FILES = "abcdefgh";

function square(file: number, rank: number): string | null {
    return file >= 0 && file < 8 && rank >= 0 && rank < 8 ? `${FILES[file]}${rank + 1}` : null;
}

function coords(sq: string): [number, number] {
    return [FILES.indexOf(sq[0]), Number(sq[1]) - 1];
}

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * Squares the `color` piece on `from` could reach if other pieces were out of the way,
 * including both pawn captures and castling while the king and rights are in place.
 */
export function premoveTargets(fen: string, from: string, color: Color): string[] {
    const chess = new Chess(fen);
    const piece = chess.get(from as Square);
    if (!piece || piece.color !== color) return [];
    const [f, r] = coords(from);
    const out: string[] = [];
    const add = (sq: string | null) => sq && out.push(sq);
    const rays = (dirs: number[][]) => {
        for (const [df, dr] of dirs) {
            for (let i = 1; i < 8; ++i) add(square(f + df * i, r + dr * i));
        }
    };

    switch (piece.type) {
        case "p": {
            const dir = color === "w" ? 1 : -1;
            add(square(f, r + dir));
            if ((color === "w" && r === 1) || (color === "b" && r === 6)) add(square(f, r + 2 * dir));
            add(square(f - 1, r + dir));
            add(square(f + 1, r + dir));
            break;
        }
        case "n":
            for (const [df, dr] of KNIGHT) add(square(f + df, r + dr));
            break;
        case "b":
            rays(BISHOP_DIRS);
            break;
        case "r":
            rays(ROOK_DIRS);
            break;
        case "q":
            rays(ROOK_DIRS);
            rays(BISHOP_DIRS);
            break;
        case "k": {
            for (const [df, dr] of KING) add(square(f + df, r + dr));
            const rights = chess.getCastlingRights(color);
            const home = color === "w" ? "e1" : "e8";
            if (from === home) {
                if (rights.k) add(color === "w" ? "g1" : "g8");
                if (rights.q) add(color === "w" ? "c1" : "c8");
            }
            break;
        }
    }
    return out;
}

export function isPremoveCandidate(fen: string, from: string, to: string, color: Color): boolean {
    return premoveTargets(fen, from, color).includes(to);
}

/** True when a pawn of `color` on `from` would promote by moving to `to`. */
export function premoveNeedsPromotion(fen: string, from: string, to: string, color: Color): boolean {
    const piece = new Chess(fen).get(from as Square);
    return piece?.type === "p" && piece.color === color && to[1] === (color === "w" ? "8" : "1");
}

/** The premove as a legal move in `fen`, or null if it cannot be played there. */
export function resolvePremove(fen: string, premove: Premove): { from: string; to: string; promotion?: string } | null {
    const chess = new Chess(fen);
    const match = chess
        .moves({ verbose: true })
        .find((m) => m.from === premove.from && m.to === premove.to && (m.promotion ?? undefined) === (premove.promotion ?? undefined));
    return match ? { from: match.from, to: match.to, promotion: match.promotion } : null;
}
