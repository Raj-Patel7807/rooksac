import React from "react";
import type { EvalMode } from "../../api/types";
import { EVAL_MODE_INFO } from "../../game/engine";
import type { EngineOptions } from "../../game/engine";
import { useEngineStatus } from "../../hooks/useEngineStatus";

export interface EngineOptionsPickerProps {
    value: EngineOptions;
    onChange: (value: EngineOptions) => void;
    /** Prefix for element ids, so two pickers can share a page. */
    idPrefix: string;
}

const MODES: EvalMode[] = ["Classical", "Neural", "Hybrid"];

/**
 * Evaluation mode, Hybrid weight and policy ordering. Modes the server cannot serve are
 * disabled with the reason, so the choice shown is always one the engine will really use.
 */
export const EngineOptionsPicker: React.FC<EngineOptionsPickerProps> = ({ value, onChange, idPrefix }) => {
    const { health } = useEngineStatus();
    const modelReady = Boolean(health?.model_ready);
    const set = <K extends keyof EngineOptions>(key: K, v: EngineOptions[K]) => onChange({ ...value, [key]: v });

    return (
        <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">Evaluation</legend>
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Evaluation">
                {MODES.map((mode) => {
                    const disabled = mode !== "Classical" && !modelReady;
                    const selected = value.evalMode === mode;
                    return (
                        <button
                            key={mode}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={disabled}
                            onClick={() => set("evalMode", mode)}
                            title={disabled ? "Needs a neural model on the server" : EVAL_MODE_INFO[mode].summary}
                            className={`rounded-control border px-2 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                                selected ? "border-accent bg-accent/10 text-fg" : "border-line bg-bg text-muted hover:border-subtle"
                            }`}
                        >
                            {EVAL_MODE_INFO[mode].label}
                        </button>
                    );
                })}
            </div>
            <p className="text-xs text-subtle">{EVAL_MODE_INFO[value.evalMode].summary}</p>

            {value.evalMode === "Hybrid" && (
                <label htmlFor={`${idPrefix}-weight`} className="flex items-center gap-3 text-sm text-muted">
                    <span className="shrink-0">Neural share</span>
                    <input
                        id={`${idPrefix}-weight`}
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={value.neuralWeight}
                        onChange={(e) => set("neuralWeight", Number(e.target.value))}
                        className="w-full accent-[var(--rs-accent)]"
                    />
                    <span className="w-10 text-right font-mono text-fg">{value.neuralWeight}%</span>
                </label>
            )}

            <label htmlFor={`${idPrefix}-policy`} className={`flex items-center justify-between gap-3 text-sm ${modelReady ? "text-muted" : "text-subtle"}`}>
                <span>
                    Policy move ordering
                    <span className="block text-xs text-subtle">The network suggests which moves to search first.</span>
                </span>
                <input
                    id={`${idPrefix}-policy`}
                    type="checkbox"
                    checked={value.usePolicy}
                    disabled={!modelReady}
                    onChange={(e) => set("usePolicy", e.target.checked)}
                    className="h-4 w-4 accent-[var(--rs-accent)]"
                />
            </label>

            {!modelReady && (
                <p className="rounded-control border border-line bg-raised px-2.5 py-2 text-xs text-muted">
                    {health
                        ? `No neural model is loaded on the server${health.model_error ? ` (${health.model_error})` : ""}, so only Classical evaluation is available.`
                        : "The server has not reported its model status yet; Classical evaluation is available."}
                </p>
            )}
        </fieldset>
    );
};
