import React, { useState } from "react";

export interface MoveInputProps {
    /** Returns an error message, or null when the move was played. */
    onSubmit: (text: string) => string | null;
    disabled?: boolean;
}

/** Keyboard alternative to the board: type a move in SAN (Nf3) or UCI (g1f3) notation. */
export const MoveInput: React.FC<MoveInputProps> = ({ onSubmit, disabled = false }) => {
    const [text, setText] = useState("");
    const [error, setError] = useState<string | null>(null);

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const message = onSubmit(text);
        setError(message);
        if (message === null) setText("");
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-1">
            <label htmlFor="move-input" className="text-xs text-stone-400">
                Type a move (e.g. e4, Nf3, e7e8q)
            </label>
            <div className="flex gap-2">
                <input
                    id="move-input"
                    value={text}
                    disabled={disabled}
                    onChange={(e) => setText(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={error !== null}
                    aria-describedby={error ? "move-input-error" : undefined}
                    className="h-9 min-w-0 flex-1 rounded-md border border-stone-700 bg-stone-950 px-2.5 font-mono text-sm text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50"
                />
                <button
                    type="submit"
                    disabled={disabled}
                    className="h-9 rounded-md bg-stone-800 px-3 text-sm text-stone-100 hover:bg-stone-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-40"
                >
                    Play
                </button>
            </div>
            {error && (
                <p id="move-input-error" role="alert" className="text-xs text-red-300">
                    {error}
                </p>
            )}
        </form>
    );
};
