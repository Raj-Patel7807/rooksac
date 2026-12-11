/** Engine strength levels and score formatting. */
import type { AnalysisRequest, AnalysisResponse } from "../api/types";

export interface EngineLevel {
    level: number;
    /** Search depth in plies sent to the engine. */
    depth: number;
}

/**
 * Strength is controlled only by search depth. These levels are not calibrated to any
 * rating scale; higher levels search deeper and play stronger.
 */
export const ENGINE_LEVELS: EngineLevel[] = [
    { level: 1, depth: 1 },
    { level: 2, depth: 2 },
    { level: 3, depth: 4 },
    { level: 4, depth: 6 },
    { level: 5, depth: 8 },
    { level: 6, depth: 12 },
];

export const DEFAULT_LEVEL = 3;

export function levelDepth(level: number): number {
    return (ENGINE_LEVELS.find((l) => l.level === level) ?? ENGINE_LEVELS[DEFAULT_LEVEL - 1]).depth;
}

/**
 * Builds the engine request for a move. With a clock running low, a move-time budget
 * of about 1/30 of the remaining time replaces the depth limit so the engine does not flag.
 */
export function engineMoveRequest(fen: string, level: number, remainingMs: number | null, incrementMs: number): AnalysisRequest {
    const depth = levelDepth(level);
    if (remainingMs !== null && remainingMs < 30_000) {
        const budget = Math.floor(remainingMs / 30 + incrementMs * 0.8);
        return { fen, depth, movetime_ms: Math.max(10, Math.min(budget, 60_000)) };
    }
    return { fen, depth };
}

/** Engine score converted to White's point of view, as a pawn value or mate distance. */
export interface WhiteScore {
    cp: number | null;
    mate: number | null;
}

export function whiteScore(result: AnalysisResponse): WhiteScore {
    const sign = result.fen.split(" ")[1] === "b" ? -1 : 1;
    return {
        cp: result.score_cp == null ? null : sign * result.score_cp,
        mate: result.score_mate == null ? null : sign * result.score_mate,
    };
}

export function formatScore(score: WhiteScore): string {
    if (score.mate !== null) return score.mate > 0 ? `M${score.mate}` : `-M${-score.mate}`;
    if (score.cp !== null) return `${score.cp > 0 ? "+" : ""}${(score.cp / 100).toFixed(2)}`;
    return "—";
}
