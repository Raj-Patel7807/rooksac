import io
import uuid
from typing import Any, Dict, Optional, Tuple

import chess.pgn

from fastapi import APIRouter, Header, HTTPException, Response, status

from app.backend.config import settings
from app.backend.engine_manager import EVAL_MODES, MODEL_MODES, BoundedEnginePool, ProgressCallback
from app.backend.schemas import (
    AnalysisRequest,
    AnalysisResponse,
    HealthResponse,
    PgnImportRequest,
    PgnImportResponse,
    normalize_fen,
)
from tools.pgn_extract import parse_game

router = APIRouter()
pool = BoundedEnginePool(
    binary_path=settings.ENGINE_BINARY_PATH,
    max_workers=settings.MAX_CONCURRENT_WORKERS,
    max_queue_size=settings.MAX_QUEUE_SIZE,
    eval_mode=settings.ENGINE_EVAL_MODE,
    model_path=settings.ENGINE_MODEL_PATH,
    use_policy=settings.ENGINE_USE_POLICY,
    neural_weight=settings.ENGINE_NEURAL_WEIGHT,
    hash_mb=settings.ENGINE_HASH_MB,
)


@router.get("/live")
async def liveness():
    """Liveness: the API process is serving requests. Never touches the engine."""
    return {"status": "alive"}


async def _health() -> HealthResponse:
    state = await pool.ping_readiness()
    defaults = state["default_options"]
    available = list(EVAL_MODES) if state["model_ready"] else [m for m in EVAL_MODES if m not in MODEL_MODES]
    return HealthResponse(
        status="healthy" if state["engine_ready"] else "degraded",
        version=settings.VERSION,
        engine_ready=state["engine_ready"],
        model_ready=state["model_ready"],
        eval_mode=defaults.eval_mode,
        configured_eval_mode=settings.ENGINE_EVAL_MODE,
        available_modes=available if state["engine_ready"] else [],
        use_policy=defaults.use_policy,
        neural_weight=defaults.neural_weight,
        fallback_active=state["fallback_active"],
        model_error=state["model_error"],
        model_details=state["model_details"] or None,
        active_workers=pool.active_count,
        queue_size=pool.waiting_count,
        max_workers=pool.max_workers,
    )


@router.get("/health", response_model=HealthResponse)
async def health_check():
    """Status report: always 200; ``status`` is "degraded" when no engine worker can start."""
    return await _health()


@router.get("/ready", response_model=HealthResponse)
async def readiness(response: Response):
    """Readiness: 200 when an engine worker is ready, 503 otherwise."""
    health = await _health()
    if not health.engine_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return health


# Analysis failure kinds mapped to (HTTP status, client-facing message). Internal error
# details are logged by the pool and never returned to clients.
ANALYSIS_ERRORS = {
    "busy": (status.HTTP_429_TOO_MANY_REQUESTS, "Engine queue full. Please retry shortly."),
    "timeout": (status.HTTP_504_GATEWAY_TIMEOUT, "Analysis request timed out."),
    "engine_unavailable": (status.HTTP_503_SERVICE_UNAVAILABLE, "Engine analysis service unavailable."),
    "model_unavailable": (
        status.HTTP_409_CONFLICT,
        "No neural model is loaded on the server, so Neural, Hybrid and policy ordering are unavailable.",
    ),
}


async def run_analysis(
    fen: str, req: AnalysisRequest, on_progress: Optional[ProgressCallback] = None
) -> Tuple[Optional[str], Dict[str, Any]]:
    """Runs a request whose FEN is already validated. Returns (error_kind, result); error_kind is None on success."""
    result = await pool.execute_analysis(
        fen=fen,
        depth=req.depth,
        movetime_ms=req.movetime_ms,
        timeout=settings.JOB_TIMEOUT_SECONDS,
        eval_mode=req.eval_mode,
        neural_weight=req.neural_weight,
        use_policy=req.use_policy,
        on_progress=on_progress,
    )
    if result.get("queue_full"):
        return "busy", result
    if result.get("timeout"):
        return "timeout", result
    if result.get("model_unavailable"):
        return "model_unavailable", result
    if "error" in result:
        return "engine_unavailable", result
    return None, result


@router.post("/analysis", response_model=AnalysisResponse)
async def request_analysis(req: AnalysisRequest, x_request_id: Optional[str] = Header(None)):
    request_id = x_request_id or str(uuid.uuid4())
    try:
        fen = normalize_fen(req.fen)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    error_kind, result = await run_analysis(fen, req)
    if error_kind is not None:
        code, message = ANALYSIS_ERRORS[error_kind]
        raise HTTPException(status_code=code, detail=message)

    return AnalysisResponse(
        job_id=request_id,
        status="completed",
        fen=fen,
        best_move=result.get("best_move"),
        depth=result.get("depth"),
        nodes=result.get("nodes"),
        nps=result.get("nps"),
        score_cp=result.get("score_cp"),
        score_mate=result.get("score_mate"),
        time_ms=result.get("time_ms"),
        pv=result.get("pv") or [],
        eval_mode=result.get("eval_mode"),
        neural_weight=result.get("neural_weight"),
        use_policy=result.get("use_policy"),
        value_evals=result.get("value_evals"),
        policy_evals=result.get("policy_evals"),
    )


@router.post("/pgn/import", response_model=PgnImportResponse)
async def import_pgn(req: PgnImportRequest):
    if len(req.pgn_text.encode("utf-8")) > settings.MAX_PGN_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="PGN payload exceeds maximum permitted size",
        )

    parsed = parse_game(req.pgn_text)
    if not parsed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or unparseable PGN game structure",
        )

    game = chess.pgn.read_game(io.StringIO(req.pgn_text))
    return PgnImportResponse(
        game_id=parsed["game_id"],
        moves_count=sum(1 for _ in game.mainline_moves()) if game else 0,
        result=str(parsed["score"]),
    )
