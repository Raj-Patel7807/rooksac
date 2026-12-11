/**
 * Board annotations: coloured arrows and highlighted squares drawn with the right mouse
 * button (or by tapping in annotate mode). Repeating the same mark removes it; the same
 * mark in another colour replaces it. Pure functions, so they are easy to test.
 */

export type MarkColor = "amber" | "red" | "blue" | "green";

export interface ArrowMark {
    from: string;
    to: string;
    color: MarkColor;
}

export interface SquareMark {
    square: string;
    color: MarkColor;
}

export interface Annotations {
    arrows: ArrowMark[];
    squares: SquareMark[];
}

export const NO_ANNOTATIONS: Annotations = { arrows: [], squares: [] };

export const MARK_COLORS: { id: MarkColor; label: string; key: string; arrow: string; square: string }[] = [
    { id: "amber", label: "Amber", key: "no modifier", arrow: "rgba(226, 165, 48, 0.85)", square: "rgba(226, 165, 48, 0.55)" },
    { id: "red", label: "Red", key: "Shift", arrow: "rgba(214, 64, 56, 0.85)", square: "rgba(214, 64, 56, 0.5)" },
    { id: "blue", label: "Blue", key: "Ctrl", arrow: "rgba(52, 120, 230, 0.85)", square: "rgba(52, 120, 230, 0.5)" },
    { id: "green", label: "Green", key: "Alt", arrow: "rgba(40, 150, 80, 0.85)", square: "rgba(40, 150, 80, 0.5)" },
];

export function markColor(id: MarkColor) {
    return MARK_COLORS.find((c) => c.id === id) ?? MARK_COLORS[0];
}

/** Colour chosen by the modifier keys held while drawing. */
export function colorForModifiers(e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): MarkColor {
    if (e.shiftKey) return "red";
    if (e.ctrlKey || e.metaKey) return "blue";
    if (e.altKey) return "green";
    return "amber";
}

export function toggleArrow(a: Annotations, from: string, to: string, color: MarkColor): Annotations {
    if (from === to) return a;
    const existing = a.arrows.find((m) => m.from === from && m.to === to);
    const others = a.arrows.filter((m) => m !== existing);
    return { ...a, arrows: existing?.color === color ? others : [...others, { from, to, color }] };
}

export function toggleSquare(a: Annotations, square: string, color: MarkColor): Annotations {
    const existing = a.squares.find((m) => m.square === square);
    const others = a.squares.filter((m) => m !== existing);
    return { ...a, squares: existing?.color === color ? others : [...others, { square, color }] };
}

export function isEmpty(a: Annotations): boolean {
    return a.arrows.length === 0 && a.squares.length === 0;
}
