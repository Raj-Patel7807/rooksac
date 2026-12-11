# Release checklist

Steps used to verify a RookSac release candidate. Run every command from the repository root unless a step says otherwise. Record the results in the release notes under `docs/releases/`.

## 1. Clean tree

```bash
git status --short          # must be empty apart from intended changes
git log --oneline main..HEAD
```

## 2. Engine (C++)

Windows (MinGW): put `C:\MinGW\mingw64\bin` first on `PATH`, or the executables fail to start with `0xC0000139`.

```bash
cmake -B build-release -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Release
cmake --build build-release --parallel
ctest --test-dir build-release --output-on-failure

cmake -B build-debug -G "MinGW Makefiles" -DCMAKE_BUILD_TYPE=Debug
cmake --build build-debug --parallel
ctest --test-dir build-debug --output-on-failure   # perft takes about 5 min in Debug
```

Sanitizers (Linux or WSL, GCC/Clang):

```bash
cmake -B build-asan -G Ninja -DCMAKE_BUILD_TYPE=Debug -DROOKSAC_ENABLE_SANITIZERS=ON
cmake --build build-asan
ctest --test-dir build-asan --output-on-failure --timeout 1500
```

## 3. Python

```bash
uv sync --frozen --extra research
uv run python -m unittest discover -s app/backend/tests   # uses the newest local engine build, or ROOKSAC_ENGINE_BINARY
uv run python -m unittest discover -s research/tests
uv run python -m unittest discover -s tools/tests
```

Pipeline smoke run (needs the built probe):

```bash
ROOKSAC_NN_PROBE=build-release/rooksac_nn_probe.exe \
  uv run python -m research.pipeline run --smoke-test --output research/runs/smoke
```

## 4. Frontend

```bash
cd app/frontend
npm ci
npm run lint
npx tsc -b
npm test
npm run build
ENGINE_BINARY_PATH=../../build-release/rooksac.exe npm run e2e   # real backend + engine
```

## 5. Model (only if the release ships one)

- `sha256sum <model>.rks` and record the hash.
- `uv run python -m research.pipeline verify --config <config> --output <run dir> --force` must report parity passed.
- Run a classical vs neural/hybrid match (`tools/run_match.py`) and record it. If neural is not stronger, call the release classical-only.

## 6. Strength

- `rooksac bench` node count and NPS against the previous release.
- A paired-colour match against the previous release with balanced openings. Report W/D/L, score, Elo with its 95% interval and the SPRT state. Small samples are inconclusive; say so.

## 7. Security and licences

```bash
git ls-files | xargs grep -nIE "(api[_-]?key|secret|password|token)\s*[:=]" || true
git ls-files | xargs grep -nIE "[A-Z]:\\\\Users|/home/[a-z]+/" || true
git ls-files -z | xargs -0 du -k | sort -rn | head
(cd app/frontend && npm audit --omit=dev)
uv export --no-dev --no-hashes > req.txt && uvx pip-audit -r req.txt
```

Check `NOTICE` against the dependency licences.

## 8. Containers

```bash
docker build -t rooksac-backend -f deploy/docker/Dockerfile.backend .
docker run --rm -p 8000:8000 rooksac-backend   # /ready must return 200; the process runs as a non-root user
docker compose -f deploy/docker/docker-compose.yml up --build   # both services healthy
```

## 9. Documentation and tag

- README, PROJECT_STATUS, ROADMAP and CHANGELOG match what was run.
- Create a local annotated tag only: `git tag -a v<version> -m "RookSac v<version>"`. Publishing a tag or release is a separate, deliberate step.
