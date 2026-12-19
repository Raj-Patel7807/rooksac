import React from "react";
import type { EvalMode } from "../../api/types";
import { EVAL_MODE_INFO } from "../../game/engine";
import type { EngineOptions } from "../../game/engine";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { Choice } from "../ui/Choice";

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
        <div className="flex flex-col gap-3">
            <Choice
                legend="Evaluation"
                columns="grid-cols-3"
                value={value.evalMode}
                onSelect={(mode) => set("evalMode", mode)}
                options={MODES.map((mode) => ({
                    value: mode,
                    label: EVAL_MODE_INFO[mode].label,
                    disabled: mode !== "Classical" && !modelReady,
                    title: mode !== "Classical" && !modelReady ? "Needs a neural model on the server" : undefined,
                }))}
            />
            <p className="-mt-1 text-sm text-muted">{EVAL_MODE_INFO[value.evalMode].summary}</p>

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
                    <span className="w-10 text-right text-fg">{value.neuralWeight}%</span>
                </label>
            )}

            <label htmlFor={`${idPrefix}-policy`} className={`flex items-center justify-between gap-3 text-sm ${modelReady ? "text-muted" : "text-subtle"}`}>
                <span>
                    Policy move ordering
                    <span className="block text-sm text-subtle">The network suggests which moves to search first.</span>
                </span>
                <input
                    id={`${idPrefix}-policy`}
                    type="checkbox"
                    checked={value.usePolicy}
                    disabled={!modelReady}
                    onChange={(e) => set("usePolicy", e.target.checked)}
                    className="h-5 w-5 shrink-0 accent-[var(--rs-accent)]"
                />
            </label>

            {!modelReady && (
                <p className="rounded-control bg-raised px-3 py-2 text-sm text-muted">
                    {health
                        ? `No neural model is loaded on the server${health.model_error ? ` (${health.model_error})` : ""}, so only Classical evaluation is available.`
                        : "The server has not reported its model status yet; Classical evaluation is available."}
                </p>
            )}
        </div>
    );
};
