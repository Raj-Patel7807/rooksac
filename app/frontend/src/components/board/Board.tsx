import React, { useMemo, useRef, useState } from "react";
import { Chessboard } from "react-chessboard";
import type { PieceDropHandlerArgs } from "react-chessboard";
import { ANIMATION_MS, BOARD_THEMES } from "../../settings";
import type { AnimationSpeed, BoardTheme, PieceSet } from "../../settings";
import { colorForModifiers, markColor, toggleArrow, toggleSquare } from "../../game/annotations";
import type { Annotations, MarkColor } from "../../game/annotations";
import { piecesFor } from "./pieces";
import { squareStyles } from "./squareStyles";
import type { BoardHighlights } from "./squareStyles";

/** How the board looks; comes from the user's settings. */
export interface BoardLook {
    boardTheme: BoardTheme;
    highlightLastMove: boolean;
    showLegalMoves: boolean;
    pieceSet: PieceSet;
    showCoordinates: boolean;
    animation: AnimationSpeed;
}

export interface BoardArrow {
    from: string;
    to: string;
    /** CSS colour. */
    color: string;
}

export interface BoardProps {
    /** Unique per page: react-chessboard finds squares by element id, so two boards must not share one. */
    id: string;
    label: string;
    fen: string;
    orientation?: "white" | "black";
    look: BoardLook;
    /** Whether the piece of `color` on `square` may be dragged. */
    canDrag?: (color: "w" | "b", square: string) => boolean;
    onPieceDrop?: (from: string, to: string) => boolean;
    onSquareClick?: (square: string) => void;
    highlights?: BoardHighlights;
    /** User annotations; drawing is enabled when onAnnotationsChange is given. */
    annotations?: Annotations;
    onAnnotationsChange?: (next: Annotations) => void;
    /** Left clicks clear the annotations (as in live play). */
    clearAnnotationsOnLeftClick?: boolean;
    /** Called on a right click before annotating; return true to consume it (e.g. to cancel a premove). */
    onRightClick?: () => boolean;
    /** Touch alternative to the right button: taps annotate in this colour instead of moving. */
    annotateColor?: MarkColor | null;
    /** Arrows that are not user annotations, such as the engine's best move. */
    extraArrows?: BoardArrow[];
}

/** Responsive chessboard: it fills its container's width and stays square. */
export const Board: React.FC<BoardProps> = ({
    id,
    label,
    fen,
    orientation = "white",
    look,
    canDrag,
    onPieceDrop,
    onSquareClick,
    highlights = {},
    annotations,
    onAnnotationsChange,
    clearAnnotationsOnLeftClick = false,
    onRightClick,
    annotateColor = null,
    extraArrows = [],
}) => {
    const theme = BOARD_THEMES.find((t) => t.id === look.boardTheme) ?? BOARD_THEMES[0];
    const pieces = useMemo(() => piecesFor(look.pieceSet), [look.pieceSet]);
    const rightStart = useRef<{ square: string; color: MarkColor } | null>(null);
    const [tapStart, setTapStart] = useState<string | null>(null);

    const annotate = onAnnotationsChange && annotations ? { annotations, change: onAnnotationsChange } : null;

    const mark = (from: string, to: string, color: MarkColor) => {
        if (!annotate) return;
        annotate.change(from === to ? toggleSquare(annotate.annotations, from, color) : toggleArrow(annotate.annotations, from, to, color));
    };

    const handleClick = (square: string) => {
        if (annotate && annotateColor) {
            if (tapStart === null) {
                setTapStart(square);
            } else {
                mark(tapStart, square, annotateColor);
                setTapStart(null);
            }
            return;
        }
        onSquareClick?.(square);
    };

    const handleDrop = ({ sourceSquare, targetSquare }: PieceDropHandlerArgs): boolean =>
        Boolean(targetSquare && onPieceDrop?.(sourceSquare, targetSquare));

    const arrows = [
        ...(annotate?.annotations.arrows ?? []).map((a) => ({ startSquare: a.from, endSquare: a.to, color: markColor(a.color).arrow })),
        ...extraArrows.map((a) => ({ startSquare: a.from, endSquare: a.to, color: a.color })),
    ];
    const styles = squareStyles({
        ...highlights,
        marks: annotate?.annotations.squares ?? [],
        selected: tapStart ?? highlights.selected,
    });

    return (
        <div
            className="aspect-square w-full overflow-hidden rounded-sm shadow-board"
            role="group"
            aria-label={label}
            data-annotating={annotateColor ? "true" : undefined}
        >
            <Chessboard
                options={{
                    id,
                    position: fen,
                    boardOrientation: orientation,
                    pieces,
                    showNotation: look.showCoordinates,
                    showAnimations: look.animation !== "off",
                    animationDurationInMs: ANIMATION_MS[look.animation],
                    allowDragging: Boolean(canDrag) && !annotateColor,
                    canDragPiece: ({ piece, square }) => Boolean(canDrag && square && canDrag(piece.pieceType[0] as "w" | "b", square)),
                    onPieceDrop: handleDrop,
                    onSquareClick: ({ square }) => handleClick(square),
                    onSquareMouseDown: ({ square }, e) => {
                        if (e.button === 2) {
                            rightStart.current = { square, color: colorForModifiers(e) };
                        } else if (e.button === 0 && clearAnnotationsOnLeftClick && annotate && !annotateColor) {
                            if (annotate.annotations.arrows.length || annotate.annotations.squares.length) {
                                annotate.change({ arrows: [], squares: [] });
                            }
                        }
                    },
                    onSquareMouseUp: ({ square }, e) => {
                        if (e.button !== 2) return;
                        const start = rightStart.current;
                        rightStart.current = null;
                        if (onRightClick?.()) return;
                        if (start) mark(start.square, square, start.color);
                    },
                    squareStyles: styles,
                    darkSquareStyle: { backgroundColor: theme.dark },
                    lightSquareStyle: { backgroundColor: theme.light },
                    darkSquareNotationStyle: { color: theme.light },
                    lightSquareNotationStyle: { color: theme.dark },
                    arrows,
                    allowDrawingArrows: false,
                }}
            />
        </div>
    );
};
