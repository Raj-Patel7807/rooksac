/**
 * Game controller for the Play page. chess.js is the client-side rule authority; the
 * native engine (through the backend) only chooses engine moves.
 *
 * Engine replies are tagged with a game number and the position they answer, so a reply
 * that arrives after a new game, a takeback or a resignation is discarded.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { Color, Move } from "chess.js";
import { apiClient } from "../api/client";
import type { AnalysisResponse } from "../api/types";
import { createClock, flaggedSide, pressClock, remainingMs, startClock, stopClock } from "./clock";
import type { ClockState } from "./clock";
import { engineAcceptsDraw, engineMoveRequest } from "./engine";
import type { EngineOptions } from "./engine";
import { resolvePremove } from "./premove";
import type { Premove } from "./premove";
import { START_FEN, positionResult, timeoutResult } from "./rules";
import type { GameResult, StartPosition } from "./rules";

export type GameMode = "engine" | "local";

export interface TimeControl {
    baseMinutes: number;
    incrementSeconds: number;
}

export interface GameConfig {
    mode: GameMode;
    /** The human's side in engine games. */
    humanColor: Color;
    level: number;
    /** null for an untimed game. */
    timeControl: TimeControl | null;
    engine: EngineOptions;
    /** Where the game starts; moves already in it count as played. */
    start: StartPosition;
}

export const STANDARD_START: StartPosition = { startFen: START_FEN, moves: [] };

export type EngineStatus = { state: "idle" } | { state: "thinking" } | { state: "error"; message: string };

export type MoveOutcome = "moved" | "illegal" | "needs-promotion" | "not-your-turn";

interface GameSnapshot {
    moves: Move[];
    /** FEN before the first move and after each move: fens[ply]. */
    fens: string[];
    result: GameResult | null;
}

function gameFrom(start: StartPosition): Chess {
    const chess = new Chess(start.startFen);
    for (const san of start.moves) chess.move(san);
    return chess;
}

function snapshotOf(chess: Chess, startFen: string, result: GameResult | null): GameSnapshot {
    const moves = chess.history({ verbose: true });
    return { moves, fens: [startFen, ...moves.map((m) => m.after)], result };
}

export function usePlayGame(initial: GameConfig) {
    const [config, setConfig] = useState<GameConfig>(initial);
    const [firstGame] = useState(() => gameFrom(initial.start));
    const chessRef = useRef(firstGame);
    const startFenRef = useRef(initial.start.startFen);
    const [snapshot, setSnapshot] = useState<GameSnapshot>(() => snapshotOf(firstGame, initial.start.startFen, null));
    const [clock, setClock] = useState<ClockState | null>(() => makeClock(initial));
    const [now, setNow] = useState(() => Date.now());
    const [engine, setEngine] = useState<EngineStatus>({ state: "idle" });
    const [lastEngineInfo, setLastEngineInfo] = useState<AnalysisResponse | null>(null);
    const [premove, setPremove] = useState<Premove | null>(null);
    const [premoveNotice, setPremoveNotice] = useState<string | null>(null);
    const gameNumber = useRef(0);
    const abortRef = useRef<AbortController | null>(null);

    const clockRef = useRef(clock);
    const snapshotRef = useRef(snapshot);
    useEffect(() => {
        clockRef.current = clock;
        snapshotRef.current = snapshot;
    }, [clock, snapshot]);

    const publish = useCallback((result: GameResult | null) => {
        const next = snapshotOf(chessRef.current, startFenRef.current, result);
        snapshotRef.current = next;
        setSnapshot(next);
    }, []);

    const finish = useCallback(
        (result: GameResult) => {
            abortRef.current?.abort();
            setEngine({ state: "idle" });
            setPremove(null);
            setClock((c) => (c ? stopClock(c, Date.now()) : c));
            publish(result);
        },
        [publish],
    );

    /** Applies a legal move for the side to move and updates clock and result. */
    const applyMove = useCallback(
        (from: string, to: string, promotion?: string): boolean => {
            const chess = chessRef.current;
            const mover = chess.turn();
            try {
                chess.move({ from, to, promotion });
            } catch {
                return false;
            }
            const result = positionResult(chess);
            const at = Date.now();
            setClock((c) => {
                if (!c) return c;
                if (result) return stopClock(c, at);
                // Each side's first move is free; the clock starts after the first move.
                return c.running === null ? startClock(c, chess.turn(), at) : pressClock(c, mover, at);
            });
            publish(result);
            return true;
        },
        [publish],
    );

    const isHumanTurn = useCallback(
        (turn: Color) => config.mode === "local" || turn === config.humanColor,
        [config],
    );

    /** Attempts a move for the human player. */
    const tryMove = useCallback(
        (from: string, to: string, promotion?: string): MoveOutcome => {
            const chess = chessRef.current;
            if (snapshotRef.current.result || !isHumanTurn(chess.turn()) || engine.state === "thinking") {
                return "not-your-turn";
            }
            const candidates = chess.moves({ verbose: true }).filter((m) => m.from === from && m.to === to);
            if (candidates.length === 0) return "illegal";
            if (!promotion && candidates.some((m) => m.promotion)) return "needs-promotion";
            setPremove(null);
            return applyMove(from, to, promotion) ? "moved" : "illegal";
        },
        [applyMove, engine.state, isHumanTurn],
    );

    const requestEngineMove = useCallback(async () => {
        const chess = chessRef.current;
        const game = gameNumber.current;
        const fen = chess.fen();
        const c = clockRef.current;
        const remaining = c ? remainingMs(c, chess.turn(), Date.now()) : null;
        const controller = new AbortController();
        abortRef.current?.abort();
        abortRef.current = controller;
        setEngine({ state: "thinking" });
        try {
            const reply = await apiClient.requestAnalysis(
                engineMoveRequest(fen, config.level, remaining, c?.incrementMs ?? 0, config.engine),
                controller.signal,
            );
            // Discard replies for a different game or position.
            if (game !== gameNumber.current || chess.fen() !== fen || snapshotRef.current.result) return;
            setLastEngineInfo(reply);
            const best = reply.best_move;
            if (!best || best === "0000" || !applyMove(best.slice(0, 2), best.slice(2, 4), best[4])) {
                setEngine({ state: "error", message: "The engine returned no legal move." });
                return;
            }
            setEngine({ state: "idle" });
        } catch (err) {
            if (controller.signal.aborted || game !== gameNumber.current) return;
            setEngine({ state: "error", message: err instanceof Error ? err.message : "Engine request failed." });
        }
    }, [applyMove, config.level, config.engine]);

    // Ask the engine to move whenever it is its turn.
    const position = snapshot.fens[snapshot.fens.length - 1];
    useEffect(() => {
        const chess = chessRef.current;
        if (config.mode !== "engine" || snapshot.result || engine.state !== "idle") return;
        if (chess.turn() === config.humanColor) return;
        void requestEngineMove();
    }, [config.mode, config.humanColor, position, snapshot.result, engine.state, requestEngineMove]);

    // Play a queued premove as soon as it is the player's turn, if it is legal there.
    useEffect(() => {
        if (!premove || config.mode !== "engine" || snapshot.result || engine.state !== "idle") return;
        const chess = chessRef.current;
        if (chess.turn() !== config.humanColor) return;
        setPremove(null);
        const move = resolvePremove(chess.fen(), premove);
        if (move) {
            applyMove(move.from, move.to, move.promotion);
            setPremoveNotice(null);
        } else {
            setPremoveNotice(`Premove ${premove.from}-${premove.to} was not legal in the new position and was cancelled.`);
        }
    }, [premove, position, config.mode, config.humanColor, snapshot.result, engine.state, applyMove]);

    // Clock display tick and flag-fall detection.
    useEffect(() => {
        if (!clock?.running || snapshot.result) return;
        const id = setInterval(() => {
            const t = Date.now();
            setNow(t);
            const current = clockRef.current;
            const flagged = current ? flaggedSide(current, t) : null;
            if (flagged) finish(timeoutResult(chessRef.current, flagged));
        }, 100);
        return () => clearInterval(id);
    }, [clock?.running, snapshot.result, finish]);

    // Abort an in-flight engine request when the component unmounts.
    useEffect(() => () => abortRef.current?.abort(), []);

    const newGame = useCallback((next: GameConfig) => {
        gameNumber.current += 1;
        abortRef.current?.abort();
        chessRef.current = gameFrom(next.start);
        startFenRef.current = next.start.startFen;
        setConfig(next);
        setClock(makeClock(next));
        setEngine({ state: "idle" });
        setLastEngineInfo(null);
        setPremove(null);
        setPremoveNotice(null);
        const fresh = snapshotOf(chessRef.current, next.start.startFen, positionResult(chessRef.current));
        snapshotRef.current = fresh;
        setSnapshot(fresh);
    }, []);

    const resign = useCallback(() => {
        if (snapshotRef.current.result) return;
        const loser = config.mode === "engine" ? config.humanColor : chessRef.current.turn();
        finish({ winner: loser === "w" ? "b" : "w", reason: `${loser === "w" ? "White" : "Black"} resigned` });
    }, [config, finish]);

    /**
     * Draw by agreement. In local games both players are present, so it is agreed at once.
     * Against the engine it is accepted only if the engine's own last search judged its
     * position clearly worse. Returns whether the game ended.
     */
    const offerDraw = useCallback((): boolean => {
        if (snapshotRef.current.result || engine.state === "thinking") return false;
        if (config.mode === "engine" && !engineAcceptsDraw(lastEngineInfo)) return false;
        finish({ winner: null, reason: "Draw agreed" });
        return true;
    }, [config.mode, engine.state, lastEngineInfo, finish]);

    /** Takes back the last full move in untimed engine games, or the last move in untimed local games. */
    const playedHere = snapshot.moves.length - config.start.moves.length;
    const canTakeBack = !snapshot.result && config.timeControl === null && engine.state !== "thinking" && playedHere > 0;
    const takeBack = useCallback(() => {
        if (!canTakeBack) return;
        const chess = chessRef.current;
        gameNumber.current += 1; // invalidate any engine reply
        chess.undo();
        if (config.mode === "engine" && chess.turn() !== config.humanColor && chess.history().length > config.start.moves.length) {
            chess.undo();
        }
        setEngine({ state: "idle" });
        setPremove(null);
        publish(null);
    }, [canTakeBack, config, publish]);

    const retryEngine = useCallback(() => setEngine({ state: "idle" }), []);
    const cancelPremove = useCallback(() => setPremove(null), []);

    /** Legal destination squares for the piece on `square` (for move hints). */
    const legalTargets = useCallback((square: string): string[] => {
        try {
            return chessRef.current.moves({ square: square as never, verbose: true }).map((m) => m.to);
        } catch {
            return [];
        }
    }, []);

    /** chess.js instance for the current position; read it in event handlers only. */
    const currentGame = useCallback(() => chessRef.current, []);

    const turn = position.split(" ")[1] as Color;

    return {
        config,
        fen: position,
        startFen: config.start.startFen,
        turn,
        currentGame,
        legalTargets,
        moves: snapshot.moves,
        fens: snapshot.fens,
        result: snapshot.result,
        clock,
        now,
        engine,
        lastEngineInfo,
        isHumanTurn: !snapshot.result && isHumanTurn(turn) && engine.state !== "thinking",
        /** Premoves are possible while the engine is to move in an engine game. */
        canPremove: !snapshot.result && config.mode === "engine" && turn !== config.humanColor,
        premove,
        premoveNotice,
        queuePremove: setPremove,
        cancelPremove,
        tryMove,
        newGame,
        resign,
        offerDraw,
        takeBack,
        canTakeBack,
        retryEngine,
    };
}

function makeClock(config: GameConfig): ClockState | null {
    if (!config.timeControl) return null;
    return createClock(config.timeControl.baseMinutes * 60_000, config.timeControl.incrementSeconds * 1000);
}
