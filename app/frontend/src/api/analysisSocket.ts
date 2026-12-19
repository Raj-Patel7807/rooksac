/**
 * Client for the backend's live-analysis WebSocket (protocol version 1, see
 * docs/ARCHITECTURE.md). One job runs at a time per connection:
 * - A new request replaces the previous one; the server is told to cancel it.
 * - Results are matched by request id, so late results for replaced requests are dropped.
 * - After a dropped connection the client reconnects with backoff and re-sends the
 *   current request. The server cancels jobs of closed connections, so nothing is duplicated.
 */
import type { AnalysisRequest, AnalysisResponse } from "./types";

export type ConnectionState = "connecting" | "open" | "reconnecting" | "offline";

export interface AnalysisSocketHandlers {
    onState: (state: ConnectionState) => void;
    /** The result so far, after each depth the engine finishes. */
    onProgress: (partial: AnalysisResponse) => void;
    onResult: (result: AnalysisResponse) => void;
    onError: (message: string) => void;
}

type ServerEvent =
    | { v: 1; type: "progress"; id: string | null; data: AnalysisResponse }
    | { v: 1; type: "result"; id: string | null; data: AnalysisResponse }
    | { v: 1; type: "error"; id: string | null; code: string; message: string }
    | { v: 1; type: "cancelled"; id: string | null }
    | { v: 1; type: "pong" };

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

export class AnalysisSocket {
    private ws: WebSocket | null = null;
    private attempts = 0;
    private nextId = 1;
    private current: { id: string; request: AnalysisRequest } | null = null;
    private running = false;
    private disposed = false;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly url: string;
    private readonly handlers: AnalysisSocketHandlers;
    private readonly createSocket: (url: string) => WebSocket;

    constructor(
        url: string,
        handlers: AnalysisSocketHandlers,
        createSocket: (url: string) => WebSocket = (u) => new WebSocket(u),
    ) {
        this.url = url;
        this.handlers = handlers;
        this.createSocket = createSocket;
    }

    connect(): void {
        if (this.disposed) return;
        this.clearRetry();
        this.handlers.onState(this.attempts === 0 ? "connecting" : "reconnecting");
        let ws: WebSocket;
        try {
            ws = this.createSocket(this.url);
        } catch {
            this.scheduleReconnect();
            return;
        }
        this.ws = ws;
        ws.onopen = () => {
            this.attempts = 0;
            this.handlers.onState("open");
            if (this.current) this.sendAnalyze();
        };
        ws.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
        ws.onclose = () => {
            if (this.ws !== ws) return;
            this.ws = null;
            this.running = false;
            if (!this.disposed) this.scheduleReconnect();
        };
        ws.onerror = () => ws.close();
    }

    /** Starts analysing `request`, replacing any running analysis. */
    analyze(request: AnalysisRequest): void {
        this.current = { id: String(this.nextId++), request };
        if (this.isOpen()) {
            if (this.running) this.send({ type: "cancel" });
            this.sendAnalyze();
        }
    }

    /** Stops the current analysis. */
    cancel(): void {
        this.current = null;
        if (this.isOpen() && this.running) this.send({ type: "cancel" });
        this.running = false;
    }

    /** Manual retry after the client gave up ("offline"). */
    retry(): void {
        this.attempts = 0;
        this.connect();
    }

    close(): void {
        this.disposed = true;
        this.clearRetry();
        const ws = this.ws;
        this.ws = null;
        ws?.close();
    }

    private isOpen(): boolean {
        return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
    }

    private sendAnalyze(): void {
        if (!this.current) return;
        this.running = true;
        this.send({ type: "analyze", id: this.current.id, ...this.current.request });
    }

    private send(message: object): void {
        this.ws?.send(JSON.stringify(message));
    }

    private handleMessage(data: unknown): void {
        let event: ServerEvent;
        try {
            event = JSON.parse(String(data)) as ServerEvent;
        } catch {
            return;
        }
        if (event.v !== 1) return;
        if (event.type === "progress") {
            if (this.current && event.id === this.current.id) this.handlers.onProgress(event.data);
        } else if (event.type === "result") {
            if (!this.current || event.id !== this.current.id) return; // stale
            this.running = false;
            this.current = null;
            this.handlers.onResult(event.data);
        } else if (event.type === "error") {
            // "busy" for a replaced request is expected while the server cancels the old job.
            if (event.id !== null && (!this.current || event.id !== this.current.id)) return;
            this.running = false;
            this.handlers.onError(event.message);
        }
    }

    private scheduleReconnect(): void {
        if (this.attempts >= BACKOFF_MS.length) {
            this.handlers.onState("offline");
            return;
        }
        const delay = BACKOFF_MS[this.attempts++];
        this.handlers.onState("reconnecting");
        this.retryTimer = setTimeout(() => this.connect(), delay);
    }

    private clearRetry(): void {
        if (this.retryTimer !== null) clearTimeout(this.retryTimer);
        this.retryTimer = null;
    }
}
