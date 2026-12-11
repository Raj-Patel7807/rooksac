import React from "react";
import { Chessboard } from "react-chessboard";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { piecesFor } from "../board/pieces";
import { BOARD_THEMES, DEFAULT_SETTINGS, PIECE_SETS } from "../../settings";
import type { Appearance, AnimationSpeed, UserSettings } from "../../settings";

export interface SettingsScreenProps {
    settings: UserSettings;
    onUpdateSettings: (settings: UserSettings) => void;
}

const PREVIEW_FEN = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
    return (
        <div className="flex items-center justify-between gap-4 py-2">
            <label htmlFor={id} className="text-sm text-fg">
                {label}
                {hint && <span className="block text-xs text-subtle">{hint}</span>}
            </label>
            <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 shrink-0 accent-accent" />
        </div>
    );
}

function Choice<T extends string>({
    name,
    label,
    value,
    options,
    onChange,
}: {
    name: string;
    label: string;
    value: T;
    options: { id: T; label: string }[];
    onChange: (v: T) => void;
}) {
    return (
        <fieldset className="py-2">
            <legend className="mb-2 text-sm text-fg">{label}</legend>
            <div className="flex flex-wrap gap-1.5">
                {options.map((o) => (
                    <label
                        key={o.id}
                        className={`cursor-pointer rounded-control border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
                            value === o.id ? "border-accent bg-accent/15 text-fg" : "border-line text-muted hover:text-fg"
                        }`}
                    >
                        <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} className="sr-only" />
                        {o.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

/** Display and gameplay preferences, stored in this browser only. */
export const SettingsScreen: React.FC<SettingsScreenProps> = ({ settings, onUpdateSettings }) => {
    const set = <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => onUpdateSettings({ ...settings, [key]: value });
    const theme = BOARD_THEMES.find((t) => t.id === settings.boardTheme) ?? BOARD_THEMES[0];

    return (
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-3 sm:p-4">
            <div>
                <h1 className="font-display text-2xl font-semibold text-fg">Settings</h1>
                <p className="text-sm text-muted">Saved in this browser only. There are no accounts.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_18rem]">
                <div className="flex flex-col gap-4">
                    <Card title="Appearance">
                        <Choice<Appearance>
                            name="appearance"
                            label="Site theme"
                            value={settings.appearance}
                            options={[
                                { id: "dark", label: "Dark" },
                                { id: "light", label: "Light" },
                                { id: "system", label: "Follow system" },
                            ]}
                            onChange={(v) => set("appearance", v)}
                        />
                    </Card>
                    <Card title="Board">
                        <fieldset className="py-2">
                            <legend className="mb-2 text-sm text-fg">Board colours</legend>
                            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                                {BOARD_THEMES.map((t) => (
                                    <label key={t.id} className="flex cursor-pointer flex-col items-center gap-1 text-xs text-muted">
                                        <input
                                            type="radio"
                                            name="board-theme"
                                            value={t.id}
                                            checked={settings.boardTheme === t.id}
                                            onChange={() => set("boardTheme", t.id)}
                                            className="peer sr-only"
                                        />
                                        <span
                                            aria-hidden="true"
                                            className="grid h-10 w-10 grid-cols-2 overflow-hidden rounded-control border-2 border-transparent peer-checked:border-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent"
                                        >
                                            <span style={{ backgroundColor: t.light }} />
                                            <span style={{ backgroundColor: t.dark }} />
                                            <span style={{ backgroundColor: t.dark }} />
                                            <span style={{ backgroundColor: t.light }} />
                                        </span>
                                        {t.label}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                        <Choice
                            name="piece-set"
                            label="Pieces"
                            value={settings.pieceSet}
                            options={PIECE_SETS.map((p) => ({ id: p.id, label: p.label }))}
                            onChange={(v) => set("pieceSet", v)}
                        />
                        <p className="text-xs text-subtle">{PIECE_SETS.find((p) => p.id === settings.pieceSet)?.note}</p>
                        <Toggle id="show-coordinates" label="Show coordinates" checked={settings.showCoordinates} onChange={(v) => set("showCoordinates", v)} />
                        <Toggle id="show-legal" label="Show legal moves" checked={settings.showLegalMoves} onChange={(v) => set("showLegalMoves", v)} />
                        <Toggle id="highlight-last" label="Highlight the last move" checked={settings.highlightLastMove} onChange={(v) => set("highlightLastMove", v)} />
                        <Choice<AnimationSpeed>
                            name="animation"
                            label="Piece animation"
                            value={settings.animation}
                            options={[
                                { id: "normal", label: "Normal" },
                                { id: "fast", label: "Fast" },
                                { id: "off", label: "Off" },
                            ]}
                            onChange={(v) => set("animation", v)}
                        />
                    </Card>
                    <Card title="Gameplay">
                        <Toggle
                            id="premoves"
                            label="Premoves"
                            hint="Queue a move while the engine is thinking. Right-click or Escape cancels it."
                            checked={settings.premoves}
                            onChange={(v) => set("premoves", v)}
                        />
                        <Toggle id="sound" label="Move sounds" checked={settings.soundEnabled} onChange={(v) => set("soundEnabled", v)} />
                    </Card>
                    <div>
                        <Button variant="ghost" size="sm" onClick={() => onUpdateSettings(DEFAULT_SETTINGS)}>
                            Restore defaults
                        </Button>
                    </div>
                </div>
                <div className="md:sticky md:top-20 md:self-start">
                    <Card title="Preview">
                        <div aria-hidden="true" className="pointer-events-none">
                            <Chessboard
                                options={{
                                    id: "settings-preview",
                                    position: PREVIEW_FEN,
                                    pieces: piecesFor(settings.pieceSet),
                                    showNotation: settings.showCoordinates,
                                    allowDragging: false,
                                    darkSquareStyle: { backgroundColor: theme.dark },
                                    lightSquareStyle: { backgroundColor: theme.light },
                                    squareStyles: settings.highlightLastMove
                                        ? { g1: { backgroundColor: "rgba(255, 210, 60, 0.4)" }, f3: { backgroundColor: "rgba(255, 210, 60, 0.4)" } }
                                        : {},
                                }}
                            />
                        </div>
                    </Card>
                </div>
            </div>
        </div>
    );
};
