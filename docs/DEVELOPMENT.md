# Development guide

## Prerequisites

| Tool | Version | Used for |
| --- | --- | --- |
| C++ compiler | GCC 13+, Clang 16+, or MSVC 2022 | engine |
| CMake + Ninja | CMake 3.23+ | engine build |
| Python + [uv](https://docs.astral.sh/uv/) | Python 3.12+ | backend, research, tools |
| Node.js + npm | 22+ | frontend |
| clang-format / clang-tidy | 15+ (optional) | formatting and static analysis |

## Engine

```bash
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build --parallel
ctest --test-dir build --output-on-failure
```

Presets (`debug`, `release`, `relwithdebinfo`, `clang-tidy`, `clang-asan-ubsan`) are in `CMakePresets.json` and build under `out/build/<preset>`:

```bash
cmake --preset debug && cmake --build --preset debug && ctest --preset debug
cmake --build --preset debug --target format-check   # or: --target format
```

Warnings are errors by default (`-DROOKSAC_WARNINGS_AS_ERRORS=OFF` to relax). Sanitizers: `clang-asan-ubsan` preset (Clang on Linux).

Executables: `rooksac` (UCI engine), `rooksac_bench` (fixed benchmark suite), `rooksac_match_harness` (engine-vs-agent matches).

```bash
(printf "uci\nposition startpos\ngo depth 8\n"; sleep 2; echo quit) | ./build/rooksac   # quit aborts an unfinished search
./build/rooksac_bench --depth 4
```

## Python (backend, research, tools)

```bash
uv sync --frozen --extra research      # omit --extra research if you do not need PyTorch
uv run python -m unittest discover -s app/backend/tests
uv run python -m unittest discover -s research/tests
uv run python -m research.pipeline run --smoke-test   # whole training pipeline on the bundled fixture
uv run python -m unittest discover -s tools/tests
uv run uvicorn app.backend.main:app --reload    # backend on :8000
```

The backend looks for the engine binary and an optional model through environment variables; see [deploy/ENV_SCHEMA.md](../deploy/ENV_SCHEMA.md).

## Frontend

```bash
cd app/frontend
npm ci
npm run dev          # Vite dev server; proxies /api to the backend
npm run lint
npx tsc -b
npm test
npm run build
npm run e2e          # Playwright against the real backend and engine (see docs/frontend/README.md)
```

`VITE_API_BASE_URL` / `VITE_WS_BASE_URL` set the backend URLs when the frontend is hosted separately; unset, the Vite proxy forwards to `127.0.0.1:8000` (see `app/frontend/.env.example`).

## CI

`.github/workflows/ci.yml` runs the same commands on Ubuntu: engine build + CTest + UCI smoke test, the three Python suites, frontend lint/typecheck/test/build, and a backend Docker build.

## Troubleshooting

- **Windows, tests exit with `0xc0000139` or segfault immediately:** another `libstdc++-6.dll` (e.g. from Git for Windows) is found before your compiler's. Put the compiler's `bin` directory (e.g. `C:\MinGW\mingw64\bin`) first in `PATH`.
- **`cmake`/`ninja` not found:** they may be installed only as Python packages; use the full path or add their `Scripts` directory to `PATH`.
- **Neural tests report a skipped real-model check:** expected without a local `research/checkpoints/model_test.rks`; model files are never committed.
- **`uv sync` is slow the first time:** the `research` extra downloads PyTorch.
