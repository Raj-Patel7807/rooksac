import React from "react";
import { defaultPieces } from "react-chessboard";
import type { PieceSet } from "../../settings";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { piecesFor } from "./pieces";

export interface PromotionDialogProps {
    isOpen: boolean;
    color: "w" | "b";
    pieceSet?: PieceSet;
    onSelect: (piece: "q" | "r" | "b" | "n") => void;
    onCancel: () => void;
}

const CHOICES = [
    { type: "q", label: "Queen" },
    { type: "r", label: "Rook" },
    { type: "b", label: "Bishop" },
    { type: "n", label: "Knight" },
] as const;

export const PromotionDialog: React.FC<PromotionDialogProps> = ({ isOpen, color, pieceSet = "classic", onSelect, onCancel }) => {
    if (!isOpen) return null;
    const pieces = piecesFor(pieceSet) ?? defaultPieces;
    return (
        <Dialog label="Pawn promotion" onClose={onCancel}>
            <h2 className="mb-4 text-base font-semibold text-fg">Promote pawn to</h2>
            <div className="flex gap-2">
                {CHOICES.map((p) => (
                    <button
                        key={p.type}
                        type="button"
                        onClick={() => onSelect(p.type)}
                        aria-label={`Promote to ${p.label}`}
                        className="h-16 w-16 rounded-control bg-raised p-1.5 transition-colors hover:bg-line"
                    >
                        {pieces[`${color}${p.type.toUpperCase()}`]()}
                    </button>
                ))}
            </div>
            <Button variant="ghost" size="sm" onClick={onCancel} className="mt-4">
                Cancel
            </Button>
        </Dialog>
    );
};
