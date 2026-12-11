import uuid
from typing import Any, Dict, Optional, Tuple

from fastapi import APIRouter, Header, HTTPException, Response, status

from app.backend.config import settings
from app.backend.engine_manager import BoundedEnginePool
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
    engine_ready, model_ready, fallback_active, model_details = await pool.ping_readiness()
    return HealthResponse(
        status="healthy" if engine_ready else "degraded",
        version=settings.VERSION,
        engine_ready=engine_ready,
        model_ready=model_ready,
        eval_mode=settings.ENGINE_EVAL_MODE,
        fallback_active=fallback_active,
        model_details=model_details if model_details else None,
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
}


async def run_analysis(fen: str, depth: int, movetime_ms: Optional[int]) -> Tuple[Optional[str], Dict[str, Any]]:
    """Runs a validated analysis. Returns (error_kind, result); error_kind is None on success."""
    result = await pool.execute_analysis(
        fen=fen, depth=depth, movetime_ms=movetime_ms, timeout=settings.JOB_TIMEOUT_SECONDS
    )
    if result.get("queue_full"):
        return "busy", result
    if result.get("timeout"):
        return "timeout", result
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

    error_kind, result = await run_analysis(fen, req.depth, req.movetime_ms)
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

    return PgnImportResponse(
        game_id=parsed["game_id"],
        moves_count=len(parsed["raw_text"].split()),
        result=str(parsed["score"]),
    )
