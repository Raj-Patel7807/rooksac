import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { apiClient } from "../api/client";
import { formatScore, optionFields, whiteScore, whiteShare } from "../game/engine";
import type { EngineOptions } from "../game/engine";
import type { GraphPoint } from "../components/analysis/EvalGraph";

function terminalPoint(fen: string): GraphPoint | null {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) return chess.turn() === "w" ? { share: 0, label: "0-1 (mate)" } : { share: 1, label: "1-0 (mate)" };
    if (chess.isDraw() || chess.isStalemate()) return { share: 0.5, label: "draw" };
    return null;
}

/**
 * Evaluates every position of a game with real engine searches, one request at a time.
 * Results are cached by position and settings, so editing the line only re-runs new positions.
 */
export function useGameEvaluation(options: EngineOptions, depth: number) {
    const [points, setPoints] = useState<Record<string, GraphPoint>>({});
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const signature = `${options.evalMode}/${options.neuralWeight}/${options.usePolicy}/${depth}`;
    const keyOf = useCallback((fen: string) => `${signature}|${fen}`, [signature]);

    const cancel = useCallback(() => {
        abortRef.current?.abort();
        abortRef.current = null;
        setProgress(null);
    }, []);

    useEffect(() => () => abortRef.current?.abort(), []);

    const run = useCallback(
        async (fens: string[]) => {
            cancel();
            const controller = new AbortController();
            abortRef.current = controller;
            setError(null);
            const todo = fens.filter((fen) => !points[keyOf(fen)]);
            setProgress({ done: 0, total: todo.length });
            for (let i = 0; i < todo.length; ++i) {
                const fen = todo[i];
                let point = terminalPoint(fen);
                if (!point) {
                    try {
                        const reply = await apiClient.requestAnalysis({ fen, depth, ...optionFields(options) }, controller.signal);
                        const score = whiteScore(reply);
                        point = { share: whiteShare(score), label: formatScore(score) };
                    } catch (err) {
                        if (!controller.signal.aborted) {
                            setError(err instanceof Error ? err.message : "Analysis request failed.");
                            setProgress(null);
                        }
                        return;
                    }
                }
                if (controller.signal.aborted) return;
                const key = keyOf(fen);
                setPoints((prev) => ({ ...prev, [key]: point }));
                setProgress({ done: i + 1, total: todo.length });
            }
            abortRef.current = null;
            setProgress(null);
        },
        [cancel, depth, keyOf, options, points],
    );

    const pointFor = useCallback((fen: string) => points[keyOf(fen)] ?? null, [points, keyOf]);

    return { run, cancel, progress, error, pointFor };
}
