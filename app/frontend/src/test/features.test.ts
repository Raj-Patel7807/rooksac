import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { isPremoveCandidate, premoveNeedsPromotion, premoveTargets, resolvePremove } from "../game/premove";
import { NO_ANNOTATIONS, colorForModifiers, isEmpty, toggleArrow, toggleSquare } from "../game/annotations";
import { DEFAULT_SETTINGS, parseSettings } from "../settings";
import { isRoute } from "../router";
import { START_FEN, buildPgn, parseStartPosition } from "../game/rules";
import { engineAcceptsDraw, optionsProblem, parseEngineOptions } from "../game/engine";
import { LESSONS } from "../content/lessons";
import type { HealthResponse } from "../api/types";

// White has just played e4; Black (the engine) is to move while White queues a premove.
const AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

describe("premoves", () => {
    it("allows geometric moves for the player's own pieces only", () => {
        expect(isPremoveCandidate(AFTER_E4, "g1", "f3", "w")).toBe(true);
        // A pawn capture is a valid premove even with nothing to capture yet.
        expect(isPremoveCandidate(AFTER_E4, "e4", "d5", "w")).toBe(true);
        expect(isPremoveCandidate(AFTER_E4, "g1", "g3", "w")).toBe(false);
        expect(premoveTargets(AFTER_E4, "e7", "w")).toEqual([]);
    });

    it("includes castling while the king and rights are in place", () => {
        const fen = "r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1";
        expect(premoveTargets(fen, "e1", "w")).toEqual(expect.arrayContaining(["g1", "c1"]));
        expect(premoveTargets("r3k2r/8/8/8/8/8/8/R3K2R b kq - 0 1", "e1", "w")).not.toContain("g1");
    });

    it("plays a premove only if it is legal when its turn comes", () => {
        const afterE5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        expect(resolvePremove(afterE5, { from: "g1", to: "f3" })).toEqual({ from: "g1", to: "f3", promotion: undefined });
        // The pawn on e4 is blocked by the pawn on e5.
        expect(resolvePremove(afterE5, { from: "e4", to: "e5" })).toBeNull();
        // Capture premove with nothing on d5.
        expect(resolvePremove(afterE5, { from: "e4", to: "d5" })).toBeNull();
    });

    it("detects promotions", () => {
        const fen = "4k3/P7/8/8/8/8/8/4K3 b - - 0 1";
        expect(premoveNeedsPromotion(fen, "a7", "a8", "w")).toBe(true);
        expect(premoveNeedsPromotion(fen, "e1", "e2", "w")).toBe(false);
        expect(resolvePremove("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", { from: "a7", to: "a8", promotion: "q" })?.promotion).toBe("q");
    });
});

describe("annotations", () => {
    it("toggles arrows and squares, replacing a different colour", () => {
        let a = toggleArrow(NO_ANNOTATIONS, "e2", "e4", "amber");
        expect(a.arrows).toEqual([{ from: "e2", to: "e4", color: "amber" }]);
        a = toggleArrow(a, "e2", "e4", "red");
        expect(a.arrows).toEqual([{ from: "e2", to: "e4", color: "red" }]);
        a = toggleArrow(a, "e2", "e4", "red");
        expect(isEmpty(a)).toBe(true);
        expect(toggleArrow(a, "e2", "e2", "red")).toBe(a);
        a = toggleSquare(a, "d4", "green");
        expect(a.squares).toEqual([{ square: "d4", color: "green" }]);
        expect(isEmpty(toggleSquare(a, "d4", "green"))).toBe(true);
    });

    it("picks colours from modifier keys", () => {
        expect(colorForModifiers({})).toBe("amber");
        expect(colorForModifiers({ shiftKey: true })).toBe("red");
        expect(colorForModifiers({ ctrlKey: true })).toBe("blue");
        expect(colorForModifiers({ altKey: true })).toBe("green");
    });
});

describe("settings", () => {
    it("keeps valid fields, defaults the rest and migrates old themes", () => {
        expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
        const old = parseSettings({ boardTheme: "slate", showCoordinates: false, showLegalMoves: true, soundEnabled: true });
        expect(old.boardTheme).toBe("grey");
        expect(old.showCoordinates).toBe(false);
        expect(old.soundEnabled).toBe(true);
        expect(old.pieceSet).toBe(DEFAULT_SETTINGS.pieceSet);
        expect(parseSettings({ boardTheme: "neon", animation: "slow", appearance: "light" })).toMatchObject({
            boardTheme: DEFAULT_SETTINGS.boardTheme,
            animation: DEFAULT_SETTINGS.animation,
            appearance: "light",
        });
    });

    it("validates stored engine options", () => {
        expect(parseEngineOptions({ evalMode: "Hybrid", neuralWeight: 140, usePolicy: true })).toEqual({ evalMode: "Hybrid", neuralWeight: 100, usePolicy: true });
        expect(parseEngineOptions("junk")).toEqual({ evalMode: "Classical", neuralWeight: 50, usePolicy: false });
    });
});

describe("engine options", () => {
    const health = (modelReady: boolean) => ({ model_ready: modelReady }) as HealthResponse;
    it("reports when a mode needs a model the server does not have", () => {
        const classical = { evalMode: "Classical", neuralWeight: 50, usePolicy: false } as const;
        expect(optionsProblem(classical, null)).toBeNull();
        expect(optionsProblem({ ...classical, usePolicy: true }, health(false))).toMatch(/No neural model/);
        expect(optionsProblem({ ...classical, evalMode: "Neural" }, null)).toMatch(/cannot be reached/);
        expect(optionsProblem({ ...classical, evalMode: "Neural" }, health(true))).toBeNull();
    });

    it("accepts a draw only when its own last score was clearly worse", () => {
        expect(engineAcceptsDraw(null)).toBe(false);
        expect(engineAcceptsDraw({ fen: "x", score_cp: -40 })).toBe(false);
        expect(engineAcceptsDraw({ fen: "x", score_cp: -150 })).toBe(true);
        expect(engineAcceptsDraw({ fen: "x", score_mate: -3 })).toBe(true);
        expect(engineAcceptsDraw({ fen: "x", score_mate: 2 })).toBe(false);
    });
});

describe("routes and positions", () => {
    it("recognises the site's pages", () => {
        expect(isRoute("/analysis")).toBe(true);
        expect(isRoute("/")).toBe(true);
        expect(isRoute("/admin")).toBe(false);
    });

    it("reads a FEN or a PGN as a starting position", () => {
        expect(parseStartPosition("")).toHaveProperty("error");
        expect(parseStartPosition("not chess")).toHaveProperty("error");
        expect(parseStartPosition(START_FEN)).toEqual({ startFen: START_FEN, moves: [] });
        expect(parseStartPosition("1. e4 e5 2. Nf3 *")).toEqual({ startFen: START_FEN, moves: ["e4", "e5", "Nf3"] });
        // Fool's mate is already over.
        expect(parseStartPosition("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3")).toHaveProperty("error");
    });

    it("writes SetUp and FEN headers for a custom start", () => {
        const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
        const pgn = buildPgn(["e4"], { Result: "*" }, fen);
        expect(pgn).toContain('[SetUp "1"]');
        expect(pgn).toContain(`[FEN "${fen}"]`);
        expect(buildPgn(["e4"], { Result: "*" })).not.toContain("SetUp");
    });
});

describe("lessons", () => {
    it.each(LESSONS)("$id has a legal solution that does what it says", (lesson) => {
        const chess = new Chess(lesson.fen);
        const move = chess.move({ from: lesson.solution.from, to: lesson.solution.to });
        expect(move).toBeTruthy();
        if (["back-rank", "smothered-mate"].includes(lesson.id)) expect(chess.isCheckmate()).toBe(true);
        if (["fork", "skewer", "discovery", "rook-sacrifice"].includes(lesson.id)) expect(chess.inCheck()).toBe(true);
        if (lesson.id === "pin") {
            // The knight on c6 cannot move: every knight move would expose the king.
            expect(chess.moves({ square: "c6" })).toEqual([]);
        }
    });
});
