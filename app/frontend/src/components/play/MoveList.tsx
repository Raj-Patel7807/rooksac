import React, { useEffect, useRef } from "react";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../ui/Button";

export interface MoveListProps {
    moves: string[];
    /** Ply currently shown on the board: 0 is the start position, moves.length the latest. */
    viewPly?: number;
    onViewPly?: (ply: number) => void;
}

/** SAN move list with move navigation. Arrow keys work while the list has focus. */
export const MoveList: React.FC<MoveListProps> = ({ moves, viewPly = moves.length, onViewPly }) => {
    const activeRef = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        activeRef.current?.scrollIntoView?.({ block: "nearest" });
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
                className={`rounded px-1.5 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                    active ? "bg-stone-700 font-semibold text-stone-50" : "text-stone-300 hover:bg-stone-800"
                }`}
            >
                {moves[index]}
            </button>
        );
    };

    return (
        <section aria-label="Moves" className="flex flex-col rounded-lg border border-stone-800 bg-stone-900">
            <div
                className="h-48 overflow-y-auto p-2 font-mono text-sm lg:h-64"
                tabIndex={0}
                onKeyDown={onKeyDown}
                aria-label="Move list, use arrow keys to step through the game"
            >
                {rows.length === 0 ? (
                    <p className="py-6 text-center text-sm text-stone-500">No moves yet</p>
                ) : (
                    <ol className="grid grid-cols-[2.5rem_1fr_1fr] gap-y-0.5">
                        {rows.map((row) => (
                            <li key={row.num} className="contents">
                                <span className="py-0.5 text-stone-500">{row.num}.</span>
                                {cell(row.white)}
                                {row.black !== null ? cell(row.black) : <span />}
                            </li>
                        ))}
                    </ol>
                )}
            </div>
            {onViewPly && (
                <div className="flex justify-center gap-1 border-t border-stone-800 p-1.5">
                    <Button variant="ghost" size="sm" aria-label="First position" onClick={() => go(0)} disabled={viewPly === 0}>
                        <ChevronFirst size={16} />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Previous move" onClick={() => go(viewPly - 1)} disabled={viewPly === 0}>
                        <ChevronLeft size={16} />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Next move" onClick={() => go(viewPly + 1)} disabled={viewPly >= moves.length}>
                        <ChevronRight size={16} />
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Latest position" onClick={() => go(moves.length)} disabled={viewPly >= moves.length}>
                        <ChevronLast size={16} />
                    </Button>
                </div>
            )}
        </section>
    );
};
