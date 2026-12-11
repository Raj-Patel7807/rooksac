import React from "react";
import { Cpu, User } from "lucide-react";
import type { PieceSymbol } from "chess.js";
import { formatClock } from "../../game/clock";

const SYMBOLS: Record<"w" | "b", Record<Exclude<PieceSymbol, "k">, string>> = {
    w: { q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
    b: { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};

export interface PlayerHeaderProps {
    name: string;
    isEngine?: boolean;
    /** Remaining time, or null in untimed games. */
    timeMs: number | null;
    isActive: boolean;
    /** Opponent pieces this player has captured. */
    captured?: PieceSymbol[];
    capturedColor?: "w" | "b";
    /** Material lead in pawns, shown when positive. */
    advantage?: number;
}

export const PlayerHeader: React.FC<PlayerHeaderProps> = ({
    name,
    isEngine = false,
    timeMs,
    isActive,
    captured = [],
    capturedColor = "b",
    advantage = 0,
}) => {
    const low = timeMs !== null && timeMs < 10_000;
    return (
        <div className="flex w-full items-center justify-between gap-3 py-1.5">
            <div className="flex min-w-0 items-center gap-2.5">
                <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-stone-800 text-stone-300"
                >
                    {isEngine ? <Cpu size={16} /> : <User size={16} />}
                </span>
                <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-stone-100">{name}</div>
                    <div className="h-4 text-sm leading-4 text-stone-400" aria-label={`Captured: ${captured.length} pieces`}>
                        {captured.map((p) => SYMBOLS[capturedColor][p as Exclude<PieceSymbol, "k">]).join("")}
                        {advantage > 0 && <span className="ml-1 text-xs text-stone-300">+{advantage}</span>}
                    </div>
                </div>
            </div>
            {timeMs !== null && (
                <div
                    role="timer"
                    aria-label={`${name} clock`}
                    className={`min-w-[5.5rem] rounded-md px-3 py-1.5 text-right font-mono text-lg font-semibold tabular-nums ${
                        isActive
                            ? low
                                ? "bg-red-700 text-white"
                                : "bg-stone-100 text-stone-950"
                            : "bg-stone-800 text-stone-400"
                    }`}
                >
                    {formatClock(timeMs)}
                </div>
            )}
        </div>
    );
};
