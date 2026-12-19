import React, { useState } from "react";
import { Chess } from "chess.js";
import { Check } from "lucide-react";
import { Board } from "../board/Board";
import type { BoardLook } from "../board/Board";
import { Button } from "../ui/Button";
import { LESSONS } from "../../content/lessons";
import type { Lesson } from "../../content/lessons";
import { checkedKingSquare } from "../../game/rules";

type Attempt = "waiting" | "solved" | "wrong" | "shown";

interface ExerciseProps {
    lesson: Lesson;
    look: BoardLook;
    onSolved: () => void;
    onNext?: () => void;
}

const Exercise: React.FC<ExerciseProps> = ({ lesson, look, onSolved, onNext }) => {
    const [fen, setFen] = useState(lesson.fen);
    const [attempt, setAttempt] = useState<Attempt>("waiting");
    const [selected, setSelected] = useState<string | null>(null);
    const board = new Chess(fen);
    const turn = new Chess(lesson.fen).turn();
    const done = attempt === "solved" || attempt === "shown";

    const tryMove = (from: string, to: string): boolean => {
        if (done) return false;
        const chess = new Chess(lesson.fen);
        if (!chess.moves({ verbose: true }).some((m) => m.from === from && m.to === to)) return false;
        setSelected(null);
        if (from !== lesson.solution.from || to !== lesson.solution.to) {
            setAttempt("wrong");
            return false;
        }
        chess.move({ from, to });
        setFen(chess.fen());
        setAttempt("solved");
        onSolved();
        return true;
    };

    const onSquareClick = (square: string) => {
        if (done) return;
        if (selected && selected !== square && tryMove(selected, square)) return;
        const piece = board.get(square as never);
        setSelected(piece && piece.color === turn && square !== selected ? square : null);
    };

    const targets =
        selected && look.showLegalMoves
            ? board.moves({ square: selected as never, verbose: true }).map((m) => ({ square: m.to, capture: Boolean(m.captured) }))
            : [];

    return (
        <div className="grid animate-page gap-6 md:gap-10 md:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
            <Board
                id={`lesson-${lesson.id}`}
                label={`${lesson.title} lesson board`}
                fen={fen}
                look={look}
                orientation={turn === "w" ? "white" : "black"}
                canDrag={(color) => !done && color === turn}
                onPieceDrop={tryMove}
                onSquareClick={onSquareClick}
                highlights={{
                    selected,
                    targets,
                    checkSquare: checkedKingSquare(board),
                    lastMove: attempt === "solved" ? lesson.solution : null,
                }}
                extraArrows={attempt === "shown" ? [{ ...lesson.solution, color: "rgba(80, 170, 255, 0.75)" }] : []}
            />
            <div className="flex flex-col items-start gap-4">
                <h2 className="font-wide text-3xl text-fg">{lesson.title}</h2>
                <p className="max-w-[48ch] text-muted">{lesson.idea}</p>
                <p className="text-lg font-semibold text-fg">{lesson.task}</p>
                <div role="status" aria-live="polite" className="min-h-16 max-w-[48ch]">
                    {attempt === "solved" && <p className="text-success">Correct. {lesson.explanation}</p>}
                    {attempt === "wrong" && <p className="text-danger">That is legal, but it misses the idea. Try another move.</p>}
                    {attempt === "shown" && <p className="text-fg">{lesson.explanation}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                    {done && onNext && (
                        <Button variant="primary" onClick={onNext}>
                            Next pattern
                        </Button>
                    )}
                    {!done && <Button onClick={() => setAttempt("shown")}>Show the answer</Button>}
                    {done && (
                        <Button
                            variant="ghost"
                            onClick={() => {
                                setFen(lesson.fen);
                                setAttempt("waiting");
                            }}
                        >
                            Try again
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
};

/** Hand-written tactics exercises. The answer is checked against one known move. */
export const LearnPage: React.FC<{ look: BoardLook }> = ({ look }) => {
    const [index, setIndex] = useState(0);
    const [solved, setSolved] = useState<ReadonlySet<string>>(new Set());
    const lesson = LESSONS[index];

    return (
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-5">
            <h1 className="font-wide text-3xl text-fg sm:text-4xl">Learn the patterns</h1>
            <p className="mt-2 max-w-[65ch] text-muted">Most sacrifices work because of one of these ideas. Make the move on the board.</p>
            <nav aria-label="Patterns" className="-mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                <ul className="flex gap-1.5 pb-3 pt-1">
                    {LESSONS.map((l, i) => (
                        <li key={l.id}>
                            <button
                                type="button"
                                aria-current={i === index ? "true" : undefined}
                                onClick={() => setIndex(i)}
                                className={`flex h-10 items-center gap-1.5 whitespace-nowrap rounded-control px-3 text-sm font-medium transition-colors ${
                                    i === index ? "bg-marker text-on-marker" : "bg-raised text-muted hover:text-fg"
                                }`}
                            >
                                {solved.has(l.id) && <Check size={16} aria-label="Solved:" />}
                                {l.title}
                            </button>
                        </li>
                    ))}
                </ul>
            </nav>
            <div className="mt-4">
                <Exercise
                    key={lesson.id}
                    lesson={lesson}
                    look={look}
                    onSolved={() => setSolved((prev) => new Set(prev).add(lesson.id))}
                    onNext={index + 1 < LESSONS.length ? () => setIndex(index + 1) : undefined}
                />
            </div>
        </div>
    );
};
