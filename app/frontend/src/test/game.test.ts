import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import { createClock, flaggedSide, formatClock, pressClock, remainingMs, startClock, stopClock } from "../game/clock";
import { buildPgn, cannotMate, material, parseTypedMove, positionResult, timeoutResult, uciLineToSan } from "../game/rules";
import { engineMoveRequest, formatScore, levelDepth, whiteScore } from "../game/engine";

describe("clock", () => {
    it("charges elapsed time, adds increment, and detects flag fall", () => {
        let c = createClock(60_000, 2_000);
        c = startClock(c, "b", 1_000); // Black's clock starts after White's first move
        expect(remainingMs(c, "b", 11_000)).toBe(50_000);
        c = pressClock(c, "b", 11_000);
        expect(c.blackMs).toBe(52_000);
        expect(c.running).toBe("w");
        expect(remainingMs(c, "w", 71_000)).toBe(0);
        expect(flaggedSide(c, 71_000)).toBe("w");
        const stopped = stopClock(c, 21_000);
        expect(stopped.whiteMs).toBe(50_000);
        expect(remainingMs(stopped, "w", 999_999)).toBe(50_000);
    });

    it("formats minutes and tenths under 20 seconds", () => {
        expect(formatClock(125_000)).toBe("2:05");
        expect(formatClock(9_450)).toBe("9.4");
        expect(formatClock(-5)).toBe("0.0");
    });
});

describe("rules", () => {
    it("detects checkmate, stalemate and draws", () => {
        const mate = new Chess();
        for (const m of ["f3", "e5", "g4", "Qh4#"]) mate.move(m);
        expect(positionResult(mate)).toEqual({ winner: "b", reason: "Checkmate" });
        expect(positionResult(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"))).toEqual({ winner: null, reason: "Stalemate" });
        expect(positionResult(new Chess("8/8/4k3/8/8/4K3/8/8 w - - 0 1"))?.reason).toBe("Insufficient material");
        expect(positionResult(new Chess())).toBeNull();
    });

    it("draws a timeout when the opponent cannot mate", () => {
        const loneKing = new Chess("8/8/4k3/8/8/4K3/4P3/8 w - - 0 1");
        expect(cannotMate(loneKing, "b")).toBe(true);
        expect(timeoutResult(loneKing, "w")).toEqual({ winner: null, reason: "Timeout vs insufficient material" });
        expect(timeoutResult(loneKing, "b")).toEqual({ winner: "w", reason: "Black ran out of time" });
    });

    it("counts captured material and balance", () => {
        const chess = new Chess();
        for (const m of ["e4", "d5", "exd5", "Qxd5"]) chess.move(m);
        const mat = material(chess);
        expect(mat.capturedBy.w).toEqual(["p"]);
        expect(mat.capturedBy.b).toEqual(["p"]);
        expect(mat.balance).toBe(0);
    });

    it("parses typed moves in SAN and UCI, rejecting illegal ones", () => {
        const chess = new Chess();
        expect(parseTypedMove(chess, "Nf3")?.to).toBe("f3");
        expect(parseTypedMove(chess, "e2e4")?.san).toBe("e4");
        expect(parseTypedMove(chess, "e5")).toBeNull();
        const promo = new Chess("8/4P3/8/8/8/8/k7/4K3 w - - 0 1");
        expect(parseTypedMove(promo, "e7e8n")?.promotion).toBe("n");
        expect(parseTypedMove(promo, "e8=Q+")?.promotion).toBe("q");
    });

    it("converts a UCI principal variation to SAN and stops at illegal moves", () => {
        const start = new Chess().fen();
        expect(uciLineToSan(start, ["e2e4", "e7e5", "g1f3"])).toEqual(["e4", "e5", "Nf3"]);
        expect(uciLineToSan(start, ["e2e4", "e2e4"])).toEqual(["e4"]);
    });

    it("builds a PGN with headers", () => {
        const pgn = buildPgn(["e4", "e5"], { White: "Player", Black: "RookSac level 3", Result: "*" });
        expect(pgn).toContain('[White "Player"]');
        expect(pgn).toContain("1. e4 e5 *");
    });
});

describe("engine helpers", () => {
    it("maps levels to depth and limits time when the clock is low", () => {
        expect(levelDepth(1)).toBe(1);
        expect(levelDepth(99)).toBe(levelDepth(3));
        const classical = { eval_mode: "Classical", use_policy: false };
        expect(engineMoveRequest("fen", 5, null, 0)).toEqual({ fen: "fen", depth: 8, ...classical });
        expect(engineMoveRequest("fen", 5, 300_000, 0)).toEqual({ fen: "fen", depth: 8, movetime_ms: 10_000, ...classical });
        expect(engineMoveRequest("fen", 5, 15_000, 1_000)).toEqual({ fen: "fen", depth: 8, movetime_ms: 1300, ...classical });
        expect(engineMoveRequest("fen", 5, 100, 0).movetime_ms).toBe(10);
        expect(engineMoveRequest("fen", 3, null, 0, { evalMode: "Hybrid", neuralWeight: 30, usePolicy: true })).toEqual({
            fen: "fen",
            depth: 4,
            eval_mode: "Hybrid",
            neural_weight: 30,
            use_policy: true,
        });
    });

    it("converts side-to-move scores to White's view", () => {
        const black = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        expect(whiteScore({ fen: black, score_cp: 30 })).toEqual({ cp: -30, mate: null });
        expect(formatScore(whiteScore({ fen: black, score_mate: 2 }))).toBe("-M2");
        expect(formatScore({ cp: 0, mate: null })).toBe("0.00");
    });
});
