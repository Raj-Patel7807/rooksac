import { useEffect, useState } from "react";

/**
 * useState backed by localStorage. Stored values that fail `isValid` (old versions,
 * manual edits) are ignored in favour of the default. Only non-sensitive preferences
 * and the user's own saved games are stored.
 */
export function usePersistentState<T>(key: string, fallback: T, isValid: (value: unknown) => value is T) {
    const [value, setValue] = useState<T>(() => {
        try {
            const raw = window.localStorage.getItem(key);
            if (raw !== null) {
                const parsed: unknown = JSON.parse(raw);
                if (isValid(parsed)) return parsed;
            }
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
