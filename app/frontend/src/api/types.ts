/** Request and response shapes of the backend API (see docs/ARCHITECTURE.md). */

export type EvalMode = "Classical" | "Neural" | "Hybrid";

export interface AnalysisRequest {
    fen: string;
    depth?: number;
    /** Time cap; the search stops at the depth or the time, whichever comes first. */
    movetime_ms?: number;
    /** Omit to use the server default. Neural and Hybrid are refused (409) without a model. */
    eval_mode?: EvalMode;
    /** Neural share of a Hybrid evaluation, 0-100. */
    neural_weight?: number;
    use_policy?: boolean;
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
    /** Evaluation the engine actually used, as it reported it. */
    eval_mode?: EvalMode | null;
    neural_weight?: number | null;
    use_policy?: boolean | null;
    /** Network value and policy evaluations measured during the search. */
    value_evals?: number | null;
    policy_evals?: number | null;
}

export interface HealthResponse {
    status: "healthy" | "degraded";
    version: string;
    engine_ready: boolean;
    model_ready: boolean;
    /** Mode used by requests that do not choose one. */
    eval_mode: EvalMode;
    configured_eval_mode: EvalMode;
    available_modes: EvalMode[];
    use_policy: boolean;
    neural_weight: number;
    /** A configured model-based default is running on Classical evaluation. */
    fallback_active: boolean;
    model_error?: string | null;
    model_details?: { blocks?: number; channels?: number; value_hidden?: number } | null;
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
