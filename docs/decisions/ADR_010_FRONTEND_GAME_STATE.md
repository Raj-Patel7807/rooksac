# Architecture Decision Record (ADR): Frontend Game State and Live Analysis

- **Status**: Accepted
- **Date**: 2026-12-11

## 1. Context

The Play screen held every piece of game, clock and network state in one 770-line component, and it had several defects:
- Moves were still possible after a resignation or a flag fall.
- An engine reply could land in a newer game.
- Clock side effects ran inside state updaters.
- Ratings were fake, and draws were always "agreed".

The WebSocket client used a message shape that the backend never implemented.

## 2. Decision

- **Rules on the client: chess.js only.** Legal-move hints, move validation, game-end detection and PGN all use chess.js through `src/game/rules.ts`. The native engine only chooses engine moves and analyses positions. The backend still validates every FEN it receives.
- **Game controller hook.** `usePlayGame` owns the chess.js instance, clock, result and engine requests. Components only render. Each engine request carries a game number and the FEN it answers; replies for any other game or position are dropped, and starting a new game aborts the request.
- **Clocks from timestamps.** `src/game/clock.ts` is pure arithmetic over `Date.now()` values, so a slow tick never loses time. Flag fall is checked on a 100 ms interval. A timeout against a side that cannot mate is a draw.
- **Engine strength is search depth only.** Six levels map to depths 1–12. They are not presented as ratings. With a running clock under 30 s, a move-time budget replaces the depth limit.
- **Live analysis over WebSocket protocol v1.** `AnalysisSocket` matches results by request id and reconnects with backoff (0.5–8 s, then "offline" with a manual retry). It re-sends the unfinished request after reconnecting. The server cancels jobs of closed connections, so this never duplicates work.
- **Local persistence only.** Settings, the last game setup and saved games live in `localStorage`, validated on load. There are no accounts and no server-side game storage.

## 3. Consequences

- Features the backend cannot support are not shown: no draw offers to the engine, no premoves, no online play, no ratings.
- react-chessboard needs real layout, so component tests replace the board with a stub and drive moves through the typed-move input. Playwright tests cover the real board against the real backend and engine.
