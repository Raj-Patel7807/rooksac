import React from "react";
import { User } from "lucide-react";
import type { PieceSymbol } from "chess.js";
import { formatClock } from "../../game/clock";
import { LogoMark } from "../brand/Logo";

const SYMBOLS: Record<"w" | "b", Record<Exclude<PieceSymbol, "k">, string>> = {
    w: { q: "♕", r: "♖", b: "♗", n: "♘", p: "♙" },
    b: { q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" },
};

export interface PlayerHeaderProps {
    name: string;
    /** Short state shown beside the name, e.g. "thinking". */
    note?: string;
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
    note,
    isEngine = false,
    timeMs,
    isActive,
    captured = [],
    capturedColor = "b",
    advantage = 0,
}) => {
    const low = timeMs !== null && timeMs < 10_000;
    return (
        <div className="flex h-12 w-full items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-raised text-muted">
                    {isEngine ? <LogoMark size={22} /> : <User size={18} />}
                </span>
                <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                        <span className="truncate font-semibold text-fg">{name}</span>
                        {note && <span className="shrink-0 animate-pulse text-sm text-accent">{note}</span>}
                    </div>
                    {captured.length > 0 && (
                        <div className="h-5 text-base leading-5 text-muted" role="img" aria-label={`Captured: ${captured.length} pieces`}>
                            {captured.map((p) => SYMBOLS[capturedColor][p as Exclude<PieceSymbol, "k">]).join("")}
                            {advantage > 0 && <span className="ml-1.5 text-sm font-medium text-fg">+{advantage}</span>}
                        </div>
                    )}
                </div>
            </div>
            {timeMs !== null && (
                <div
                    role="timer"
                    aria-label={`${name} clock`}
                    className={`font-wide min-w-24 rounded-control px-3 py-1 text-right text-2xl transition-colors ${
                        isActive ? (low ? "bg-danger text-bg" : "bg-marker text-on-marker") : "bg-raised text-muted"
                    }`}
                >
                    {formatClock(timeMs)}
                </div>
            )}
        </div>
    );
};
