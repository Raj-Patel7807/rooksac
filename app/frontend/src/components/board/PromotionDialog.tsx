import React, { useEffect, useRef } from "react";

export interface PromotionDialogProps {
    isOpen: boolean;
    color: "w" | "b";
    onSelect: (piece: "q" | "r" | "b" | "n") => void;
    onCancel: () => void;
}

export const PromotionDialog: React.FC<PromotionDialogProps> = ({ isOpen, color, onSelect, onCancel }) => {
    const first = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        if (isOpen) first.current?.focus();
    }, [isOpen]);
    if (!isOpen) return null;

    const pieces = [
        { type: "q", label: "Queen", symbol: color === "w" ? "♕" : "♛" },
        { type: "r", label: "Rook", symbol: color === "w" ? "♖" : "♜" },
        { type: "b", label: "Bishop", symbol: color === "w" ? "♗" : "♝" },
        { type: "n", label: "Knight", symbol: color === "w" ? "♘" : "♞" },
    ] as const;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onKeyDown={(e) => e.key === "Escape" && onCancel()}>
            <div role="dialog" aria-modal="true" aria-label="Pawn Promotion" className="rounded-lg border border-stone-700 bg-stone-900 p-5 text-center shadow-xl">
                <h2 className="mb-4 text-base font-semibold text-stone-50">Promote pawn to</h2>
                <div className="flex gap-2">
                    {pieces.map((p, i) => (
                        <button
                            key={p.type}
                            ref={i === 0 ? first : undefined}
                            type="button"
                            onClick={() => onSelect(p.type)}
                            aria-label={`Promote to ${p.label}`}
                            className="h-16 w-16 rounded-md border border-stone-700 bg-stone-800 text-4xl text-stone-50 hover:border-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                        >
                            {p.symbol}
                        </button>
                    ))}
                </div>
                <button type="button" onClick={onCancel} className="mt-4 text-sm text-stone-400 underline hover:text-stone-200">
                    Cancel
                </button>
            </div>
        </div>
    );
};
