# Development

How to build, run, test, train, and package RookSac. Run every command from the repository root unless it says otherwise.

## Prerequisites

| Tool | Version | Used for |
| --- | --- | --- |
| C++ compiler | GCC 13+, Clang 16+ or MSVC 2022 | engine |
| CMake (+ Ninja, optional) | 3.23+ | engine build |
| Python + [uv](https://docs.astral.sh/uv/) | 3.12 | backend, ML pipeline, tools |
| Node.js + npm | 22+ | frontend |
| Docker (optional) | 24+ | container images |
| clang-format / clang-tidy (optional) | 15+ | formatting, static analysis |

On Windows with MinGW, put the compiler's `bin` directory first on `PATH`. Otherwise the executables fail to start with `0xC0000139`.

## Make shortcuts

The root `Makefile` wraps the commands on this page; run `make help` for the full list. Use a POSIX shell (Linux, macOS, WSL or Git Bash). On Windows, GNU Make 3.81+ and `mingw32-make` both work.

| Command | Does |
| --- | --- |
| `make setup` | `uv sync --extra research` and `npm ci` |
| `make build` / `make build-debug` | Release build in `build/` / Debug build in `build-debug/` |
| `make test` | C++, Python and frontend tests |
| `make check` | `make test` plus Playwright E2E |
| `make dev` | backend on :8000 and Vite on :3000 together |
| `make uci` / `make bench` | interactive engine / UCI bench |
| `make train-smoke` / `make train INPUT=<file.pgn.zst>` | training pipeline |
| `make match BASELINE=<engine>` | Classical match against another build |
| `make docker-up` / `docker-down` / `docker-logs` / `docker-ps` | the Compose stack (app on :8080) |

**Local tool paths:** put them in an untracked `config.mk`. For example, `TOOLS_PATH := /c/MinGW/mingw64/bin:/path/to/cmake/bin` is put first on `PATH` for every command.

**CMake generator:** the default is MinGW Makefiles on Windows and Unix Makefiles elsewhere. An existing `build/` keeps the generator it was configured with.

## Engine

```bash
cmake -B build -DCMAKE_BUILD_TYPE=Release        # add -G Ninja or -G "MinGW Makefiles" as needed
cmake --build build --parallel
ctest --test-dir build --output-on-failure
```

**Presets:** `CMakePresets.json` has `debug`, `release`, `relwithdebinfo`, `clang-tidy` and `clang-asan-ubsan`; each builds under `out/build/<preset>`.
- `cmake --preset debug && cmake --build --preset debug && ctest --preset debug`
- `cmake --build --preset debug --target format-check` checks formatting; `--target format` fixes it.

**Warnings:** they are errors by default; pass `-DROOKSAC_WARNINGS_AS_ERRORS=OFF` to relax.

**Sanitizers:** use `-DROOKSAC_ENABLE_SANITIZERS=ON` with GCC or Clang on Linux or WSL. The whole suite takes under a minute.

**AVX2:** on x86-64 the build targets processors with AVX2 (x86-64-v3). Pass `-DROOKSAC_ENABLE_AVX2=OFF` for older ones; a binary built for AVX2 stops with an illegal-instruction error there.

Executables in `build/`:

```bash
./build/rooksac                       # UCI engine
./build/rooksac_bench --depth 4       # fixed 8-position benchmark
./build/rooksac_nn_probe model.rks    # prints native model outputs (used by the parity check)
./build/rooksac_match_harness         # built-in agents against each other
```

**Using it from a chess GUI:** add `build/rooksac` as a UCI engine in Cute Chess, Arena or Banksia. By hand:

```text
uci
position startpos moves e2e4
go movetime 1000
```

## Backend

```bash
uv sync --frozen                                             # add --extra research for PyTorch
uv run uvicorn app.backend.main:app --reload --port 8000     # finds build/rooksac, or set ENGINE_BINARY_PATH
curl http://localhost:8000/api/v1/health
```

## Frontend

```bash
cd app/frontend
npm ci
npm run dev        # http://localhost:3000, proxies /api (including the WebSocket) to 127.0.0.1:8000
npm run build      # production bundle in dist/
```

Pages have their own addresses (`/play`, `/analysis`, `/learn`, …); the dev server, nginx and `vercel.json` all serve `index.html` for them. `npm test` runs the Vitest unit tests and `npm run e2e` the Playwright tests against a real backend and engine (MinGW `bin` first on `PATH` on Windows).

`ROOKSAC_API_PROXY` changes the dev proxy target. When the frontend is hosted apart from the backend, set the `VITE_*` variables below.

## Tests

| Suite | Command | Notes |
| --- | --- | --- |
| C++ (15 suites) | `ctest --test-dir build --output-on-failure` | see [ENGINE.md](ENGINE.md#testing) |
| Backend | `uv run python -m unittest discover -s app/backend/tests` | the runtime tests start real engine processes; set `ROOKSAC_ENGINE_BINARY` or build into `build/` |
| ML pipeline | `uv run python -m unittest discover -s research/tests` | needs `--extra research`; includes a full pipeline smoke run and the native parity test (needs `rooksac_nn_probe`) |
| Tools | `uv run python -m unittest discover -s tools/tests` | model download verification, Dockerfile checks |
| Frontend | `npm run lint && npx tsc -b && npm test && npm run build` | in `app/frontend` |
| End-to-end | `ENGINE_BINARY_PATH=$PWD/../../build/rooksac npm run e2e` | in `app/frontend`; starts the backend on :8765 and Vite on :3100; run `npx playwright install --only-shell chromium` once first |

The end-to-end suite (10 tests) covers:
- an engine game on the real board, resigned and saved
- a two-player checkmate using board and keyboard input
- promotion
- live analysis finding a mate in one
- every page reachable by its address, a solved Learn exercise, and the 404 page
- settings and the theme surviving a reload
- Neural and Hybrid disabled when the server has no model
- the offline banner (phone layout)
- the board fitting a phone screen, and staying in place while moves are played

CI (`.github/workflows/ci.yml`) runs on Ubuntu:
- the engine build, CTest and a UCI smoke test
- the three Python suites
- frontend lint, typecheck, tests and build
- a build of both Docker images

## Training

```bash
uv sync --extra research
cmake --build build --target rooksac_nn_probe            # used by the verify stage
uv run python -m research.pipeline run --smoke-test --output research/runs/smoke
uv run python -m research.pipeline run --config research/configs/lichess.toml \
    --input "research/data/lichess/*.pgn.zst" --output research/runs/my-run
```

Download monthly archives from [database.lichess.org](https://database.lichess.org/) into `research/data/lichess/`, which is git-ignored. The run writes `model/rooksac_policy_value.rks`. To re-check parity, run `python -m research.pipeline verify --config … --output <run> --force`. Stages, resume flags, hardware needs and results are in [ML.md](ML.md).

## Matches

```bash
uv run python -m tools.run_match --mode-a classical --mode-b classical \
  --binary-a build/rooksac --binary-b /path/to/baseline/rooksac \
  --openings tools/openings_balanced.epd --pairs 100 --tc 5+0.05 --concurrency 4 \
  --output-dir research/experiments/<name>
```

`--mode-a neural|neural_policy|hybrid --model <file.rks>` compares evaluation modes. Reports (PGN and JSON with Elo, CI and SPRT) go to `--output-dir`. The methodology is in [ENGINE.md](ENGINE.md#strength-measurement).

## Configuration

**Backend** (environment variables, read in `app/backend/config.py`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `ENGINE_BINARY_PATH` | first of `build/rooksac(.exe)`, `/opt/rooksac/bin/rooksac`, `rooksac` on `PATH` | engine executable |
| `ENGINE_EVAL_MODE` | `Classical` | `Classical`, `Neural` or `Hybrid`; anything else stops startup |
| `ENGINE_MODEL_PATH` | empty | `.rks` file for Neural/Hybrid |
| `ENGINE_USE_POLICY` / `ENGINE_NEURAL_WEIGHT` | `false` / `50` | policy move ordering / Hybrid weight (0–100) |
| `ENGINE_HASH_MB` | `64` | transposition table size |
| `MAX_CONCURRENT_WORKERS` | `4` | engine processes |
| `MAX_QUEUE_SIZE` | `100` | waiting jobs before 429 |
| `JOB_TIMEOUT_SECONDS` | `30.0` | per-job deadline |
| `MAX_REQUESTS_PER_MINUTE` | `120` | per-IP rate limit |
| `ALLOWED_ORIGINS` | localhost dev origins | comma-separated CORS/WebSocket origins |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` | comma-separated exact proxy IPs for `X-Forwarded-For` |
| `ENVIRONMENT` / `PORT` | `production` / `8000` | OpenAPI docs are off in production |

**Engine:** `ROOKSAC_MODEL_PATH` sets the default `ModelPath`.

**Frontend** (build time, embedded in the public bundle, so never put secrets in them; see `app/frontend/.env.example`):
- `VITE_API_BASE_URL`: defaults to `/api/v1`.
- `VITE_WS_BASE_URL`: derived from the API URL when unset.

The backend must list the frontend's origin in `ALLOWED_ORIGINS`.

## Docker

```bash
docker compose -f deploy/docker/docker-compose.yml up --build -d     # app on :8080, API on :8000
docker compose -f deploy/docker/docker-compose.yml ps
docker build -t rooksac-backend -f deploy/docker/Dockerfile.backend .
docker run --rm -p 8000:8000 -v "$PWD/models:/opt/rooksac/models:ro" \
  -e ENGINE_EVAL_MODE=Hybrid -e ENGINE_MODEL_PATH=/opt/rooksac/models/model.rks rooksac-backend
```

**Model in Compose:** Compose mounts `ROOKSAC_MODEL_DIR` (default `models/`) read-only at `/opt/rooksac/models`. Copy a `.rks` file there and start with the model path set; the default mode stays Classical unless `ENGINE_EVAL_MODE` is set:

```bash
cp research/runs/<run>/model/rooksac_policy_value.rks models/
ENGINE_MODEL_PATH=/opt/rooksac/models/rooksac_policy_value.rks \
  docker compose -f deploy/docker/docker-compose.yml up --build -d
make docker-health     # model_ready should be true; model_error explains a failure
```

Compose also reads `ENGINE_EVAL_MODE`, `ENGINE_USE_POLICY` and `ENGINE_NEURAL_WEIGHT`. The backend is published on `127.0.0.1:8000` only; the app on `:8080` proxies `/api`.

**Health:** `/api/v1/live` checks that the process is up, and `/api/v1/ready` that an engine worker is ready. `/api/v1/health` always returns 200 with the full status.

**Model download:** `tools/download_model.py` fetches a model pinned to a Hugging Face revision and checks its SHA-256. A token for a private repository goes in the server-side `HF_TOKEN`, never into an image or the frontend.

**Compose caveat:** the Compose file uses fixed container names (`rooksac-backend`, `rooksac-frontend`), so stop any other containers with those names first.

## Release checklist

1. `git status` is clean. Do a clean Release and Debug build, and run all tests in both.
2. Run the sanitizer build under Linux or WSL.
3. Run the Python suites and the frontend checks from a clean `npm ci`, then the end-to-end tests.
4. Run the pipeline smoke test. If a model ships, record its SHA-256, re-run `verify` and run a mode match.
5. Record `bench` nodes and a match against the previous release.
6. Scan for secrets, absolute paths and large files. Run `npm audit` and `pip-audit` on `uv export --no-dev`, then check `NOTICE`.
7. Build both images, run them, and check they are healthy as non-root users: once Classical-only, once with a model mounted (`/health` reports `model_ready: true`, and a Neural request reports `value_evals > 0`).
8. Update the README, CHANGELOG and docs, and re-take the screenshots in `docs/images/` if the interface changed. Create a local annotated tag only.

**Product upgrade (`feat/endgame`, 2026-12-11, Windows 11, GCC 14.2):**
- C++: Release 15/15.
- Python: backend 35/35, ML 39/39, tools 7/7.
- Frontend: typecheck clean, lint with warnings only, Vitest 55/55, build OK, Playwright 9/9.
- Docker, Classical only: both containers healthy as `rooksac` and `nginx`; `/health` reports `model_ready: false`; a Classical search works through the `/api` proxy; a Neural request gets 409; `/learn` serves the app.
- Docker with the 3-epoch model mounted read-only: `model_ready: true` (4 blocks × 32 channels); Neural, Hybrid and policy requests report `value_evals` and `policy_evals` above zero.
- Not re-run in this round: Debug build, sanitizers, `npm audit`, `pip-audit`.

**Last run (v1.0.0-rc.1, 2026-12-11, Windows 11, GCC 14.2, Python 3.12, Node 22; sanitizers on WSL with GCC 13.3):**
- C++: Release 15/15, Debug 15/15, ASan + UBSan 15/15 with no reports.
- Python: backend 28/28, ML 39/39, tools 7/7.
- Frontend: lint and typecheck clean, Vitest 37/37, build OK, Playwright 6/6.
- Model parity on 64 positions: passed.
- Both images healthy as non-root users.
- `npm audit` and `pip-audit` reported no known vulnerabilities.
- Not verified: CI on GitHub, `docker compose up` with the checked-in file, play through a real UCI GUI.

## Troubleshooting

- **Tests exit with `0xc0000139` or crash at once on Windows:** another `libstdc++-6.dll` (for example Git's) is found first. Put the compiler's `bin` directory first on `PATH`.
- **`/health` reports `Cannot access model file` in Docker when started from Git Bash:** Git Bash rewrites `/opt/...` into a Windows path. Run `export MSYS_NO_PATHCONV=1` first, or use PowerShell.
- **`cmake` or `ninja` not found:** they may be installed only as Python packages. Add their directory to `PATH` or `config.mk`.
- **The neural test reports a skipped real-model check:** this is expected without a local `research/checkpoints/model_test.rks`. Models are never committed.
- **`uv sync --extra research` is slow the first time:** it downloads PyTorch.
- **Analysis says "engine unavailable":** check `/api/v1/health`. The engine path may be wrong, or `Neural` mode may have no model.
- **WebSocket closes with code 1008:** add the page's origin to `ALLOWED_ORIGINS`.
