import React from "react";
import { Card } from "../ui/Card";
import { Choice } from "../ui/Choice";
import { Button } from "../ui/Button";
import { Board } from "../board/Board";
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
                {hint && <span className="block text-sm text-subtle">{hint}</span>}
            </label>
            <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-accent" />
        </div>
    );
}

/** Display and gameplay preferences, stored in this browser only. */
export const SettingsScreen: React.FC<SettingsScreenProps> = ({ settings, onUpdateSettings }) => {
    const set = <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => onUpdateSettings({ ...settings, [key]: value });

    return (
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-5">
            <div>
                <h1 className="font-wide text-3xl text-fg sm:text-4xl">Settings</h1>
                <p className="mt-2 text-muted">Saved in this browser only. There are no accounts.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_20rem]">
                <div className="flex flex-col gap-4">
                    <Card title="Appearance">
                        <Choice<Appearance>
                            legend="Site theme"
                            columns="grid-cols-3"
                            value={settings.appearance}
                            options={[
                                { value: "dark", label: "Dark" },
                                { value: "light", label: "Light" },
                                { value: "system", label: "Follow system" },
                            ]}
                            onSelect={(v) => set("appearance", v)}
                        />
                    </Card>
                    <Card title="Board and pieces" className="space-y-3">
                        <fieldset className="py-2">
                            <legend className="mb-2 text-sm font-medium text-fg">Board colours</legend>
                            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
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
                                            className="grid h-12 w-12 grid-cols-2 overflow-hidden rounded-control border-2 border-transparent peer-checked:border-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent"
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
                            legend="Pieces"
                            columns="grid-cols-3"
                            value={settings.pieceSet}
                            options={PIECE_SETS.map((p) => ({ value: p.id, label: p.label }))}
                            onSelect={(v) => set("pieceSet", v)}
                        />
                        <p className="mb-2 mt-2 text-sm text-subtle">{PIECE_SETS.find((p) => p.id === settings.pieceSet)?.note}</p>
                        <Toggle id="show-coordinates" label="Show coordinates" checked={settings.showCoordinates} onChange={(v) => set("showCoordinates", v)} />
                        <Toggle id="show-legal" label="Show legal moves" checked={settings.showLegalMoves} onChange={(v) => set("showLegalMoves", v)} />
                        <Toggle id="highlight-last" label="Highlight the last move" checked={settings.highlightLastMove} onChange={(v) => set("highlightLastMove", v)} />
                        <Choice<AnimationSpeed>
                            legend="Piece animation"
                            columns="grid-cols-3"
                            value={settings.animation}
                            options={[
                                { value: "normal", label: "Normal" },
                                { value: "fast", label: "Fast" },
                                { value: "off", label: "Off" },
                            ]}
                            onSelect={(v) => set("animation", v)}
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
                            <Board id="settings-preview" label="Board preview" fen={PREVIEW_FEN} look={settings} highlights={{ lastMove: settings.highlightLastMove ? { from: "g1", to: "f3" } : null }} />
                        </div>
                    </Card>
                </div>
            </div>
        </div>
    );
};
