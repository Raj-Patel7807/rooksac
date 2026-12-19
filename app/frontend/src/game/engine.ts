/** Engine strength levels, evaluation options, requests and score formatting. */
import type { AnalysisRequest, AnalysisResponse, EvalMode, HealthResponse } from "../api/types";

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

/** How the engine evaluates positions. Neural and Hybrid need a model on the server. */
export interface EngineOptions {
    evalMode: EvalMode;
    /** Neural share in percent; used by Hybrid only. */
    neuralWeight: number;
    /** Order moves with the policy network (needs a model). */
    usePolicy: boolean;
}

export const DEFAULT_ENGINE_OPTIONS: EngineOptions = { evalMode: "Classical", neuralWeight: 50, usePolicy: false };

export const EVAL_MODE_INFO: Record<EvalMode, { label: string; summary: string }> = {
    Classical: { label: "Classical", summary: "Hand-written evaluation. Fastest and currently the strongest." },
    Neural: { label: "Neural", summary: "Trained value network only. Experimental and about 1000× slower per position." },
    Hybrid: { label: "Hybrid", summary: "Blend of classical and neural scores. Experimental." },
};

/** Match and speed results shown on the About page. Details and conditions: docs/ENGINE.md. */
export const MEASUREMENTS: string[] = [
    "Correcting upside-down piece tables gained about 296 Elo against the previous build (120 games, 5 s + 0.05 s each).",
    "Static pruning and deeper reductions gained about 165 Elo more under the same conditions.",
    "These are differences between builds of this engine. It has no rating against other engines or people.",
];

export function needsModel(options: EngineOptions): boolean {
    return options.evalMode !== "Classical" || options.usePolicy;
}

/** Why these options cannot be used with the server as it is now, or null if they can. */
export function optionsProblem(options: EngineOptions, health: HealthResponse | null): string | null {
    if (!needsModel(options)) return null;
    if (!health) return "The server cannot be reached to check for a neural model.";
    if (!health.model_ready) return "No neural model is loaded on the server, so only Classical evaluation is available.";
    return null;
}

export function parseEngineOptions(raw: unknown): EngineOptions {
    const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const mode = ["Classical", "Neural", "Hybrid"].includes(o.evalMode as string) ? (o.evalMode as EvalMode) : "Classical";
    const weight = typeof o.neuralWeight === "number" ? Math.min(100, Math.max(0, Math.round(o.neuralWeight))) : 50;
    return { evalMode: mode, neuralWeight: weight, usePolicy: o.usePolicy === true };
}

/** The request fields that select these options. Classical without policy sends them too, so the server default never decides. */
export function optionFields(options: EngineOptions): Pick<AnalysisRequest, "eval_mode" | "neural_weight" | "use_policy"> {
    return {
        eval_mode: options.evalMode,
        use_policy: options.usePolicy,
        ...(options.evalMode === "Hybrid" ? { neural_weight: options.neuralWeight } : {}),
    };
}

/**
 * Builds the engine request for a move. In timed games every move also gets a time cap
 * of about 1/30 of the remaining clock plus most of the increment, so a deep level cannot
 * spend the clock early; the search stops at the depth or the cap, whichever comes first.
 */
export function engineMoveRequest(
    fen: string,
    level: number,
    remainingMs: number | null,
    incrementMs: number,
    options: EngineOptions = DEFAULT_ENGINE_OPTIONS,
): AnalysisRequest {
    const request: AnalysisRequest = { fen, depth: levelDepth(level), ...optionFields(options) };
    if (remainingMs !== null) {
        const budget = Math.floor(remainingMs / 30 + incrementMs * 0.8);
        request.movetime_ms = Math.max(10, Math.min(budget, 60_000));
    }
    return request;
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

/** White's expected share in [0, 1] for bars and graphs; mates are pinned to the ends. */
export function whiteShare(score: WhiteScore | null): number {
    if (!score) return 0.5;
    if (score.mate !== null) return score.mate > 0 ? 1 : 0;
    if (score.cp !== null) return 1 / (1 + Math.pow(10, -score.cp / 400));
    return 0.5;
}

/** Engine's last score below which it accepts a draw offer, in centipawns from its own side. */
export const DRAW_ACCEPT_THRESHOLD_CP = -150;

/**
 * The engine accepts a draw only if its last search said it was clearly worse (or being
 * mated). `reply` is the engine's own last search, so its scores are from its point of view.
 */
export function engineAcceptsDraw(reply: AnalysisResponse | null): boolean {
    if (!reply) return false;
    if (reply.score_mate != null) return reply.score_mate < 0;
    return reply.score_cp != null && reply.score_cp <= DRAW_ACCEPT_THRESHOLD_CP;
}
