import React, { useState } from "react";
import { Chess } from "chess.js";
import { CheckCircle2, Eye, RotateCcw } from "lucide-react";
import { Board } from "../board/Board";
import type { BoardLook } from "../board/Board";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { LESSONS } from "../../content/lessons";
import type { Lesson } from "../../content/lessons";

type Attempt = "waiting" | "solved" | "wrong" | "shown";

const LessonCard: React.FC<{ lesson: Lesson; look: BoardLook }> = ({ lesson, look }) => {
    const [fen, setFen] = useState(lesson.fen);
    const [attempt, setAttempt] = useState<Attempt>("waiting");
    const [selected, setSelected] = useState<string | null>(null);
    const turn = new Chess(lesson.fen).turn();
    const done = attempt === "solved" || attempt === "shown";

    const tryMove = (from: string, to: string): boolean => {
        if (done) return false;
        setSelected(null);
        if (from !== lesson.solution.from || to !== lesson.solution.to) {
            setAttempt("wrong");
            return false;
        }
        const chess = new Chess(lesson.fen);
        chess.move({ from, to });
        setFen(chess.fen());
        setAttempt("solved");
        return true;
    };

    const reset = () => {
        setFen(lesson.fen);
        setAttempt("waiting");
        setSelected(null);
    };

    return (
        <Card className="flex flex-col gap-3">
            <div>
                <h2 className="font-display text-lg font-semibold text-fg">{lesson.title}</h2>
                <p className="text-sm text-muted">{lesson.idea}</p>
            </div>
            <Board
                id={`lesson-${lesson.id}`}
                label={`${lesson.title} lesson board`}
                fen={fen}
                look={look}
                orientation={turn === "w" ? "white" : "black"}
                canDrag={(color) => !done && color === turn}
                onPieceDrop={tryMove}
                onSquareClick={(square) => {
                    if (done) return;
                    if (selected && selected !== square) {
                        tryMove(selected, square);
                        return;
                    }
                    const piece = new Chess(fen).get(square as never);
                    setSelected(piece && piece.color === turn && square !== selected ? square : null);
                }}
                highlights={{ selected }}
                extraArrows={attempt === "shown" ? [{ ...lesson.solution, color: "rgba(80, 170, 255, 0.7)" }] : []}
            />
            <p className="text-sm text-fg">{lesson.task}</p>
            <div role="status" aria-live="polite" className="min-h-10 text-sm">
                {attempt === "solved" && (
                    <p className="flex items-start gap-1.5 text-success">
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>Correct. {lesson.explanation}</span>
                    </p>
                )}
                {attempt === "wrong" && <p className="text-danger">Not this one. Look for a move that creates two threats or a check.</p>}
                {attempt === "shown" && <p className="text-muted">{lesson.explanation}</p>}
            </div>
            <div className="flex gap-2">
                {!done && (
                    <Button size="sm" variant="ghost" onClick={() => setAttempt("shown")}>
                        <Eye size={13} /> Show answer
                    </Button>
                )}
                {attempt !== "waiting" && (
                    <Button size="sm" variant="ghost" onClick={reset}>
                        <RotateCcw size={13} /> Try again
                    </Button>
                )}
            </div>
        </Card>
    );
};

/** A few hand-written tactics exercises. The answer is checked against one known move. */
export const LearnPage: React.FC<{ look: BoardLook }> = ({ look }) => (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-3 sm:p-4">
        <div>
            <h1 className="font-display text-2xl font-semibold text-fg">Learn tactics</h1>
            <p className="max-w-2xl text-sm text-muted">
                Five basic patterns, one position each. Drag or click the move you think works. These are fixed exercises, not engine
                analysis: open a position in Analysis to explore alternatives.
            </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {LESSONS.map((lesson) => (
                <LessonCard key={lesson.id} lesson={lesson} look={look} />
            ))}
        </div>
    </div>
);
