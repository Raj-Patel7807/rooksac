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
- scores leaf positions with the small **value network**, updating only the pieces that changed since the last position
- runs the residual **policy CNN** on 18×8×8 planes, the same encoding as the Python code, when `UsePolicy` is on

The policy can only reorder legal moves, so it can never produce a move itself. Model files from format version 2 have no value network; their CNN value head is used instead. Without a valid model the engine keeps playing on classical evaluation and says so on every search.

## ML pipeline

`python -m research.pipeline run` runs these stages in order. Each stage writes into a run directory and records a fingerprint of its inputs and configuration, so a rerun skips finished stages and `--resume` continues training.

```mermaid
flowchart LR
  A[.pgn / .pgn.zst] --> B[extract: stream, filter, split by game] --> C[train: PyTorch, CPU or CUDA]
  C --> D[evaluate on held-out test split] --> E[export .rks] --> F[verify: C++ probe vs PyTorch]
  A --> V[value_data: positions with Stockfish scores] --> W[value_train] --> E
```

| Module | Job |
| --- | --- |
| `tools/pgn_extract.py` | Streams PGN archives, applies rating, time-control and length filters, and hashes each game into train/val/test |
| `research/nn/features.py` | 18-plane encoding and the 4,240-move action vocabulary |
| `research/nn/dataset.py`, `train.py` | Streaming shard dataset and the training loop (seeded, checkpointed, resumable) |
| `research/nn/evaluate.py` | Policy accuracy, value error and calibration on the test split |
| `research/nn/value_data.py`, `value_net.py` | Evaluated positions from `[%eval]` comments, and the value network with its training loop |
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
| `POST` | `/analysis` | `{"fen", "depth" 1–32 (default 8), "movetime_ms" 10–60000, "eval_mode", "neural_weight" 0–100, "use_policy"}`; the last three are optional and default to the server's configuration | 200, 400 invalid FEN, 409 no model for the requested mode, 422, 429, 503, 504 |
| `POST` | `/pgn/import` | Parse one PGN game (2 MB limit) | 200, 400, 413 |
| `WS` | `/ws/analysis` | Live analysis (protocol below) | |

An analysis result contains:
- `fen`: the normalised FEN that was analysed
- `best_move`, `depth`, `nodes`, `nps`, `time_ms`
- `pv`: the principal variation in UCI notation
- exactly one of `score_cp` or `score_mate`, in moves; `score_mate` is negative when the side to move is being mated
- `eval_mode` (the mode actually used, from the engine's `evalstats` line), `use_policy`, `neural_weight` (Hybrid only), `value_evals` and `policy_evals` (network forward passes in this search)

Errors are `{"detail": "..."}` and never include internal exception text.

### Engine worker pool

`BoundedEnginePool` keeps `MAX_CONCURRENT_WORKERS` persistent engine processes, started lazily.
- **Isolation:** a job holds one worker exclusively and starts with `ucinewgame`, so sessions never share state.
- **Queue:** when every worker is busy, up to `MAX_QUEUE_SIZE` jobs wait. Beyond that, requests get 429 (WebSocket: `busy`).
- **Deadline:** after `JOB_TIMEOUT_SECONDS` the worker sends `stop` and returns the best move so far. If no `bestmove` arrives within one more second, the process is killed and the request gets 504.
- **Cancellation:** a WebSocket `cancel` or a disconnect kills the worker, so partial output cannot reach the next job.
- **Crashes:** a crashed worker is detected at end-of-stream and restarted on the next job.
- **Output:** engine stderr is discarded; UCI is read only from stdout.
- **Modes:** the operator's `ENGINE_EVAL_MODE` is the default; each request may choose its own mode, and a worker only resends the UCI options that changed. A configured `Neural` default without a loadable model reports not ready (`/ready` 503); a `Hybrid` default without a model runs Classical and reports `fallback_active: true`. A request that explicitly needs a model when none is loaded gets 409.
- **Model status:** at startup each worker sends `ModelPath` when one is configured and records the engine's `loaded model` details or `model error` reason; `/health` reports them as `model_ready`, `model_details` and `model_error`.

### Input validation and security

- **FEN:** every FEN is parsed by python-chess, must be a legal position and is at most 100 characters. Only the re-serialised FEN reaches the engine, so client text can never inject UCI commands.
- **Engine settings:** clients cannot choose the engine binary, model path or hash size; the operator sets them through environment variables, validated at startup. Clients may choose only the eval mode, neural weight and policy ordering, from fixed ranges.
- **CORS:** only `ALLOWED_ORIGINS` are allowed, without credentials. WebSocket connections from other origins are closed with code 1008.
- **Headers:** responses carry `nosniff`, `X-Frame-Options: DENY`, HSTS and a referrer policy. OpenAPI docs are off when `ENVIRONMENT=production`.
- **Rate limit:** a per-IP sliding window of `MAX_REQUESTS_PER_MINUTE`, held in process memory. `X-Forwarded-For` is trusted only from the exact addresses in `TRUSTED_PROXIES`.
- **Logging:** one JSON log line per request (id, client IP, method, path, status, duration). Bodies are never logged.

### WebSocket protocol (version 1)

Each connection runs at most one job at a time. Messages are JSON objects of at most 4 KB, and they count against the HTTP rate limit.

| Client message | Server reply |
| --- | --- |
| `{"type": "analyze", "id": "a1", "fen": "...", "depth": 8, "movetime_ms": null, "eval_mode": "Classical"}` (same optional fields as REST) | `{"v": 1, "type": "progress", "id": "a1", "data": {...}}` after each finished depth, then `{"v": 1, "type": "result", "id": "a1", "data": {...analysis fields...}}` |
| `{"type": "cancel"}` | `{"v": 1, "type": "cancelled", "id": "a1"}` |
| `{"type": "ping"}` | `{"v": 1, "type": "pong"}` |

Failures are `{"v": 1, "type": "error", "id", "code", "message"}`. The codes are `invalid_request`, `rate_limited`, `busy`, `timeout`, `model_unavailable` and `engine_unavailable`. Closing the socket cancels the running job.

## Frontend

A Vite single-page app with no state library. `src/router.tsx` is a small History API router for seven fixed pages (`/`, `/play`, `/analysis`, `/learn`, `/games`, `/settings`, `/about`) plus a 404 page; nginx and Vercel serve `index.html` for every path. Play stays mounted while hidden so a running game survives navigation.

| Path | Contents |
| --- | --- |
| `src/game/` | Pure logic: `clock.ts`, `rules.ts` (results, material, typed moves, PGN, start positions), `engine.ts` (levels, engine options, move-time caps, draw offers, score display), `premove.ts`, `annotations.ts`, `timeControls.ts`, and the `usePlayGame` controller hook |
| `src/api/` | Typed REST client, API types, and the WebSocket analysis client `analysisSocket.ts` |
| `src/hooks/` | `usePersistentState` (validated `localStorage`), `useAnalysisSocket`, `useEngineStatus` (polls `/health` every 30 s while visible, shared through context), `useGameEvaluation` (whole-game evaluation for the graph) |
| `src/components/` | `board/` (board, piece sets, square styles), `play/`, `analysis/` (lazy-loaded), `engine/` (mode picker), `pages/` (home, learn, about), `games/`, `settings/`, `brand/`, `ui/`, `ErrorBoundary.tsx` |
| `src/settings.ts`, `src/content/lessons.ts` | User settings with validation and migration; tactics exercises |
| `src/index.css` | Design tokens (`@theme inline`): dark values by default, light values under `[data-theme=light]` |
| `src/config/env.ts` | API and WebSocket URL resolution |
| `e2e/` | Playwright tests against the real backend and engine |

**Game flow:**
- chess.js is the client's rule source: legal-move hints, validation, game end and PGN.
- `usePlayGame` owns the game, the clock and the engine requests. Each engine request carries the game number and the FEN it answers, and stale replies are dropped.
- The engine move comes from `POST /analysis` with a depth from the chosen level (1, 2, 4, 6, 8 or 12) and the chosen evaluation options. In timed games every move is also capped at about 1/30 of the remaining clock plus 80% of the increment.
- Premoves are queued if they are geometrically possible for the piece and played only if chess.js finds them legal when the engine has replied; otherwise they are dropped with a notice.
- Right-click arrows and square marks are kept per position and never affect the game.
- Clocks are computed from timestamps, so a slow tick never loses time.

**Analysis:**
- `AnalysisSocket` matches results by request id.
- On disconnect it reconnects with backoff (0.5–8 s), then shows "offline" with a manual retry, and re-sends the unfinished request.
- The evaluation graph sends one REST request per position, in order, with a fixed depth, and caches results by position and options. Live analysis pauses while it runs.

**Persistence:** settings, the last game setup and saved games are kept in `localStorage`. There are no accounts and no server-side storage.

## Deployment

`deploy/docker/` holds two multi-stage images and a Compose file.

| Image | Runtime | User | Healthcheck |
| --- | --- | --- | --- |
| `Dockerfile.backend` | Python 3.12 slim (Debian bookworm); the engine is built with GCC in a builder stage on the same base | `rooksac` (uid 10001) | `GET /api/v1/ready` |
| `Dockerfile.frontend` | nginx 1.27 alpine; serves the bundle and proxies `/api/` (WebSocket upgrade on `/api/v1/ws/`) | `nginx` | `GET /` on 127.0.0.1 |

No model ships in the image. Compose runs Classical by default; to use a model, mount one read-only and set `ENGINE_MODEL_PATH`. `app/frontend/vercel.json` configures the SPA if the frontend is hosted separately from the backend. Configuration variables are listed in [DEVELOPMENT.md](DEVELOPMENT.md#configuration).
