import React from "react";
import type { BoardTheme, UserSettings } from "../../api/types";
import { Card } from "../ui/Card";

export interface SettingsScreenProps {
    settings: UserSettings;
    onUpdateSettings: (settings: UserSettings) => void;
}

const THEMES: { value: BoardTheme; label: string }[] = [
    { value: "green", label: "Green" },
    { value: "wood", label: "Wood" },
    { value: "slate", label: "Slate" },
];

function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
    return (
        <div className="flex items-center justify-between py-2">
            <label htmlFor={id} className="text-sm text-stone-200">
                {label}
            </label>
            <input
                id={id}
                type="checkbox"
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
                className="h-4 w-4 accent-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            />
        </div>
    );
}

/** Display preferences. They are stored in this browser only. */
export const SettingsScreen: React.FC<SettingsScreenProps> = ({ settings, onUpdateSettings }) => {
    const set = <K extends keyof UserSettings>(key: K, value: UserSettings[K]) => onUpdateSettings({ ...settings, [key]: value });
    return (
        <div className="mx-auto flex max-w-xl flex-col gap-4 p-3 sm:p-4">
            <Card title="Board">
                <div className="flex items-center justify-between py-2">
                    <label htmlFor="board-theme" className="text-sm text-stone-200">
                        Board colours
                    </label>
                    <select
                        id="board-theme"
                        value={settings.boardTheme}
                        onChange={(e) => set("boardTheme", e.target.value as BoardTheme)}
                        className="h-9 rounded-md border border-stone-700 bg-stone-950 px-2 text-sm text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                    >
                        {THEMES.map((t) => (
                            <option key={t.value} value={t.value}>
                                {t.label}
                            </option>
                        ))}
                    </select>
                </div>
                <Toggle id="show-coordinates" label="Show coordinates" checked={settings.showCoordinates} onChange={(v) => set("showCoordinates", v)} />
                <Toggle id="show-legal" label="Show legal moves" checked={settings.showLegalMoves} onChange={(v) => set("showLegalMoves", v)} />
            </Card>
            <Card title="Sound">
                <Toggle id="sound" label="Move sounds" checked={settings.soundEnabled} onChange={(v) => set("soundEnabled", v)} />
            </Card>
            <p className="text-xs text-stone-500">Settings and saved games are stored in this browser only.</p>
        </div>
    );
};
