# Backend and engine orchestration

`app/backend/` is a FastAPI service. It validates requests and runs analysis on a fixed pool of native UCI engine processes. Search never runs inside the API process.

## Endpoints

All paths are under `/api/v1`.

| Method | Path | Purpose | Status codes |
|---|---|---|---|
| `GET` | `/live` | Liveness. The API process answers; the engine is not touched. | 200 |
| `GET` | `/ready` | Readiness. An engine worker is running. The body is the same as `/health`. | 200, 503 |
| `GET` | `/health` | Status report: engine and model readiness, eval mode, fallback, worker and queue counts. `status` is `healthy` or `degraded`. | always 200 |
| `POST` | `/analysis` | Analyse a FEN: `{"fen", "depth" 1-32 (default 8), "movetime_ms" 10-60000 (optional)}`. | 200, 400 invalid FEN, 422 schema, 429, 503, 504 |
| `POST` | `/pgn/import` | Parse one PGN game (2 MB limit). | 200, 400, 413 |
| `WS` | `/ws/analysis` | Live analysis; protocol below. | |

The `/analysis` response contains `best_move`, `depth`, `nodes`, `nps`, `time_ms`, `pv` (the principal variation in UCI notation), and exactly one of `score_cp` or `score_mate`. `score_mate` is in moves and is negative when the side to move is being mated. The response's `fen` is the normalized FEN that was analysed.

Error bodies have the form `{"detail": "..."}`. They never include internal exception text.

## Input validation

- Each FEN is parsed by python-chess and must describe a legal position (`Board.is_valid()`). Only the re-serialized FEN reaches the engine, so newlines or extra UCI commands in client input can never reach its stdin. FENs are limited to 100 characters.
- Depth and move time are bounded by the request schema.
- Clients cannot choose the engine binary, the model path, or the eval mode. The operator sets them through environment variables, and the pool rejects an unknown eval mode at startup.
- A client-supplied `X-Request-ID` is echoed and logged only if it matches `[A-Za-z0-9._-]{1,64}`. Otherwise a UUID replaces it.

## Engine worker pool

- `MAX_CONCURRENT_WORKERS` persistent engine processes are started lazily. A job holds one worker exclusively and starts with `ucinewgame`, so no state is shared between sessions.
- When every worker is busy, at most `MAX_QUEUE_SIZE` jobs wait. Beyond that, requests get 429 (WebSocket: `busy`).
- **Deadline:** after `JOB_TIMEOUT_SECONDS` the worker sends `stop` and returns the best move so far. If no `bestmove` arrives within one more second, the process is killed and the request gets 504.
- **Cancellation:** a cancelled job (WebSocket `cancel` or a disconnect) kills its worker process. Its partial output therefore cannot reach the next job, and a fresh process is started on next use.
- **Crashes:** a dead worker, or one that exits at startup, is detected through end-of-stream. Detection happens immediately rather than after a timeout, and the worker is restarted on the next job.
- Engine stderr is discarded, so diagnostics can never block the engine on a full pipe. The UCI protocol is read only from stdout.
- `Neural` mode without a loadable model reports the engine as not ready (`/ready` returns 503). `Hybrid` without a model runs on classical evaluation and reports `fallback_active: true`.

## WebSocket protocol (version 1)

Each connection runs at most one job at a time. Messages are JSON objects of at most 4 KB, and they count against the same per-IP rate limit as HTTP requests.

| Client message | Server reply |
|---|---|
| `{"type": "analyze", "id": "a1", "fen": "...", "depth": 8, "movetime_ms": null}` | `{"v": 1, "type": "result", "id": "a1", "data": {...analysis fields...}}` |
| `{"type": "cancel"}` | `{"v": 1, "type": "cancelled", "id": "a1"}` |
| `{"type": "ping"}` | `{"v": 1, "type": "pong"}` |

Failures are reported as `{"v": 1, "type": "error", "id": ..., "code": ..., "message": ...}`. The codes are:
- `invalid_request`
- `rate_limited`
- `busy` (a job is already running on this connection, or the queue is full)
- `timeout`
- `engine_unavailable`

Connections from an `Origin` not in `ALLOWED_ORIGINS` are closed with code 1008. Non-browser clients that send no `Origin` are allowed. Closing the socket cancels the running job.

## Security and logging

- CORS allows only `ALLOWED_ORIGINS`, without credentials. Responses carry `nosniff`, `X-Frame-Options: DENY`, HSTS and referrer-policy headers. OpenAPI docs are disabled when `ENVIRONMENT=production`.
- Requests are logged as one JSON line each: request id, client IP, method, path, status and duration. Request bodies (FENs, PGNs) are not logged.
- The rate limit is a per-IP sliding window of `MAX_REQUESTS_PER_MINUTE`, kept in process memory. `X-Forwarded-For` is trusted only from peers listed exactly in `TRUSTED_PROXIES`; CIDR ranges are not supported.

## Configuration

See [deploy/ENV_SCHEMA.md](../../deploy/ENV_SCHEMA.md). The service has no database or cache.

## Running and testing

```bash
uv run python -m uvicorn app.backend.main:app --host 127.0.0.1 --port 8000
uv run python -m unittest discover -s app/backend/tests
```

The runtime tests (`app/backend/tests/test_backend_runtime.py`) start real engine processes. `ROOKSAC_ENGINE_BINARY` chooses the engine; otherwise the tests use `build-audit/` or `build/`, and they skip when no engine is built. On Windows with MinGW, put the MinGW `bin` directory on `PATH` first, otherwise the engine cannot start.
