/** Game-state helpers on top of chess.js, the single source of client-side chess rules. */
import { Chess } from "chess.js";
import type { Color, Move, PieceSymbol } from "chess.js";

export interface GameResult {
    /** Winning side, or null for a draw. */
    winner: Color | null;
    reason: string;
}

/** Result determined by the position alone, or null while the game goes on. */
export function positionResult(chess: Chess): GameResult | null {
    if (chess.isCheckmate()) return { winner: chess.turn() === "w" ? "b" : "w", reason: "Checkmate" };
    if (chess.isStalemate()) return { winner: null, reason: "Stalemate" };
    if (chess.isInsufficientMaterial()) return { winner: null, reason: "Insufficient material" };
    if (chess.isThreefoldRepetition()) return { winner: null, reason: "Threefold repetition" };
    if (chess.isDrawByFiftyMoves()) return { winner: null, reason: "Fifty-move rule" };
    return null;
}

/** True if `side` has only a king, or a king and one minor piece, and so can never mate. */
export function cannotMate(chess: Chess, side: Color): boolean {
    const pieces = chess
        .board()
        .flat()
        .filter((p) => p !== null && p.color === side && p.type !== "k");
    return pieces.length === 0 || (pieces.length === 1 && (pieces[0]!.type === "n" || pieces[0]!.type === "b"));
}

/** Flag fall loses, unless the opponent cannot possibly mate (then it is a draw). */
export function timeoutResult(chess: Chess, flagged: Color): GameResult {
    const opponent: Color = flagged === "w" ? "b" : "w";
    if (cannotMate(chess, opponent)) return { winner: null, reason: "Timeout vs insufficient material" };
    return { winner: opponent, reason: `${sideName(flagged)} ran out of time` };
}

export function sideName(side: Color): string {
    return side === "w" ? "White" : "Black";
}

export function resultTag(result: GameResult | null): string {
    if (!result) return "*";
    if (result.winner === null) return "1/2-1/2";
    return result.winner === "w" ? "1-0" : "0-1";
}

const PIECE_VALUES: Record<Exclude<PieceSymbol, "k">, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START_COUNTS: Record<Exclude<PieceSymbol, "k">, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };

export interface Material {
    /** Pieces each side has captured, as piece letters of the opponent's colour. */
    capturedBy: Record<Color, PieceSymbol[]>;
    /** Material balance in pawns from White's point of view. */
    balance: number;
}

export function material(chess: Chess): Material {
    const counts: Record<Color, Record<string, number>> = { w: {}, b: {} };
    let balance = 0;
    for (const piece of chess.board().flat()) {
        if (!piece || piece.type === "k") continue;
        counts[piece.color][piece.type] = (counts[piece.color][piece.type] ?? 0) + 1;
        balance += (piece.color === "w" ? 1 : -1) * PIECE_VALUES[piece.type];
    }
    const capturedBy: Record<Color, PieceSymbol[]> = { w: [], b: [] };
    for (const type of ["q", "r", "b", "n", "p"] as const) {
        // Promotions can leave more pieces than the starting count; clamp at zero.
        for (let i = counts.b[type] ?? 0; i < START_COUNTS[type]; ++i) capturedBy.w.push(type);
        for (let i = counts.w[type] ?? 0; i < START_COUNTS[type]; ++i) capturedBy.b.push(type);
    }
    return { capturedBy, balance };
}

/** Square of the king of the side to move when it is in check. */
export function checkedKingSquare(chess: Chess): string | null {
    if (!chess.inCheck()) return null;
    for (const row of chess.board()) {
        for (const piece of row) {
            if (piece && piece.type === "k" && piece.color === chess.turn()) return piece.square;
        }
    }
    return null;
}

/** Parses a move typed as SAN ("Nf3", "exd5", "e8=Q") or UCI ("g1f3", "e7e8q"). */
export function parseTypedMove(chess: Chess, text: string): Move | null {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const uci = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i.exec(trimmed);
    const candidates = chess.moves({ verbose: true });
    if (uci) {
        const [, from, to, promo] = uci;
        return (
            candidates.find(
                (m) => m.from === from.toLowerCase() && m.to === to.toLowerCase() && (m.promotion ?? "") === (promo?.toLowerCase() ?? ""),
            ) ?? null
        );
    }
    const normalized = trimmed.replace(/[+#!?]+$/, "");
    return candidates.find((m) => m.san.replace(/[+#]$/, "") === normalized) ?? null;
}

/** Converts a UCI move list to SAN starting from `fen`; stops at the first illegal move. */
export function uciLineToSan(fen: string, line: string[]): string[] {
    const chess = new Chess(fen);
    const san: string[] = [];
    for (const uci of line) {
        try {
            const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
            san.push(move.san);
        } catch {
            break;
        }
    }
    return san;
}

export const START_FEN = new Chess().fen();

/** Builds a PGN with standard headers for a game given as SAN moves from `startFen`. */
export function buildPgn(sanMoves: string[], headers: Record<string, string>, startFen: string = START_FEN): string {
    const chess = new Chess(startFen);
    for (const san of sanMoves) chess.move(san);
    for (const [key, value] of Object.entries(headers)) chess.setHeader(key, value);
    if (startFen !== START_FEN) {
        chess.setHeader("SetUp", "1");
        chess.setHeader("FEN", startFen);
    }
    return chess.pgn();
}

/** A game's starting point: a position and the moves already played from it. */
export interface StartPosition {
    startFen: string;
    moves: string[];
}

/**
 * Reads a FEN or a PGN typed or pasted by the user. A PGN keeps its moves (and its FEN
 * header, if any), so a game can continue from its last position.
 */
export function parseStartPosition(text: string): StartPosition | { error: string } {
    const trimmed = text.trim();
    if (!trimmed) return { error: "Paste a FEN or a PGN." };
    try {
        const chess = new Chess(trimmed);
        if (chess.isGameOver()) return { error: "The game is already over in that position." };
        return { startFen: chess.fen(), moves: [] };
    } catch {
        // Not a FEN; try PGN.
    }
    const chess = new Chess();
    try {
        chess.loadPgn(trimmed);
    } catch (err) {
        return { error: err instanceof Error ? `Not a valid FEN or PGN: ${err.message}` : "Not a valid FEN or PGN." };
    }
    if (chess.isGameOver()) return { error: "The game is already over in that position." };
    return { startFen: chess.getHeaders().FEN ?? START_FEN, moves: chess.history() };
}

/** Today's date in PGN format (YYYY.MM.DD). */
export function pgnDate(date: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

/** Parses a PGN for headers and legality; returns an error message on failure. */
export function parsePgn(text: string): { chess: Chess } | { error: string } {
    const chess = new Chess();
    try {
        chess.loadPgn(text);
    } catch (err) {
        return { error: err instanceof Error ? err.message : "The PGN could not be parsed." };
    }
    if (chess.history().length === 0) return { error: "The PGN contains no moves." };
    return { chess };
}
