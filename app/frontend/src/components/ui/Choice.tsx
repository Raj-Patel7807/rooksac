import React from "react";

export interface ChoiceOption<T> {
    value: T;
    label: React.ReactNode;
    hint?: string;
    disabled?: boolean;
    /** Tooltip, e.g. why the option is disabled. */
    title?: string;
}

export interface ChoiceProps<T extends string | number> {
    legend: string;
    options: ChoiceOption<T>[];
    value: T;
    onSelect: (value: T) => void;
    /** Grid column classes for the row of options. */
    columns: string;
}

/** A labelled row of mutually exclusive options. Native radios supply the arrow-key behaviour. */
export function Choice<T extends string | number>({ legend, options, value, onSelect, columns }: ChoiceProps<T>) {
    const name = React.useId();
    return (
        <fieldset role="radiogroup" aria-label={legend}>
            <legend className="mb-2 text-sm font-medium text-fg">{legend}</legend>
            <div className={`grid gap-1.5 ${columns}`}>
                {options.map((o) => (
                    <label
                        key={String(o.value)}
                        title={o.title}
                        className={`relative flex min-h-10 flex-col items-center justify-center rounded-control border px-2 py-1.5 text-center text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                            o.disabled ? "cursor-not-allowed border-line text-subtle opacity-55" : "cursor-pointer"
                        } ${o.value === value ? "border-accent bg-accent/15 font-semibold text-fg" : o.disabled ? "" : "border-line text-muted hover:border-subtle hover:text-fg"}`}
                    >
                        <input
                            type="radio"
                            name={name}
                            value={String(o.value)}
                            checked={o.value === value}
                            disabled={o.disabled}
                            onChange={() => onSelect(o.value)}
                            className="absolute inset-0 cursor-[inherit] appearance-none opacity-0"
                        />
                        <span>{o.label}</span>
                        {o.hint && <span className="text-xs font-normal text-subtle">{o.hint}</span>}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}
