import React from "react";
import { Chessboard } from "react-chessboard";
import type { PieceDropHandlerArgs } from "react-chessboard";
import type { BoardTheme } from "../../api/types";
import { squareStyles } from "./squareStyles";
import type { BoardHighlights } from "./squareStyles";

export interface BoardProps {
    /** Unique per page: react-chessboard finds squares by element id, so two boards must not share one. */
    id: string;
    fen: string;
    orientation?: "white" | "black";
    theme?: BoardTheme;
    showCoordinates?: boolean;
    /** Colour whose pieces may be dragged, or null to disable dragging. */
    draggableColor?: "w" | "b" | null;
    onPieceDrop?: (from: string, to: string) => boolean;
    onSquareClick?: (square: string) => void;
    highlights?: BoardHighlights;
    /** Arrow for a suggested move, e.g. the engine's best move in analysis. */
    arrow?: { from: string; to: string } | null;
    label: string;
}

const THEMES: Record<BoardTheme, { light: string; dark: string }> = {
    green: { light: "#e9edcc", dark: "#6f8f4e" },
    wood: { light: "#ecd3ad", dark: "#a77b4f" },
    slate: { light: "#dfe4ea", dark: "#7d8fa3" },
};

/** Responsive chessboard: it fills its container's width and stays square. */
export const Board: React.FC<BoardProps> = ({
    id,
    fen,
    orientation = "white",
    theme = "green",
    showCoordinates = true,
    draggableColor = null,
    onPieceDrop,
    onSquareClick,
    highlights = {},
    arrow = null,
    label,
}) => {
    const colors = THEMES[theme] ?? THEMES.green;
    const handleDrop = ({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean =>
        Boolean(targetSquare && onPieceDrop?.(sourceSquare, targetSquare));

    return (
        <div className="w-full aspect-square rounded-md overflow-hidden shadow-lg" role="group" aria-label={label}>
            <Chessboard
                options={{
                    id,
                    position: fen,
                    boardOrientation: orientation,
                    showNotation: showCoordinates,
                    allowDragging: draggableColor !== null,
                    canDragPiece: ({ piece }) => draggableColor !== null && piece.pieceType[0] === draggableColor,
                    onPieceDrop: handleDrop,
                    onSquareClick: onSquareClick ? ({ square }) => onSquareClick(square) : undefined,
                    squareStyles: squareStyles(highlights),
                    darkSquareStyle: { backgroundColor: colors.dark },
                    lightSquareStyle: { backgroundColor: colors.light },
                    arrows: arrow ? [{ startSquare: arrow.from, endSquare: arrow.to, color: "rgba(56, 132, 255, 0.8)" }] : [],
                    allowDrawingArrows: false,
                    animationDurationInMs: 150,
                }}
            />
        </div>
    );
};
