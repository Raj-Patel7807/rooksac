# Decisions

The significant technical decisions, newest last. Add an entry when a change alters the architecture or a rule that other code depends on.

## 1. A standalone C++ engine with no Python at runtime

- **Decision:** The engine is a single C++20 program that speaks UCI and has no dependencies beyond the standard library. Python is used only offline (training, data tools) and in the web backend, which talks to the engine over UCI.
- **Reason:** It keeps search fast and portable, and it works with any chess GUI.
- **Consequences:** Any model must be exported to a format the engine reads itself (decision 6). The backend runs engine processes instead of calling engine code.

## 2. Bitboards with ray-stepping sliders, and legal filtering by make/unmake

- **Decision:** The engine uses:
  - piece bitboards plus a mailbox, with `a1 = 0`
  - precomputed leaper tables
  - ray stepping for sliders
  - pseudo-legal generation filtered by make, check and unmake
- **Reason:** It is simple to verify; perft against published counts proves it correct.
- **Alternatives:** Magic bitboards and direct legal generation are faster but harder to get right. They were not needed at this project's speed.
- **Consequences:** Move generation is slower than in top engines. Correctness is guarded by the perft suite and an invariant walk that checks the hash and FEN after every move.

## 3. Classical search and evaluation, every feature switchable

- **Decision:**
  - Negamax alpha-beta with iterative deepening, aspiration windows, PVS, TT, null move, LMR, killers, history, SEE and check extension.
  - Tapered PeSTO-based evaluation, plus endgame terms that are computed, not looked up.
  - Every search feature is a `SearchOptions` flag.
- **Reason:** These are the standard, well-understood techniques. Switchable flags make differential tests possible (`vanilla()` vs full search).
- **Alternatives:** Syzygy tablebases and an opening book were left out to keep the engine dependency-free and free of position-specific answers.
- **Consequences:** Each search or evaluation change needs its own test plus a match against the previous build. A change that loses, such as the tempo bonus, is not kept.

## 4. Measure strength with paired matches and report uncertainty

- **Decision:** `tools/run_match.py` plays the candidate against the previous build:
  - balanced paired openings
  - fresh engine processes per pair
  - Elo reported with a 95% interval
  - Wald SPRT (0 vs +5 Elo)
- **Reason:** Small samples are noisy, and an inconclusive result must be reported as such.
- **Consequences:** No Elo rating is claimed. The UI levels are labelled as depths.

## 5. One-command, streaming, resumable training pipeline

- **Decision:** `python -m research.pipeline run` covers extract → train → evaluate → export → verify, with:
  - a TOML config (standard-library `tomllib`)
  - fingerprinted stages that skip finished work
  - streaming `.pgn.zst` input
  - a train/val/test split by a seeded hash of each game's moves
- **Reason:** It fits a laptop, needs no in-memory game list, can never leak positions of one game across splits, and never silently reuses results from a different configuration.
- **Alternatives:** YAML configs (one more dependency); shuffling a list of games (needs everything in memory).
- **Consequences:** The split sizes only approximately match the ratios. Each stage is still runnable on its own.

## 6. Native inference with a custom `.rks` format

- **Decision:** Batch norm is folded into the convolutions at export time, and the weights are written to a versioned binary file with a SHA-256 trailer ([MODEL_FORMAT.md](MODEL_FORMAT.md)). The engine runs the forward pass in plain C++. `rooksac_nn_probe` lets the pipeline compare native outputs with PyTorch.
- **Reason:** No ONNX Runtime or LibTorch dependency, identical behaviour on every platform, and exact parity checks.
- **Alternatives:** ONNX Runtime (a 15–30 MB dependency, hard to build with MinGW).
- **Consequences:**
  - Each layer type is implemented by hand.
  - Inference is slow: about 1000× fewer nodes per second than classical. Decision 15 addresses this.
  - The value head is used for leaf evaluation; the policy head only reorders legal moves, so it can never produce an illegal move.
  - Without a valid model the engine falls back to classical and says so on every search.

## 7. Ship classical-only until a model earns its place

- **Decision:** Classical is the default in the engine, backend and Docker. No model is committed or baked into images. A model is mounted and enabled explicitly.
- **Reason:** The first real model lost clearly to classical (Hybrid scored 37.5% over 20 games).
- **Consequences:** v1.0.0-rc.1 is a classical-only release. The neural modes stay available and parity-tested.

## 8. Backend: a bounded pool of persistent engine processes

- **Decision:**
  - FastAPI with one uvicorn worker.
  - A fixed number of engine processes, each used by one job at a time.
  - Every job has a deadline; cancellation kills the process.
  - FEN is validated with python-chess before it reaches the engine.
- **Reason:** It gives predictable CPU use, keeps sessions from sharing state, and makes UCI injection impossible.
- **Alternatives:** An engine per request (slow start-up); a task queue (needs Redis).
- **Consequences:**
  - No database or cache.
  - The rate limit is in memory, per process.
  - The backend depends on python-chess, which is GPL (see [PROVENANCE.md](PROVENANCE.md)).

## 9. Frontend: chess.js rules, a game controller hook, WebSocket analysis

- **Decision:**
  - chess.js is the client's rule source.
  - `usePlayGame` owns the game, clock and engine requests, and drops replies for any other game or position.
  - Clocks are computed from timestamps.
  - Live analysis uses a versioned WebSocket protocol with request ids and reconnect.
  - Data is stored only in `localStorage`.
- **Reason:** The old 770-line play component allowed moves after a game ended and mixed stale engine replies into new games.
- **Alternatives:** A state library (unnecessary at this size); server-side game storage (out of scope).
- **Consequences:** Features the backend cannot support (online play, ratings) are not shown; draw offers to the engine were added later (decision 13). Component tests stub the board, and Playwright covers the real board.

## 10. Docker images without models, as non-root users

- **Decision:**
  - Multi-stage builds with no compilers in the runtime images.
  - Pinned base images.
  - Backend user `rooksac`, frontend user `nginx`.
  - Healthchecks on `/ready` and on `127.0.0.1` respectively.
- **Reason:** Small, safe images that work without a model.
- **Consequences:** Running a model requires mounting it. The frontend healthcheck must use IPv4, because `localhost` resolves to `::1` in the nginx image.

## 11. Evaluation mode chosen per request, reported from the engine

- **Decision:**
  - The operator's `ENGINE_EVAL_MODE` is only the default. REST and WebSocket requests may set `eval_mode`, `neural_weight` and `use_policy`.
  - The engine prints `info string evalstats` with the mode it really used and its network call counts before every `bestmove`; the backend returns these and the UI shows them.
  - A request that needs a model when none is loaded is refused with 409 instead of silently running Classical.
- **Reason:** Neural and Hybrid existed in the engine but could not be used from the product, and a silent fallback would have made any comparison misleading.
- **Alternatives:** One mode per deployment (the previous design); separate worker pools per mode (more processes for little gain).
- **Consequences:** A worker resends only the UCI options that changed between jobs. The model path stays operator-only.

## 12. A small History API router instead of a routing library

- **Decision:** `src/router.tsx` maps seven fixed paths with `useSyncExternalStore` and `pushState`; Play stays mounted while hidden.
- **Reason:** The site has a handful of static pages and no nested routes or loaders, so a library would add more than it saves.
- **Consequences:** Unknown paths show a 404 page; servers must serve `index.html` for every path (nginx and Vercel already do).

## 13. Premoves, annotations and draw offers on the client

- **Decision:**
  - Premoves are queued if the move is geometrically possible for the piece and are checked with chess.js when the engine has replied; an illegal one is dropped with a notice and never played.
  - Arrows and square marks are drawn with right-click drag (Shift, Ctrl and Alt pick colours) or a tap mode for touch screens, kept per position, and never sent to the server.
  - The engine accepts a draw offer only when its own last search scored the position at -150 cp or worse for itself.
- **Reason:** These are common expectations of a chess site and need no backend support.
- **Consequences:** The draw rule is a simple threshold, not a negotiated evaluation.

## 14. Piece sets limited to licensed or original artwork

- **Decision:** Three piece sets: the Staunton set bundled with react-chessboard (MIT), an original geometric set drawn for this project, and Unicode chess glyphs rendered with the user's system fonts.
- **Reason:** Many popular online piece sets have unclear or restrictive licences.
- **Consequences:** The glyph set's look depends on the operating system's fonts.

## 15. A separate, incrementally updated value network

- **Decision:** The engine's neural score comes from a small two-perspective network (768 piece-square inputs, 256 units per side, 8 output rows chosen by piece count), trained on Stockfish evaluations that Lichess publishes inside its game archives. The convolutional network is kept for move prediction only. Both live in one `.rks` file (format version 3); version 2 files still load.
- **Reason:** Running a convolutional network at every leaf searched about 1,000 times fewer positions than the hand-written evaluation, and its value head, trained on final results only, barely beat a constant. Cheaper inference and better labels fix both causes.
- **Alternatives:** Tuning the CNN's inference (still far too slow); ONNX Runtime or a GPU (adds a dependency and does not suit one position at a time); integer quantisation as in NNUE (faster still, but harder to follow and to verify against PyTorch).
- **Consequences:**
  - First-layer sums are kept for the last position evaluated and only the pieces that differ are updated. No hooks in make/unmake are needed.
  - Weights are rounded to a 2^-16 grid on load, which makes float additions exact, so a score never depends on what was searched before.
  - Training labels come from Stockfish's judgement. This is disclosed wherever results are shown.

## 16. Streaming analysis results

- **Decision:** The analysis WebSocket sends a `progress` event after every finished depth, then the final `result`.
- **Reason:** The engine already printed each depth, but the server kept it until the end, so a deep analysis showed nothing for many seconds.
- **Consequences:** Protocol version 1 is unchanged for clients that ignore unknown events. REST still returns one final result.

## 17. One typeface, one accent, and a marker

- **Decision:** The interface uses Archivo in two widths, a blue-ink palette in both themes, and a yellow marker for the current move. Dialogs, option groups and buttons come from four small components in `components/ui/`.
- **Reason:** The site should look like one product made for chess. The current move marked on a ruled scoresheet is the idea everything else follows.
- **Alternatives:** A component library (more code and a generic look).
- **Consequences:** One new dependency, the self-hosted font package (OFL-1.1).
