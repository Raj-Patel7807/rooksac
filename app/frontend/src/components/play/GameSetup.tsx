import React, { useState } from "react";
import { DEFAULT_ENGINE_OPTIONS, ENGINE_LEVELS, levelDepth, optionsProblem, parseEngineOptions } from "../../game/engine";
import type { EngineOptions } from "../../game/engine";
import { parseStartPosition } from "../../game/rules";
import type { StartPosition } from "../../game/rules";
import { TIME_PRESETS, presetLabel } from "../../game/timeControls";
import type { GameMode } from "../../game/usePlayGame";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { EngineOptionsPicker } from "../engine/EngineOptionsPicker";
import { Button } from "../ui/Button";
import { Choice } from "../ui/Choice";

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
    /** Returns to the game on the board; absent before the first game. */
    onBack?: () => void;
}

/** New-game options. Only choices the engine and backend actually support are offered. */
export const GameSetup: React.FC<GameSetupProps> = ({ value, onChange, onStart, onBack }) => {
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
        <section aria-labelledby="setup-title" className="flex flex-col gap-5 rounded-panel border border-line bg-surface p-5 shadow-panel">
            <h2 id="setup-title" className="font-wide text-2xl text-fg">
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
                    <p className="-mt-3 text-sm text-subtle">
                        Level {value.level} looks {levelDepth(value.level)} {levelDepth(value.level) === 1 ? "half-move" : "half-moves"} ahead. Levels are not ratings.
                    </p>
                    <EngineOptionsPicker idPrefix="setup" value={value.engine} onChange={(engine) => set("engine", engine)} />
                </>
            )}
            <Choice
                legend="Time control"
                columns="grid-cols-3"
                value={value.timeControlId}
                onSelect={(v) => set("timeControlId", v)}
                options={[
                    { value: "none", label: "None", hint: "untimed" },
                    ...TIME_PRESETS.map((p) => ({ value: p.id, label: presetLabel(p), hint: p.category })),
                ]}
            />
            <details className="group text-sm">
                <summary className="font-medium text-muted hover:text-fg">Start from a position (FEN or PGN)</summary>
                <label htmlFor="start-position" className="sr-only">
                    Starting FEN or PGN
                </label>
                <textarea
                    id="start-position"
                    rows={3}
                    value={startText}
                    onChange={(e) => setStartText(e.target.value)}
                    placeholder="Leave empty for the standard start"
                    className="mt-2 w-full rounded-control border border-line bg-bg p-2.5 text-sm text-fg"
                />
                {startError && (
                    <p role="alert" className="mt-1 text-sm text-danger">
                        {startError}
                    </p>
                )}
            </details>
            {problem && (
                <p role="alert" className="text-sm text-danger">
                    {problem}
                </p>
            )}
            <Button variant="primary" size="lg" onClick={start} disabled={problem !== null}>
                Start game
            </Button>
            {onBack && (
                <Button variant="ghost" onClick={onBack} className="-mt-2">
                    Back to the game
                </Button>
            )}
        </section>
    );
};
