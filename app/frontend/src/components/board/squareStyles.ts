import type React from "react";

export interface BoardHighlights {
    lastMove?: { from: string; to: string } | null;
    checkSquare?: string | null;
    selected?: string | null;
    /** Legal destinations of the selected piece; occupied squares are drawn as capture rings. */
    targets?: { square: string; capture: boolean }[];
}

export function squareStyles(h: BoardHighlights): Record<string, React.CSSProperties> {
    const styles: Record<string, React.CSSProperties> = {};
    if (h.lastMove) {
        styles[h.lastMove.from] = { backgroundColor: "rgba(246, 214, 92, 0.45)" };
        styles[h.lastMove.to] = { backgroundColor: "rgba(246, 214, 92, 0.6)" };
    }
    if (h.selected) styles[h.selected] = { backgroundColor: "rgba(92, 170, 246, 0.55)" };
    for (const t of h.targets ?? []) {
        styles[t.square] = {
            ...styles[t.square],
            backgroundImage: t.capture
                ? "radial-gradient(circle, transparent 62%, rgba(20, 20, 20, 0.35) 64%)"
                : "radial-gradient(circle, rgba(20, 20, 20, 0.3) 22%, transparent 24%)",
        };
    }
    if (h.checkSquare) {
        styles[h.checkSquare] = {
            ...styles[h.checkSquare],
            backgroundImage: "radial-gradient(circle, rgba(230, 50, 50, 0.85) 25%, rgba(230, 50, 50, 0) 75%)",
        };
    }
    return styles;
}
