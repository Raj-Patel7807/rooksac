import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiClient } from "../api/client";
import type { HealthResponse } from "../api/types";

export type ServerState = "checking" | "ready" | "degraded" | "offline";

export interface EngineStatus {
    state: ServerState;
    /** Last health report, or null if the server has not answered. */
    health: HealthResponse | null;
    refresh: () => void;
}

export const EngineStatusContext = createContext<EngineStatus>({ state: "checking", health: null, refresh: () => {} });

/** The engine and model state as last reported by the server (shared through context). */
export function useEngineStatus(): EngineStatus {
    return useContext(EngineStatusContext);
}

const POLL_MS = 30_000;

/** Polls /health while the page is visible; App provides the result to every page. */
export function useEngineStatusSource(): EngineStatus {
    const [state, setState] = useState<ServerState>("checking");
    const [health, setHealth] = useState<HealthResponse | null>(null);

    const check = useCallback(async (signal?: AbortSignal) => {
        try {
            const report = await apiClient.getHealth(signal);
            setHealth(report);
            setState(report.engine_ready ? "ready" : "degraded");
        } catch {
            if (signal?.aborted) return;
            setHealth(null);
            setState("offline");
        }
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        void check(controller.signal);
        const id = setInterval(() => {
            if (document.visibilityState === "visible") void check(controller.signal);
        }, POLL_MS);
        return () => {
            controller.abort();
            clearInterval(id);
        };
    }, [check]);

    return { state, health, refresh: useCallback(() => void check(), [check]) };
}
