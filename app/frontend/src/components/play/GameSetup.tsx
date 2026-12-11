import React, { useState } from "react";
import { DEFAULT_ENGINE_OPTIONS, ENGINE_LEVELS, optionsProblem, parseEngineOptions } from "../../game/engine";
import type { EngineOptions } from "../../game/engine";
import { parseStartPosition } from "../../game/rules";
import type { StartPosition } from "../../game/rules";
import { TIME_PRESETS, presetLabel } from "../../game/timeControls";
import type { GameMode } from "../../game/usePlayGame";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { EngineOptionsPicker } from "../engine/EngineOptionsPicker";

export interface SetupChoice {
    mode: GameMode;
    side: "w" | "b" | "random";
    level: number;
    /** Preset id, or "none" for an untimed game. */
    timeControlId: string;
    engine: EngineOptions;
}

export const DEFAULT_SETUP: Omit<SetupChoice, "level"> = { mode: "engine", side: "w", timeControlId: "none", engine: DEFAULT_ENGINE_OPTIONS };

/** Reads a stored setup; fields from older versions are kept and missing ones defaulted. */
export function parseSetupChoice(raw: unknown, defaultLevel: number): SetupChoice | null {
    const s = raw as Partial<SetupChoice> | null;
    if (typeof s !== "object" || s === null) return null;
    if ((s.mode !== "engine" && s.mode !== "local") || !["w", "b", "random"].includes(s.side as string)) return null;
    return {
        mode: s.mode,
        side: s.side as SetupChoice["side"],
        level: ENGINE_LEVELS.some((l) => l.level === s.level) ? (s.level as number) : defaultLevel,
        timeControlId: s.timeControlId === "none" || TIME_PRESETS.some((p) => p.id === s.timeControlId) ? (s.timeControlId as string) : "none",
        engine: parseEngineOptions(s.engine),
    };
}

export interface GameSetupProps {
    value: SetupChoice;
    onChange: (value: SetupChoice) => void;
    onStart: (start: StartPosition | null) => void;
}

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
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">{legend}</legend>
            <div className={`grid gap-1.5 ${columns}`} role="radiogroup" aria-label={legend}>
                {options.map((o) => (
                    <button
                        key={String(o.value)}
                        type="button"
                        role="radio"
                        aria-checked={o.value === value}
                        onClick={() => onSelect(o.value)}
                        className={`rounded-control border px-2 py-1.5 text-sm transition-colors ${
                            o.value === value ? "border-accent bg-accent/10 text-fg" : "border-line bg-bg text-muted hover:border-subtle"
                        }`}
                    >
                        <span className="block">{o.label}</span>
                        {o.hint && <span className="block text-[11px] text-subtle">{o.hint}</span>}
                    </button>
                ))}
            </div>
        </fieldset>
    );
}

/** New-game options. Only choices the engine and backend actually support are offered. */
export const GameSetup: React.FC<GameSetupProps> = ({ value, onChange, onStart }) => {
    const { health } = useEngineStatus();
    const [startText, setStartText] = useState("");
    const [startError, setStartError] = useState<string | null>(null);
    const set = <K extends keyof SetupChoice>(key: K, v: SetupChoice[K]) => onChange({ ...value, [key]: v });
    const problem = value.mode === "engine" ? optionsProblem(value.engine, health) : null;

    const start = () => {
        if (!startText.trim()) {
            onStart(null);
            return;
        }
        const parsed = parseStartPosition(startText);
        if ("error" in parsed) {
            setStartError(parsed.error);
            return;
        }
        setStartError(null);
        onStart(parsed);
    };

    return (
        <section aria-labelledby="setup-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-card">
            <h2 id="setup-title" className="font-display text-base font-semibold text-fg">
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
                    <p className="-mt-2 text-xs text-subtle">
                        Level sets the search depth ({ENGINE_LEVELS.map((l) => l.depth).join(", ")} plies). Levels are not rating estimates.
                    </p>
                    <EngineOptionsPicker idPrefix="setup" value={value.engine} onChange={(engine) => set("engine", engine)} />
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
            <details className="group text-sm">
                <summary className="cursor-pointer text-muted hover:text-fg">Start from a position (FEN or PGN)</summary>
                <label htmlFor="start-position" className="sr-only">
                    Starting FEN or PGN
                </label>
                <textarea
                    id="start-position"
                    rows={3}
                    value={startText}
                    onChange={(e) => setStartText(e.target.value)}
                    placeholder="Leave empty for the standard start"
                    className="mt-2 w-full rounded-control border border-line bg-bg p-2 font-mono text-xs text-fg"
                />
                {startError && (
                    <p role="alert" className="text-xs text-danger">
                        {startError}
                    </p>
                )}
            </details>
            {problem && (
                <p role="alert" className="text-sm text-danger">
                    {problem}
                </p>
            )}
            <button
                type="button"
                onClick={start}
                disabled={problem !== null}
                className="h-11 rounded-control bg-accent text-sm font-semibold text-on-accent transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
            >
                Start game
            </button>
        </section>
    );
};
