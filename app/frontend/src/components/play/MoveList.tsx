import React, { useEffect, useRef } from "react";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../ui/Button";

export interface MoveListProps {
    moves: string[];
    /** Ply currently shown on the board: 0 is the start position, moves.length the latest. */
    viewPly?: number;
    onViewPly?: (ply: number) => void;
    className?: string;
}

/** The game as a ruled scoresheet, with move navigation. Arrow keys work while the list has focus. */
export const MoveList: React.FC<MoveListProps> = ({ moves, viewPly = moves.length, onViewPly, className = "h-56 lg:h-72" }) => {
    const listRef = useRef<HTMLDivElement | null>(null);
    const activeRef = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        // Scrolls the list only. scrollIntoView would also move the page, hiding the board on phones.
        const list = listRef.current;
        const move = activeRef.current;
        if (!list || !move) return;
        const listBox = list.getBoundingClientRect();
        const moveBox = move.getBoundingClientRect();
        if (moveBox.bottom > listBox.bottom) list.scrollTop += moveBox.bottom - listBox.bottom;
        else if (moveBox.top < listBox.top) list.scrollTop -= listBox.top - moveBox.top;
    }, [viewPly]);

    const go = (ply: number) => onViewPly?.(Math.max(0, Math.min(moves.length, ply)));
    const onKeyDown = (e: React.KeyboardEvent) => {
        const keys: Record<string, number> = {
            ArrowLeft: viewPly - 1,
            ArrowRight: viewPly + 1,
            Home: 0,
            End: moves.length,
        };
        if (e.key in keys && onViewPly) {
            e.preventDefault();
            go(keys[e.key]);
        }
    };

    const rows: { num: number; white: number; black: number | null }[] = [];
    for (let i = 0; i < moves.length; i += 2) {
        rows.push({ num: i / 2 + 1, white: i, black: i + 1 < moves.length ? i + 1 : null });
    }

    const cell = (index: number) => {
        const ply = index + 1;
        const active = ply === viewPly;
        return (
            <button
                ref={active ? activeRef : undefined}
                type="button"
                onClick={() => go(ply)}
                aria-current={active ? "step" : undefined}
                className={`h-8 px-2.5 text-left transition-colors ${active ? "bg-marker font-semibold text-on-marker" : "text-fg hover:bg-raised"}`}
            >
                {moves[index]}
            </button>
        );
    };

    return (
        <section aria-label="Moves" className="flex flex-col">
            <div
                ref={listRef}
                className={`overflow-y-auto overscroll-contain text-[0.9375rem] ${className}`}
                tabIndex={0}
                onKeyDown={onKeyDown}
                role="group"
                aria-label="Move list, use arrow keys to step through the game"
            >
                {rows.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-subtle">Moves are written here as they are played.</p>
                ) : (
                    <ol>
                        {rows.map((row) => (
                            <li key={row.num} className="grid grid-cols-[3rem_1fr_1fr] border-b border-line/60">
                                <span className="flex h-8 items-center justify-center border-r border-line/60 text-sm text-subtle">{row.num}</span>
                                {cell(row.white)}
                                {row.black !== null && cell(row.black)}
                            </li>
                        ))}
                    </ol>
                )}
            </div>
            {onViewPly && (
                <div className="flex justify-center gap-1 border-t border-line p-1">
                    <Button variant="ghost" size="sm" aria-label="First position" onClick={() => go(0)} disabled={viewPly === 0}>
                        <ChevronFirst size={18} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Previous move" onClick={() => go(viewPly - 1)} disabled={viewPly === 0}>
                        <ChevronLeft size={18} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Next move" onClick={() => go(viewPly + 1)} disabled={viewPly >= moves.length}>
                        <ChevronRight size={18} aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Latest position" onClick={() => go(moves.length)} disabled={viewPly >= moves.length}>
                        <ChevronLast size={18} aria-hidden="true" />
                    </Button>
                </div>
            )}
        </section>
    );
};
