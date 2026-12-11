import type React from "react";
import { markColor } from "../../game/annotations";
import type { SquareMark } from "../../game/annotations";

export interface BoardHighlights {
    lastMove?: { from: string; to: string } | null;
    checkSquare?: string | null;
    selected?: string | null;
    /** Legal destinations of the selected piece; occupied squares are drawn as capture rings. */
    targets?: { square: string; capture: boolean }[];
    /** A queued premove, drawn in its own colour. */
    premove?: { from: string; to: string } | null;
    /** Squares marked by the user (right click). */
    marks?: SquareMark[];
}

const PREMOVE = "rgba(126, 92, 214, 0.55)";

export function squareStyles(h: BoardHighlights): Record<string, React.CSSProperties> {
    const styles: Record<string, React.CSSProperties> = {};
    const add = (square: string, style: React.CSSProperties) => {
        styles[square] = { ...styles[square], ...style };
    };
    if (h.lastMove) {
        add(h.lastMove.from, { backgroundColor: "rgba(246, 214, 92, 0.42)" });
        add(h.lastMove.to, { backgroundColor: "rgba(246, 214, 92, 0.58)" });
    }
    for (const mark of h.marks ?? []) add(mark.square, { backgroundColor: markColor(mark.color).square });
    if (h.premove) {
        add(h.premove.from, { backgroundColor: PREMOVE });
        add(h.premove.to, { backgroundColor: PREMOVE });
    }
    if (h.selected) add(h.selected, { backgroundColor: "rgba(92, 170, 246, 0.55)" });
    for (const t of h.targets ?? []) {
        add(t.square, {
            backgroundImage: t.capture
                ? "radial-gradient(circle, transparent 62%, rgba(20, 20, 20, 0.35) 64%)"
                : "radial-gradient(circle, rgba(20, 20, 20, 0.3) 22%, transparent 24%)",
        });
    }
    if (h.checkSquare) {
        add(h.checkSquare, {
            backgroundImage: "radial-gradient(circle, rgba(230, 50, 50, 0.85) 25%, rgba(230, 50, 50, 0) 75%)",
        });
    }
    return styles;
}
