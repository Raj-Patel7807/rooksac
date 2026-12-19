import React, { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { FAMOUS_GAME } from "../../content/famousGame";
import { Board } from "../board/Board";
import type { BoardLook } from "../board/Board";
import { Button } from "../ui/Button";

const { startPly, endPly, marks, notes } = FAMOUS_GAME;
const STEP_MS = 1600;

function prefersReducedMotion(): boolean {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Replays Kasparov's rook sacrifice move by move, with the moves written out below the board. */
export const SacrificeReplay: React.FC<{ look: BoardLook; onAnalyse: (pgn: string) => void }> = ({ look, onAnalyse }) => {
    const moves = useMemo(() => {
        const chess = new Chess();
        chess.loadPgn(FAMOUS_GAME.pgn);
        return chess.history({ verbose: true });
    }, []);
    const [ply, setPly] = useState(startPly);
    const [playing, setPlaying] = useState(() => !prefersReducedMotion());
    const running = playing && ply < endPly;

    useEffect(() => {
        if (!running) return;
        const timer = window.setTimeout(() => setPly((p) => p + 1), STEP_MS);
        return () => window.clearTimeout(timer);
    }, [running, ply]);

    const go = (next: number) => {
        setPlaying(false);
        setPly(Math.max(startPly, Math.min(endPly, next)));
    };
    const last = moves[ply - 1];
    // The caption of the latest annotated move stays up until the next one.
    const note = notes[Math.max(...Object.keys(notes).map(Number).filter((p) => p <= ply))];

    return (
        <figure className="mx-auto w-full max-w-[34rem]">
            <Board
                id="home-replay"
                label={`${FAMOUS_GAME.white} against ${FAMOUS_GAME.black}, ${FAMOUS_GAME.event}`}
                fen={moves[ply - 1].after}
                look={{ ...look, showCoordinates: false }}
                highlights={{ lastMove: ply > startPly ? { from: last.from, to: last.to } : null }}
            />
            <figcaption className="mt-3">
                <ol className="flex flex-wrap h-8 items-center gap-1 overflow-hidden text-[0.9375rem]" aria-label="Moves of the sacrifice">
                    {Array.from({ length: 6 }, (_, i) => Math.floor((Math.max(ply, startPly + 1) - startPly - 1) / 6) * 6 + startPly + 1 + i)
                        .filter((p) => p <= endPly)
                        .map((p) => (
                            <li key={p}>
                                <button
                                    type="button"
                                    onClick={() => go(p)}
                                    aria-current={p === ply ? "step" : undefined}
                                    className={`whitespace-nowrap rounded-control px-1.5 py-1 transition-colors ${p === ply ? "bg-marker font-semibold text-on-marker" : "text-muted hover:text-fg"}`}
                                >
                                    {p % 2 === 1 && `${(p + 1) / 2}. `}
                                    {moves[p - 1].san}
                                    {marks[p]}
                                </button>
                            </li>
                        ))}
                </ol>
                <p className="mt-1 min-h-10 text-sm text-muted">{note}</p>
                <div className="mt-2 flex items-center gap-1">
                    <Button size="sm" variant="ghost" aria-label="Previous move" onClick={() => go(ply - 1)} disabled={ply === startPly}>
                        <ChevronLeft size={18} aria-hidden="true" />
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        aria-label={running ? "Pause replay" : "Play replay"}
                        onClick={() => {
                            if (ply === endPly) setPly(startPly);
                            setPlaying(!running);
                        }}
                    >
                        {running ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Next move" onClick={() => go(ply + 1)} disabled={ply === endPly}>
                        <ChevronRight size={18} aria-hidden="true" />
                    </Button>
                    <span className="ml-1 min-w-0 truncate text-sm text-subtle">
                        Kasparov v Topalov, {FAMOUS_GAME.event}
                    </span>
                    <Button size="sm" className="ml-auto" onClick={() => onAnalyse(FAMOUS_GAME.pgn)}>
                        Analyse it
                    </Button>
                </div>
            </figcaption>
        </figure>
    );
};
