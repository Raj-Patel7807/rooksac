# Product audit

Audit of the engine, ML pipeline, backend, frontend and deployment at the start of the platform upgrade (base: `main` at `c9b00f3`). Each finding says whether it was reproduced, what was changed and how the change was verified. Findings are split into confirmed bugs, risks, design limitations and feature gaps; items that were investigated and turned out to be correct are listed at the end so they are not re-investigated.

Severity: **Critical** breaks core use or security; **High** a documented capability that does not work or misreports itself; **Medium** wrong behaviour under realistic conditions; **Low** cosmetic or minor.

## Confirmed bugs

### A1. Model-loading errors are not observable — High

- **Where:** `engine/src/neural_evaluator.cpp` (`loadModel`), `engine/src/uci.cpp` (`handleSetOption`), `app/backend/engine_manager.py` (`UciEngineProcess.start`).
- **Problem:** the evaluator writes the reason a model failed to load (missing file, bad magic, checksum or size mismatch) only to stderr. The backend discards the engine's stderr, so an operator sees `fallback_active: true` or a 503 with no reason, and the API cannot report it.
- **Reproduce:** `printf 'uci\nsetoption name ModelPath value build/test_truncated.rks\nisready\nquit\n' | build/rooksac` prints the reason only on stderr.
- **Fix:** the evaluator keeps the last error; UCI prints `info string model error: <reason>` on stdout; the backend records it and `/health` returns it as `model_error`. The reason never includes the file path.
- **Status:** see the status table at the end.

### A2. A configured model path that does not exist is skipped silently — High

- **Where:** `app/backend/engine_manager.py` (`if self.model_path and os.path.exists(...)`).
- **Problem:** with `ENGINE_MODEL_PATH` pointing at a missing file, the backend never sends it to the engine. `Hybrid` then runs on Classical with no log line, and `Neural` fails every worker with no reason.
- **Fix:** the path is always sent; the engine's error is reported (A1), and the backend logs a startup warning when the file is missing.

### A3. Neural and Hybrid evaluation cannot be used from the product — High

- **Where:** `app/backend/routes.py`, `app/backend/schemas.py`, `app/frontend/src`.
- **Problem:** the evaluation mode is fixed per server. Clients cannot choose `Classical`, `Neural` or `Hybrid`, the analysis response does not say which mode produced it, and the frontend never shows the mode, whether a model is loaded, or whether Classical fallback is active.
- **Fix:** analysis requests accept `eval_mode`, `neural_weight` and `use_policy`. A request for a model-based mode is refused with a clear error when no model is loaded (no silent fallback). Responses report the mode used and how many neural value and policy evaluations the search ran, measured inside the engine. The Play and Analysis pages offer the modes the server can serve, and the header shows the model state.

### A4. Docker Compose cannot run Neural or Hybrid without editing the file — Medium

- **Where:** `deploy/docker/docker-compose.yml`.
- **Problem:** `ENGINE_MODEL_PATH` is hard-coded empty, the model volume is commented out, and there is no model-directory convention.
- **Fix:** Compose reads `ENGINE_EVAL_MODE`, `ENGINE_MODEL_PATH`, `ENGINE_USE_POLICY` and `ENGINE_NEURAL_WEIGHT` from the environment with Classical defaults. It mounts `./models` read-only at `/opt/rooksac/models`, and `models/` is git-ignored apart from its README.

### A5. In Docker every browser shares one rate-limit bucket — Medium

- **Where:** `deploy/docker/docker-compose.yml`, `app/backend/main.py` (`get_trusted_client_ip`).
- **Problem:** the backend only trusts `X-Forwarded-For` from `127.0.0.1` and `::1`, but in Compose requests arrive from the nginx container's bridge address. All users are therefore counted as one client against `MAX_REQUESTS_PER_MINUTE`, and live analysis (one message per position) exhausts it quickly.
- **Fix:** Compose gives the frontend a fixed address on a fixed subnet and trusts exactly that address.

### A6. PGN import reports a wrong move count — Low

- **Where:** `app/backend/routes.py` (`moves_count=len(parsed["raw_text"].split())`).
- **Problem:** the count is the number of whitespace-separated tokens in the whole PGN, headers and move numbers included. `[Event "x"]\n\n1. e4 e5 *` reports 6 instead of 2.
- **Fix:** count the half-moves of the main line.

### A7. Page title and icon are the build tool's defaults — Low

- **Where:** `app/frontend/index.html` (`<title>frontend</title>`), `app/frontend/public/favicon.svg` (the Vite logo).
- **Fix:** a RookSac title, description and rook icon.

## Risks

### R1. Timed engine games can spend too much clock early — Medium

- **Where:** `app/frontend/src/game/engine.ts` (`engineMoveRequest`), `app/backend/engine_manager.py` (`go movetime` *or* `go depth`).
- **Problem:** the engine searches to its level's fixed depth until its clock drops under 30 s. At the deepest level in a fast time control, early moves can take a large share of the clock. The backend could not send a depth and a time limit together.
- **Fix:** timed games always send a per-move time cap along with the depth (`go depth D movetime M`), and the engine stops at whichever comes first.

### R2. Resuming a finished training run with more epochs restarts the learning-rate cycle — Low

- **Where:** `research/nn/train.py` (resume restores the cosine schedule with the old `T_max`).
- **Problem:** `--resume` is meant for interrupted runs. Raising `epochs` and resuming a finished run reuses the saved `T_max`, so the cosine schedule climbs back towards the initial rate instead of continuing to decay.
- **Resolution:** kept as documented behaviour rather than changed. `--resume` exists to finish an interrupted run with the same configuration; training longer is done with a new run (as the three-epoch run was). [ML.md](ML.md) states this.

### R3. Engine settings are not range-checked at startup — Low

- **Where:** `app/backend/config.py`.
- **Problem:** an out-of-range `ENGINE_NEURAL_WEIGHT`, `ENGINE_HASH_MB` or worker count is passed on and clamped silently by the engine (or fails later).
- **Fix:** validated at startup with a clear error.

### R4. Backend port published on every host interface — Low

- **Where:** `deploy/docker/docker-compose.yml` (`"8000:8000"`).
- **Problem:** the frontend container proxies `/api`, so publishing the backend on `0.0.0.0` only adds a second, unproxied entry point reachable from the network.
- **Fix:** published on `127.0.0.1` only.

## Design limitations (documented, not changed)

- **Neural strength.** The first trained model (4 × 32, one epoch on about 0.65M positions) lost a 20-game Hybrid-vs-Classical match (+0 =15 −5, Elo −89, 95% CI [−164, −21]). The three-epoch model did no better (+0 =11 −9, 27.5%, Elo −168, 95% CI [−280, −82]). Classical stays the default; the UI labels Neural and Hybrid as experimental.
- **Neural speed** (resolved in the [second audit](#second-audit-2026-12-19), B2). Native inference runs about 1k nodes/s against about 850k for Classical (roughly 1000×), so Neural and Hybrid reach much lower depths in the same time (2–3 plies against about 10 at 2 s per move; see [ML.md](ML.md#measured-speed-and-strength-2026-12-19-pilot-network)).
- **Policy ordering is expensive.** With `UsePolicy` on, Classical search drops from about 850k to about 49k nodes/s and from depth 10.4 to 5.8 at 2 s per move, because every interior node at depth ≥ 3 runs a forward pass. Better ordering does not make up for that at these depths.
- **Duplicate forward passes with policy ordering.** With `UsePolicy`, each interior node at depth ≥ 3 runs a full forward pass for its policy logits, and leaf evaluation runs another for the value. Sharing them needs a value cache and is left for later.
- **No accounts or server-side storage.** Settings and saved games live in the browser's `localStorage`.
- **Engine strength levels** set only the search depth and are not rating estimates.

## Feature gaps at the start

- **Pages and navigation:** no home, learn or about pages, and tab navigation without URLs (a reload always opened Play, browser back did nothing).
- **Board:** no premoves, no arrows or square annotations, three board colours, one piece set, no light theme, no fullscreen board, no copy-FEN.
- **Analysis:** no whole-game evaluation graph.

## Investigated and found correct

- **Policy ordering** only reorders the generated legal move list (`move_order.cpp`); it never adds moves and is not the move-selection mechanism. Covered by `neural-eval-test`.
- **`UsePolicy false`** skips policy inference entirely (`search.cpp` checks `options.usePolicy` before any forward pass).
- **Model loading** happens once per engine process (`setoption`), not per move. Corrupt files are rejected by size, header-bound and SHA-256 checks (`neural-eval-test` uses truncated, bad-magic, corrupt-weight and trailing-byte files).
- **Python/C++ parity:** the exported model matches PyTorch within 8.6e-7 on the value and 3.1e-5 on the logits over 64 test positions (`research/runs/lichess-2014q1/parity.json`).
- **Cancelled or disconnected analysis jobs** kill their engine process so no output leaks into the next job (`UciEngineProcess.analyze_position`).
- **Identical `legal_top1_acc` in both rating bands** of the first run's evaluation is a coincidence of rounding (4862/19048 and 243/952 are both 0.25525); the other metrics differ.

## Status

| ID | Severity | Status | Verified by |
| --- | --- | --- | --- |
| A1 | High | Fixed | `neural-eval-test` (UCI model-error lines); backend `test_corrupt_model_reason_is_reported`; 9b2fc9c, 9735a71 |
| A2 | High | Fixed | `neural-eval-test` (missing path reported); 9b2fc9c |
| A3 | High | Fixed | backend per-request mode tests; frontend unit and e2e tests; 9735a71, 02bbce9, 0210e26 |
| A4 | Medium | Fixed | Compose run with a mounted model: `model_ready: true`, Neural requests use the network ([DEVELOPMENT.md](DEVELOPMENT.md#release-checklist)); 916b39b |
| A5 | Medium | Fixed | Compose run: requests through the frontend are logged with the client's address, not the proxy's; 916b39b |
| A6 | Low | Fixed | backend `moves_count == 3` test; 9735a71 |
| A7 | Low | Fixed | page title and favicon; 196ca76 |
| R1 | Medium | Fixed | backend time-cap test; frontend `engineMoveRequest` test; 9735a71, 02bbce9 |
| R2 | Low | Documented | resume is for interrupted runs (see above) |
| R3 | Low | Fixed | backend settings-validation test; 9735a71 |
| R4 | Low | Fixed | published on 127.0.0.1; 916b39b |

## Second audit (2026-12-19)

A full pass over the engine, the ML pipeline, the backend, the interface and the deployment files. Everything below is fixed unless it says otherwise.

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| B1 | High | The PeSTO piece-square tables were read upside down, so pieces were rewarded for the wrong end of the board | Tables read a8-first; a test checks advanced pawns and a castled king. +296 Elo ([ENGINE.md](ENGINE.md#strength-measurement)) |
| B2 | High | Neural modes searched about 1,000 times fewer positions than Classical, and the value head learned from final results only | A separate value network trained on Stockfish evaluations and updated incrementally ([ML.md](ML.md#the-value-network)) |
| B3 | Medium | King and pawn endings were misjudged once B1 was fixed | Exact win/draw table for king and pawn against king |
| B4 | Medium | Slider attacks stepped square by square and every move was tested by making it | Ray tables and pin-aware legality: the same tree 3.2 times faster |
| B5 | Medium | "Live" analysis showed nothing until the whole search had finished | Progress events after every depth |
| B6 | Medium | On phones each move scrolled the page from the board to the move list | Only the list scrolls; covered by an end-to-end test |
| B7 | Low | `go infinite` sent `bestmove` on its own when the search ended early | Held back until `stop` |
| B8 | Low | `train.py` logged a "calibration error" that was only the gap between RMSE and MAE, and a resumed run forgot its early-stopping count | Metric removed (the real one is in `evaluate.py`); count restored from `best.pt` |
| B9 | Low | `make match` failed with an import error | Runs the tool as a module |
| B10 | Low | Compose hard-coded workers, timeout, rate limit and origins; nginx rejected PGNs between 1 and 2 MB with its own error page | Read from the environment with the old values as defaults; body limit raised to 3 MB |
| B11 | Low | An unused `MAX_ANALYSIS_DEPTH` setting suggested a limit that nothing read | Removed; the request schema enforces 1–32 |
| B12 | Low | CI never built the frontend image; Vite 8.3 had a critical advisory for its development server | Image build added; Vite updated |
| B13 | High | The new network code did not compile with the Docker image's GCC 12 (a loop bound it could not prove safe, with warnings as errors) | Bound rewritten; both images built and the full stack checked with and without a model |
