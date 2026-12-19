import asyncio
import json
import logging
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional, Union

from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from app.backend.config import settings
from app.backend.engine_manager import ProgressCallback
from app.backend.routes import ANALYSIS_ERRORS, pool, router as api_router, run_analysis
from app.backend.schemas import AnalysisRequest, normalize_fen

WS_PROTOCOL_VERSION = 1
# Client-supplied request ids are echoed and logged only if short and plain.
_REQUEST_ID_PATTERN = re.compile(r"[A-Za-z0-9._-]{1,64}")
WS_MAX_MESSAGE_BYTES = 4096

# Configure structured logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s] %(message)s",
)
logger = logging.getLogger("rooksac.backend")

# In-memory sliding-window rate limiter, shared by HTTP requests and WebSocket messages.
_request_counts: Dict[str, List[float]] = {}


def is_rate_limited(client_ip: str, now: float) -> bool:
    """Records one request for client_ip and reports whether it exceeds the per-minute limit."""
    # Drop idle clients so the table cannot grow without bound.
    for ip in [ip for ip, times in _request_counts.items() if not times or now - times[-1] >= 60.0]:
        del _request_counts[ip]
    window = [t for t in _request_counts.get(client_ip, []) if now - t < 60.0]
    if len(window) >= settings.MAX_REQUESTS_PER_MINUTE:
        _request_counts[client_ip] = window
        return True
    window.append(now)
    _request_counts[client_ip] = window
    return False


def get_trusted_client_ip(request: Union[Request, WebSocket]) -> str:
    """
    Extracts client IP safely:
    Only trusts X-Forwarded-For if the direct peer connection originates from
    a configured TRUSTED_PROXIES IP. Otherwise uses request.client.host directly.
    """
    peer_ip = request.client.host if request.client else "unknown"
    if peer_ip in settings.TRUSTED_PROXIES:
        forwarded_for = request.headers.get("x-forwarded-for")
        if forwarded_for:
            # Client IP is the leftmost entry in X-Forwarded-For
            client_ip = forwarded_for.split(",")[0].strip()
            if client_ip:
                return client_ip
    return peer_ip


def startup_config_problems() -> List[str]:
    """Configuration mistakes worth a log line at startup; /health reports the outcome."""
    problems = []
    model = settings.ENGINE_MODEL_PATH
    if model and not os.path.isfile(model):
        problems.append(f"ENGINE_MODEL_PATH {model!r} does not exist; Neural and Hybrid will be unavailable")
    if settings.ENGINE_EVAL_MODE != "Classical" and not model:
        problems.append(f"ENGINE_EVAL_MODE={settings.ENGINE_EVAL_MODE} needs ENGINE_MODEL_PATH")
    if settings.ENGINE_USE_POLICY and not model:
        problems.append("ENGINE_USE_POLICY=true needs ENGINE_MODEL_PATH")
    return problems


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Controlled startup
    logger.info(
        json.dumps({
            "event": "startup",
            "environment": settings.ENVIRONMENT,
            "version": settings.VERSION,
            "eval_mode": settings.ENGINE_EVAL_MODE,
            "model_configured": bool(settings.ENGINE_MODEL_PATH),
            "max_workers": settings.MAX_CONCURRENT_WORKERS,
        })
    )
    for problem in startup_config_problems():
        logger.warning(json.dumps({"event": "config_warning", "message": problem}))
    yield
    # Clean shutdown of all persistent engine processes
    logger.info(json.dumps({"event": "shutdown_start"}))
    await pool.shutdown()
    logger.info(json.dumps({"event": "shutdown_complete"}))


def create_app() -> FastAPI:
    is_prod = settings.ENVIRONMENT == "production"
    app = FastAPI(
        title=settings.PROJECT_NAME,
        version=settings.VERSION,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
        lifespan=lifespan,
    )

    # Security headers, request ID & rate limit middleware
    @app.middleware("http")
    async def add_security_headers_and_rate_limit(request: Request, call_next):
        request_id = request.headers.get("x-request-id", "")
        if not _REQUEST_ID_PATTERN.fullmatch(request_id):
            request_id = str(uuid.uuid4())
        client_ip = get_trusted_client_ip(request)
        now = time.time()

        if is_rate_limited(client_ip, now):
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                content={"detail": "Rate limit exceeded. Maximum requests per minute reached."},
                headers={"X-Request-ID": request_id},
            )

        start_time = time.time()
        response: Response = await call_next(request)
        duration_ms = round((time.time() - start_time) * 1000, 2)

        # Structured request logging without sensitive data or verbose payloads
        logger.info(
            json.dumps({
                "event": "http_request",
                "request_id": request_id,
                "client_ip": client_ip,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            })
        )

        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    # Strict CORS configuration
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.ALLOWED_ORIGINS,
        allow_credentials=False,  # the API uses no cookies or credentials
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-Request-ID"],
    )

    # Live analysis over WebSocket. Protocol version 1, one job at a time per connection:
    #   client: {"type": "analyze", "id": "...", "fen": "...", "depth": 8, "movetime_ms": null}
    #           {"type": "cancel"} | {"type": "ping"}
    #   server: {"v": 1, "type": "progress", "id": ..., "data": {...}}  after each finished depth
    #           {"v": 1, "type": "result", "id": ..., "data": {...}}
    #           {"v": 1, "type": "error", "id": ..., "code": "...", "message": "..."}
    #           {"v": 1, "type": "cancelled", "id": ...} | {"v": 1, "type": "pong"}
    @app.websocket("/api/v1/ws/analysis")
    async def ws_analysis_endpoint(websocket: WebSocket):
        # Browsers always send Origin; non-browser clients may omit it.
        origin = websocket.headers.get("origin")
        if origin and origin not in settings.ALLOWED_ORIGINS:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        await websocket.accept()
        client_ip = get_trusted_client_ip(websocket)
        job: Optional[asyncio.Task] = None
        job_id: Optional[str] = None
        receive: Optional[asyncio.Task] = None

        async def send(event: Dict[str, Any]) -> None:
            await websocket.send_json({"v": WS_PROTOCOL_VERSION, **event})

        async def send_error(msg_id: Optional[str], code: str, message: str) -> None:
            await send({"type": "error", "id": msg_id, "code": code, "message": message})

        def progress_sender(msg_id: Optional[str]) -> ProgressCallback:
            async def send_progress(partial: Dict[str, Any]) -> None:
                try:
                    await send({"type": "progress", "id": msg_id, "data": partial})
                except (RuntimeError, WebSocketDisconnect):
                    pass  # the client left; the receive loop notices and cancels this job

            return send_progress

        try:
            while True:
                if receive is None:
                    receive = asyncio.create_task(websocket.receive_text())
                waits = {receive} | ({job} if job else set())
                done, _ = await asyncio.wait(waits, return_when=asyncio.FIRST_COMPLETED)

                if job is not None and job in done:
                    error_kind, result = job.result()
                    if error_kind is None:
                        await send({"type": "result", "id": job_id, "data": result})
                    else:
                        await send_error(job_id, error_kind, ANALYSIS_ERRORS[error_kind][1])
                    job, job_id = None, None

                if receive not in done:
                    continue
                text = receive.result()  # raises WebSocketDisconnect when the client leaves
                receive = None

                if is_rate_limited(client_ip, time.time()):
                    await send_error(None, "rate_limited", "Rate limit exceeded.")
                    continue
                if len(text.encode("utf-8")) > WS_MAX_MESSAGE_BYTES:
                    await send_error(None, "invalid_request", "Message too large.")
                    continue
                try:
                    message = json.loads(text)
                    if not isinstance(message, dict):
                        raise ValueError
                except ValueError:
                    await send_error(None, "invalid_request", "Message must be a JSON object.")
                    continue

                msg_id = message.get("id") if isinstance(message.get("id"), str) else None
                msg_type = message.get("type")
                if msg_type == "ping":
                    await send({"type": "pong"})
                elif msg_type == "cancel":
                    if job is not None:
                        job.cancel()
                        await send({"type": "cancelled", "id": job_id})
                        job, job_id = None, None
                elif msg_type == "analyze":
                    if job is not None:
                        await send_error(msg_id, "busy", "An analysis is already running on this connection.")
                        continue
                    try:
                        req = AnalysisRequest.model_validate(message)
                        fen = normalize_fen(req.fen)
                    except (ValidationError, ValueError):
                        await send_error(msg_id, "invalid_request", "Invalid analysis request or FEN.")
                        continue
                    job_id = msg_id
                    job = asyncio.create_task(run_analysis(fen, req, progress_sender(msg_id)))
                else:
                    await send_error(msg_id, "invalid_request", "Unknown message type.")
        except WebSocketDisconnect:
            pass
        except Exception:  # noqa: BLE001
            logger.exception("websocket analysis failed")
            try:
                await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
            except Exception:  # noqa: BLE001
                pass
        finally:
            # A disconnected client must not leave its analysis running.
            for task in (job, receive):
                if task is not None and not task.done():
                    task.cancel()

    app.include_router(api_router, prefix=settings.API_PREFIX)
    return app


app = create_app()
