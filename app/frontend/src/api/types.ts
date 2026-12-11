/** Request and response shapes of the backend API (see docs/backend/README.md). */

export interface AnalysisRequest {
    fen: string;
    depth?: number;
    movetime_ms?: number;
}

export interface AnalysisResponse {
    job_id?: string;
    status?: string;
    fen: string;
    best_move?: string | null;
    depth?: number | null;
    nodes?: number | null;
    nps?: number | null;
    time_ms?: number | null;
    /** Centipawns from the side to move's point of view. */
    score_cp?: number | null;
    /** Moves to mate from the side to move's point of view; negative when being mated. */
    score_mate?: number | null;
    /** Principal variation in UCI notation. */
    pv?: string[];
}

export interface HealthResponse {
    status: "healthy" | "degraded";
    version: string;
    engine_ready: boolean;
    model_ready: boolean;
    eval_mode: string;
    fallback_active: boolean;
    active_workers: number;
    queue_size: number;
    max_workers: number;
}

export interface PgnImportRequest {
    pgn_text: string;
}

export interface PgnImportResponse {
    game_id: string;
    moves_count: number;
    result: string;
}

export interface SavedGame {
    id: string;
    date: string;
    pgn: string;
    white: string;
    black: string;
    result: string;
}

export type BoardTheme = "green" | "wood" | "slate";

export interface UserSettings {
    boardTheme: BoardTheme;
    showLegalMoves: boolean;
    showCoordinates: boolean;
    soundEnabled: boolean;
}

export const DEFAULT_SETTINGS: UserSettings = {
    boardTheme: "green",
    showLegalMoves: true,
    showCoordinates: true,
    soundEnabled: false,
};
