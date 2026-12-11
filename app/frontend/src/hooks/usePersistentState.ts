import { useEffect, useState } from "react";

/**
 * useState backed by localStorage. `parse` turns the stored JSON into a value, or returns
 * null to use `fallback` (missing key, old format, manual edits). Only non-sensitive
 * preferences and the user's own saved games are stored.
 */
export function usePersistentState<T>(key: string, fallback: T, parse: (value: unknown) => T | null) {
    const [value, setValue] = useState<T>(() => {
        try {
            const raw = window.localStorage.getItem(key);
            if (raw !== null) return parse(JSON.parse(raw)) ?? fallback;
        } catch {
            // Unavailable storage or corrupt JSON: use the default.
        }
        return fallback;
    });

    useEffect(() => {
        try {
            window.localStorage.setItem(key, JSON.stringify(value));
        } catch {
            // Storage full or disabled: keep the in-memory value.
        }
    }, [key, value]);

    return [value, setValue] as const;
}
