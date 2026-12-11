# Architecture

RookSac has four parts in one repository. Each can be built and tested on its own.

| Part | Path | Language | Role |
| --- | --- | --- | --- |
| Engine | `engine/` | C++20 | Rules, search, evaluation, native model inference; a UCI program |
| ML pipeline | `research/`, `tools/` | Python, PyTorch | Lichess data → trained policy/value network → `.rks` model file |
| Backend | `app/backend/` | Python, FastAPI | Validates requests and runs a pool of engine processes |
| Frontend | `app/frontend/` | TypeScript, React 19 | Play against the engine, analyse positions, keep games |

```mermaid
flowchart LR
  Browser[React frontend] -->|REST + WebSocket /api/v1| API[FastAPI backend]
  API -->|UCI over stdin/stdout| Pool[engine worker processes]
  GUI[Any UCI GUI] -->|UCI| Engine[rooksac]
  Pool --- Engine
  Engine --> Search[search + TT] --> Eval[classical or neural eval]
  Lichess[(Lichess .pgn.zst)] --> Pipeline[research pipeline] -->|.rks file| Eval
```

The one hard rule: **Python is never in the engine's search loop.** The model is trained offline, exported to a binary file and evaluated by C++ code. The engine builds and plays with no Python, network or model.

## Engine

The engine is a single executable that speaks UCI. Board, move generation, search, evaluation, time management and the UCI session are described in [ENGINE.md](ENGINE.md).

The neural evaluator (`neural_evaluator.cpp`):
- loads a `.rks` file ([MODEL_FORMAT.md](MODEL_FORMAT.md)) and checks its SHA-256 trailer
- encodes positions into the same 18×8×8 planes as the Python code
- runs the residual CNN forward pass in plain C++

Leaf evaluation uses only the value head. The policy head can reorder legal moves (`UsePolicy`), so it can never produce a move itself. Without a valid model the engine keeps playing on classical evaluation and says so on every search.

## ML pipeline

`python -m research.pipeline run` runs these stages in order. Each stage writes into a run directory and records a fingerprint of its inputs and configuration, so a rerun skips finished stages and `--resume` continues training.

```mermaid
flowchart LR
  A[.pgn / .pgn.zst] --> B[extract: stream, filter, split by game] --> C[train: PyTorch, CPU or CUDA]
  C --> D[evaluate on held-out test split] --> E[export .rks] --> F[verify: C++ probe vs PyTorch]
```

| Module | Job |
| --- | --- |
| `tools/pgn_extract.py` | Streams PGN archives, applies rating, time-control and length filters, and hashes each game into train/val/test |
| `research/nn/features.py` | 18-plane encoding and the 4,240-move action vocabulary |
| `research/nn/dataset.py`, `train.py` | Streaming shard dataset and the training loop (seeded, checkpointed, resumable) |
| `research/nn/evaluate.py` | Policy accuracy, value error and calibration on the test split |
| `tools/export_model.py` | Folds batch norm into the convolutions and writes `.rks` |
| `research/nn/native_parity.py` | Runs `rooksac_nn_probe` and compares its outputs with PyTorch |

Details, metrics from the first real run, and how to use a model: [ML.md](ML.md).

## Backend

A FastAPI app (`main.py`, `routes.py`, `schemas.py`, `config.py`) in front of `engine_manager.py`. It has no database or cache.

### Endpoints

All paths are under `/api/v1`.

| Method | Path | Purpose | Status codes |
| --- | --- | --- | --- |
| `GET` | `/live` | The API process answers; the engine is not touched | 200 |
| `GET` | `/ready` | An engine worker is running (same body as `/health`) | 200, 503 |
| `GET` | `/health` | Engine and model readiness, eval mode, fallback, worker and queue counts | always 200 |
| `POST` | `/analysis` | `{"fen", "depth" 1–32 (default 8), "movetime_ms" 10–60000}` | 200, 400 invalid FEN, 422, 429, 503, 504 |
| `POST` | `/pgn/import` | Parse one PGN game (2 MB limit) | 200, 400, 413 |
| `WS` | `/ws/analysis` | Live analysis (protocol below) | |

An analysis result contains:
- `fen`: the normalised FEN that was analysed
- `best_move`, `depth`, `nodes`, `nps`, `time_ms`
- `pv`: the principal variation in UCI notation
- exactly one of `score_cp` or `score_mate`, in moves; `score_mate` is negative when the side to move is being mated

Errors are `{"detail": "..."}` and never include internal exception text.

### Engine worker pool

`BoundedEnginePool` keeps `MAX_CONCURRENT_WORKERS` persistent engine processes, started lazily.
- **Isolation:** a job holds one worker exclusively and starts with `ucinewgame`, so sessions never share state.
- **Queue:** when every worker is busy, up to `MAX_QUEUE_SIZE` jobs wait. Beyond that, requests get 429 (WebSocket: `busy`).
- **Deadline:** after `JOB_TIMEOUT_SECONDS` the worker sends `stop` and returns the best move so far. If no `bestmove` arrives within one more second, the process is killed and the request gets 504.
- **Cancellation:** a WebSocket `cancel` or a disconnect kills the worker, so partial output cannot reach the next job.
- **Crashes:** a crashed worker is detected at end-of-stream and restarted on the next job.
- **Output:** engine stderr is discarded; UCI is read only from stdout.
- **Modes:** `Neural` without a loadable model reports not ready (`/ready` 503). `Hybrid` without a model runs on classical evaluation and reports `fallback_active: true`.

### Input validation and security

- **FEN:** every FEN is parsed by python-chess, must be a legal position and is at most 100 characters. Only the re-serialised FEN reaches the engine, so client text can never inject UCI commands.
- **Engine settings:** clients cannot choose the engine binary, model path or eval mode; the operator sets them through environment variables.
- **CORS:** only `ALLOWED_ORIGINS` are allowed, without credentials. WebSocket connections from other origins are closed with code 1008.
- **Headers:** responses carry `nosniff`, `X-Frame-Options: DENY`, HSTS and a referrer policy. OpenAPI docs are off when `ENVIRONMENT=production`.
- **Rate limit:** a per-IP sliding window of `MAX_REQUESTS_PER_MINUTE`, held in process memory. `X-Forwarded-For` is trusted only from the exact addresses in `TRUSTED_PROXIES`.
- **Logging:** one JSON log line per request (id, client IP, method, path, status, duration). Bodies are never logged.

### WebSocket protocol (version 1)

Each connection runs at most one job at a time. Messages are JSON objects of at most 4 KB, and they count against the HTTP rate limit.

| Client message | Server reply |
| --- | --- |
| `{"type": "analyze", "id": "a1", "fen": "...", "depth": 8, "movetime_ms": null}` | `{"v": 1, "type": "result", "id": "a1", "data": {...analysis fields...}}` |
| `{"type": "cancel"}` | `{"v": 1, "type": "cancelled", "id": "a1"}` |
| `{"type": "ping"}` | `{"v": 1, "type": "pong"}` |

Failures are `{"v": 1, "type": "error", "id", "code", "message"}`. The codes are `invalid_request`, `rate_limited`, `busy`, `timeout` and `engine_unavailable`. Closing the socket cancels the running job.

## Frontend

A Vite single-page app with no state library and no router; four screens are switched in `App.tsx`.

| Path | Contents |
| --- | --- |
| `src/game/` | Pure logic: `clock.ts`, `rules.ts` (results, material, typed moves, PGN), `engine.ts` (levels, score display), `timeControls.ts`, and the `usePlayGame` controller hook |
| `src/api/` | Typed REST client, API types, and the WebSocket analysis client `analysisSocket.ts` |
| `src/hooks/` | `usePersistentState` (validated `localStorage`), `useAnalysisSocket` |
| `src/components/` | `board/`, `play/`, `analysis/` (lazy-loaded), `games/`, `settings/`, `ui/`, `ErrorBoundary.tsx` |
| `src/config/env.ts` | API and WebSocket URL resolution |
| `e2e/` | Playwright tests against the real backend and engine |

**Game flow:**
- chess.js is the client's rule source: legal-move hints, validation, game end and PGN.
- `usePlayGame` owns the game, the clock and the engine requests. Each engine request carries the game number and the FEN it answers, and stale replies are dropped.
- The engine move comes from `POST /analysis` with a depth from the chosen level (1, 2, 4, 6, 8 or 12). Under 30 s on the clock, a move-time budget is used instead.
- Clocks are computed from timestamps, so a slow tick never loses time.

**Analysis:**
- `AnalysisSocket` matches results by request id.
- On disconnect it reconnects with backoff (0.5–8 s), then shows "offline" with a manual retry, and re-sends the unfinished request.

**Persistence:** settings, the last game setup and saved games are kept in `localStorage`. There are no accounts and no server-side storage.

## Deployment

`deploy/docker/` holds two multi-stage images and a Compose file.

| Image | Runtime | User | Healthcheck |
| --- | --- | --- | --- |
| `Dockerfile.backend` | Python 3.12 slim (Debian bookworm); the engine is built with GCC in a builder stage on the same base | `rooksac` (uid 10001) | `GET /api/v1/ready` |
| `Dockerfile.frontend` | nginx 1.27 alpine; serves the bundle and proxies `/api/` (WebSocket upgrade on `/api/v1/ws/`) | `nginx` | `GET /` on 127.0.0.1 |

No model ships in the image. Compose runs Classical by default; to use a model, mount one read-only and set `ENGINE_MODEL_PATH`. `app/frontend/vercel.json` configures the SPA if the frontend is hosted separately from the backend. Configuration variables are listed in [DEVELOPMENT.md](DEVELOPMENT.md#configuration).
