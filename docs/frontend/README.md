# Frontend

React 19 + TypeScript (strict) single-page app built with Vite, in `app/frontend/`. See [ADR 010](../decisions/ADR_010_FRONTEND_GAME_STATE.md) for the design decisions.

## Features

- **Play.** Play against the RookSac engine or a two-player game on one device.
  - **Setup:** in engine games, choose White, Black or random, and an engine level from 1 to 6. The levels are search depths 1, 2, 4, 6, 8 and 12. They are not ratings.
  - **Time control:** untimed, or bullet to classical with increment. A flag fall ends the game; a timeout against a side that cannot mate is a draw.
  - **Moves:** click-to-move or drag-and-drop with legal-move hints, a promotion chooser, and last-move and check highlights.
  - **Keyboard:** a typed-move input accepts SAN (`Nf3`) or UCI (`g1f3`) notation.
  - **Game controls:** resign; take back (untimed games only); draw by agreement (two-player games only, since the engine cannot accept draws); flip the board.
  - **Review:** a SAN move list with navigation (buttons, or arrow/Home/End keys) and captured material.
  - **Game end:** the result dialog covers checkmate, stalemate, insufficient material, threefold repetition, the fifty-move rule, resignation and time. After the game, save it to the library or copy its PGN.
- **Analysis.** Live engine analysis over the WebSocket:
  - Shows an evaluation bar, the score (pawns or mate, from White's view), depth, nodes, speed and time.
  - Shows the best line in SAN, with a best-move arrow on the board.
  - Each new position replaces the running job.
  - Load a FEN or PGN, step through moves, play variations, or flip the board.
  - It is labelled as study, separate from games.
- **Games.**
  - Import a PGN: it is checked locally with chess.js and by the backend `/pgn/import`, and limited to 2 MB.
  - The library is stored in this browser. Each game can be opened in analysis, copied, downloaded as `.pgn` or deleted.
- **Settings.** Board colours, coordinates, legal-move hints and sounds, stored in `localStorage`.
- **Status.** The header shows whether the server and engine are ready. An offline or degraded server shows a banner explaining what still works. Engine errors in a game show a Retry button. An error boundary catches crashes.

## Structure

| Path | Contents |
|---|---|
| `src/game/` | Pure logic: `clock.ts`, `rules.ts` (results, material, typed moves, PGN), `engine.ts` (levels, score conversion), `timeControls.ts`, and the `usePlayGame` controller hook |
| `src/api/` | Typed REST client (`client.ts`), contracts (`types.ts`), WebSocket analysis client (`analysisSocket.ts`) |
| `src/hooks/` | `usePersistentState` (validated `localStorage`), `useAnalysisSocket` |
| `src/components/` | `board/`, `play/`, `analysis/` (lazy-loaded), `games/`, `settings/`, `ui/`, `ErrorBoundary.tsx` |
| `src/config/env.ts` | API and WebSocket URL resolution |
| `e2e/` | Playwright tests against the real backend and engine |

## Configuration

| Variable | Meaning | Unset |
|---|---|---|
| `VITE_API_BASE_URL` | REST base URL, e.g. `https://api.example.com/api/v1` | `/api/v1` (Vite proxy or same-origin reverse proxy) |
| `VITE_WS_BASE_URL` | Complete analysis socket URL, e.g. `wss://api.example.com/api/v1/ws/analysis` | Derived from the API base: http becomes ws, and `/ws/analysis` is appended |

`VITE_*` values are embedded in the public bundle, so never put secrets in them. The backend must list the frontend's origin in `ALLOWED_ORIGINS`.

The dev server proxies `/api` (including the WebSocket) to `http://127.0.0.1:8000`; `ROOKSAC_API_PROXY` overrides the target. In Docker, nginx proxies `/api/` and upgrades `/api/v1/ws/`.

## Development and testing

From `app/frontend/`:

```bash
npm install
npm run dev        # http://localhost:3000, with the backend on port 8000
npm run lint
npx tsc -b
npm test           # Vitest: logic, components, WebSocket client, play flows
npm run build
npx playwright install --only-shell chromium   # once
npm run e2e        # Playwright: starts the backend (port 8765) and Vite (port 3100)
```

The E2E suite needs a built engine. `ENGINE_BINARY_PATH` selects it; otherwise the backend searches its usual build locations. On Windows with MinGW, put the MinGW `bin` directory first on `PATH`. The suite covers:
- an engine game played on the real board, then resigned and saved
- a two-player checkmate using board and keyboard input
- promotion
- live analysis finding a mate in one
- an offline banner
- the board fitting a phone screen

## Demo

1. Start the backend (`uv run python -m uvicorn app.backend.main:app --port 8000`) and run `npm run dev`.
2. Open http://localhost:3000.
3. Choose **RookSac engine**, a level and a time control, then **Start game**.
4. After a game, **Save game**, then open it from **Games → Analyse**.

## Not supported

Online play, accounts, ratings, premoves, draw offers to the engine, and server-side game storage.
