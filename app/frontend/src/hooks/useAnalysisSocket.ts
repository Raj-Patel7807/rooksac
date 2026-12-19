import { useCallback, useEffect, useRef, useState } from "react";
import { AnalysisSocket } from "../api/analysisSocket";
import type { ConnectionState } from "../api/analysisSocket";
import type { AnalysisRequest, AnalysisResponse } from "../api/types";
import { getAnalysisSocketUrl } from "../config/env";

/** Live analysis over the backend WebSocket for the lifetime of the calling component. */
export function useAnalysisSocket() {
    const socketRef = useRef<AnalysisSocket | null>(null);
    const [connection, setConnection] = useState<ConnectionState>("connecting");
    const [result, setResult] = useState<AnalysisResponse | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [running, setRunning] = useState(false);

    useEffect(() => {
        const socket = new AnalysisSocket(getAnalysisSocketUrl(), {
            onState: setConnection,
            onProgress: setResult,
            onResult: (r) => {
                setRunning(false);
                setResult(r);
            },
            onError: (message) => {
                setRunning(false);
                setError(message);
            },
        });
        socketRef.current = socket;
        socket.connect();
        return () => {
            socket.close();
            socketRef.current = null;
        };
    }, []);

    const analyze = useCallback((request: AnalysisRequest) => {
        setError(null);
        setResult(null);
        setRunning(true);
        socketRef.current?.analyze(request);
    }, []);

    const cancel = useCallback(() => {
        setRunning(false);
        socketRef.current?.cancel();
    }, []);

    const retry = useCallback(() => socketRef.current?.retry(), []);

    return { connection, result, error, running, analyze, cancel, retry };
}
