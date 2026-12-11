import React from "react";
import { ENGINE_LEVELS } from "../../game/engine";
import { TIME_PRESETS, presetLabel } from "../../game/timeControls";
import type { GameMode } from "../../game/usePlayGame";

export interface SetupChoice {
    mode: GameMode;
    side: "w" | "b" | "random";
    level: number;
    /** Preset id, or "none" for an untimed game. */
    timeControlId: string;
}

export interface GameSetupProps {
    value: SetupChoice;
    onChange: (value: SetupChoice) => void;
    onStart: () => void;
}

const optionClass = (selected: boolean) =>
    `rounded-md border px-2 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
        selected
            ? "border-amber-400 bg-amber-400/10 text-stone-50"
            : "border-stone-700 bg-stone-950 text-stone-300 hover:border-stone-500"
    }`;

function Choice<T extends string | number>({
    legend,
    options,
    value,
    onSelect,
    columns,
}: {
    legend: string;
    options: { value: T; label: string; hint?: string }[];
    value: T;
    onSelect: (v: T) => void;
    columns: string;
}) {
    return (
        <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-stone-400">{legend}</legend>
            <div className={`grid gap-1.5 ${columns}`} role="radiogroup" aria-label={legend}>
                {options.map((o) => (
                    <button
                        key={String(o.value)}
                        type="button"
                        role="radio"
                        aria-checked={o.value === value}
                        onClick={() => onSelect(o.value)}
                        className={optionClass(o.value === value)}
                    >
                        <span className="block">{o.label}</span>
                        {o.hint && <span className="block text-[11px] text-stone-500">{o.hint}</span>}
                    </button>
                ))}
            </div>
        </fieldset>
    );
}

/** New-game options. Only choices the engine and backend actually support are offered. */
export const GameSetup: React.FC<GameSetupProps> = ({ value, onChange, onStart }) => {
    const set = <K extends keyof SetupChoice>(key: K, v: SetupChoice[K]) => onChange({ ...value, [key]: v });
    return (
        <section aria-labelledby="setup-title" className="flex flex-col gap-4 rounded-lg border border-stone-800 bg-stone-900 p-4">
            <h2 id="setup-title" className="text-base font-semibold text-stone-50">
                New game
            </h2>
            <Choice
                legend="Opponent"
                columns="grid-cols-2"
                value={value.mode}
                onSelect={(v) => set("mode", v)}
                options={[
                    { value: "engine", label: "RookSac engine" },
                    { value: "local", label: "Two players", hint: "same device" },
                ]}
            />
            {value.mode === "engine" && (
                <>
                    <Choice
                        legend="Play as"
                        columns="grid-cols-3"
                        value={value.side}
                        onSelect={(v) => set("side", v)}
                        options={[
                            { value: "w", label: "White" },
                            { value: "random", label: "Random" },
                            { value: "b", label: "Black" },
                        ]}
                    />
                    <Choice
                        legend="Engine level"
                        columns="grid-cols-6"
                        value={value.level}
                        onSelect={(v) => set("level", v)}
                        options={ENGINE_LEVELS.map((l) => ({ value: l.level, label: String(l.level) }))}
                    />
                    <p className="-mt-2 text-xs text-stone-500">
                        Level sets the search depth ({ENGINE_LEVELS.map((l) => l.depth).join(", ")} plies). Levels are not rating estimates.
                    </p>
                </>
            )}
            <Choice
                legend="Time control"
                columns="grid-cols-3 sm:grid-cols-5"
                value={value.timeControlId}
                onSelect={(v) => set("timeControlId", v)}
                options={[
                    { value: "none", label: "None", hint: "untimed" },
                    ...TIME_PRESETS.map((p) => ({ value: p.id, label: presetLabel(p), hint: p.category })),
                ]}
            />
            <button
                type="button"
                onClick={onStart}
                className="h-11 rounded-md bg-amber-400 text-sm font-semibold text-stone-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
            >
                Start game
            </button>
        </section>
    );
};
