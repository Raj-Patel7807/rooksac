/** User preferences, stored in this browser only (there are no accounts). */

export type Appearance = "dark" | "light" | "system";
export type BoardTheme = "ink" | "green" | "wood" | "blue" | "brown" | "grey" | "dark" | "tournament";
export type PieceSet = "classic" | "geometric" | "glyph";
export type AnimationSpeed = "normal" | "fast" | "off";

export interface UserSettings {
    appearance: Appearance;
    boardTheme: BoardTheme;
    pieceSet: PieceSet;
    showCoordinates: boolean;
    showLegalMoves: boolean;
    highlightLastMove: boolean;
    animation: AnimationSpeed;
    soundEnabled: boolean;
    /** Queue a move while the engine is thinking. */
    premoves: boolean;
}

export const DEFAULT_SETTINGS: UserSettings = {
    appearance: "dark",
    boardTheme: "ink",
    pieceSet: "classic",
    showCoordinates: true,
    showLegalMoves: true,
    highlightLastMove: true,
    animation: "normal",
    soundEnabled: false,
    premoves: true,
};

export const BOARD_THEMES: { id: BoardTheme; label: string; light: string; dark: string }[] = [
    { id: "ink", label: "Ink", light: "#e8ebf5", dark: "#6b7bad" },
    { id: "green", label: "Green", light: "#eceed4", dark: "#6b8a4e" },
    { id: "wood", label: "Classic wood", light: "#ecd3aa", dark: "#a5734a" },
    { id: "blue", label: "Blue", light: "#dfe6ee", dark: "#7491b2" },
    { id: "brown", label: "Brown", light: "#ead6b6", dark: "#9c7050" },
    { id: "grey", label: "Grey", light: "#e3e3e0", dark: "#8d9093" },
    { id: "dark", label: "Dark", light: "#8c909a", dark: "#4b505b" },
    { id: "tournament", label: "Tournament", light: "#f2efe1", dark: "#3e6c4c" },
];

export const PIECE_SETS: { id: PieceSet; label: string; note: string }[] = [
    { id: "classic", label: "Classic", note: "Staunton-style set bundled with react-chessboard" },
    { id: "geometric", label: "Geometric", note: "Original flat RookSac set" },
    { id: "glyph", label: "Glyph", note: "Minimal set drawn from your system's chess font" },
];

export const ANIMATION_MS: Record<AnimationSpeed, number> = { normal: 180, fast: 90, off: 0 };

function pick<T>(value: unknown, allowed: readonly T[], fallback: T): T {
    return allowed.includes(value as T) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

/**
 * Reads stored settings, keeping every valid field and using defaults for the rest, so
 * settings saved by older versions (three board themes, no piece sets) still load.
 */
export function parseSettings(raw: unknown): UserSettings {
    const s = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const theme = s.boardTheme === "slate" ? "grey" : s.boardTheme;
    return {
        appearance: pick(s.appearance, ["dark", "light", "system"] as const, DEFAULT_SETTINGS.appearance),
        boardTheme: pick(theme, BOARD_THEMES.map((t) => t.id), DEFAULT_SETTINGS.boardTheme),
        pieceSet: pick(s.pieceSet, PIECE_SETS.map((p) => p.id), DEFAULT_SETTINGS.pieceSet),
        showCoordinates: bool(s.showCoordinates, DEFAULT_SETTINGS.showCoordinates),
        showLegalMoves: bool(s.showLegalMoves, DEFAULT_SETTINGS.showLegalMoves),
        highlightLastMove: bool(s.highlightLastMove, DEFAULT_SETTINGS.highlightLastMove),
        animation: pick(s.animation, ["normal", "fast", "off"] as const, DEFAULT_SETTINGS.animation),
        soundEnabled: bool(s.soundEnabled, DEFAULT_SETTINGS.soundEnabled),
        premoves: bool(s.premoves, DEFAULT_SETTINGS.premoves),
    };
}
