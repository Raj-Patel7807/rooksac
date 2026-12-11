/** Pure chess-clock arithmetic. Time is measured from timestamps, not from tick counts. */

export type Side = "w" | "b";

export interface ClockState {
    whiteMs: number;
    blackMs: number;
    incrementMs: number;
    /** Side whose clock is running, or null when stopped. */
    running: Side | null;
    /** Timestamp at which the running side's clock last started. */
    startedAt: number;
}

export function createClock(baseMs: number, incrementMs: number): ClockState {
    return { whiteMs: baseMs, blackMs: baseMs, incrementMs, running: null, startedAt: 0 };
}

/** Remaining time for a side at `now`. Never negative. */
export function remainingMs(clock: ClockState, side: Side, now: number): number {
    const stored = side === "w" ? clock.whiteMs : clock.blackMs;
    if (clock.running !== side) return stored;
    return Math.max(0, stored - (now - clock.startedAt));
}

/** Starts the clock for `side` (used before the first move and after a takeback). */
export function startClock(clock: ClockState, side: Side, now: number): ClockState {
    return { ...settle(clock, now), running: side, startedAt: now };
}

/** Stops the clock, keeping the time used so far. */
export function stopClock(clock: ClockState, now: number): ClockState {
    return { ...settle(clock, now), running: null };
}

/**
 * Called when `mover` completes a move: charges the elapsed time, adds the increment
 * to the mover, and starts the opponent's clock.
 */
export function pressClock(clock: ClockState, mover: Side, now: number): ClockState {
    const settled = settle(clock, now);
    const withIncrement =
        mover === "w"
            ? { ...settled, whiteMs: settled.whiteMs + clock.incrementMs }
            : { ...settled, blackMs: settled.blackMs + clock.incrementMs };
    return { ...withIncrement, running: mover === "w" ? "b" : "w", startedAt: now };
}

/** The side whose flag has fallen at `now`, if any. */
export function flaggedSide(clock: ClockState, now: number): Side | null {
    if (clock.running && remainingMs(clock, clock.running, now) === 0) return clock.running;
    return null;
}

function settle(clock: ClockState, now: number): ClockState {
    if (!clock.running) return clock;
    const left = remainingMs(clock, clock.running, now);
    return clock.running === "w" ? { ...clock, whiteMs: left, startedAt: now } : { ...clock, blackMs: left, startedAt: now };
}

export function formatClock(ms: number): string {
    const clamped = Math.max(0, ms);
    const totalSeconds = Math.floor(clamped / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (totalSeconds < 20) {
        return `${seconds}.${Math.floor((clamped % 1000) / 100)}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
