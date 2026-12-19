import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AnalysisSocket } from "../api/analysisSocket";
import type { ConnectionState } from "../api/analysisSocket";

class FakeSocket {
    static instances: FakeSocket[] = [];
    readyState = 0;
    sent: Record<string, unknown>[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
        FakeSocket.instances.push(this);
    }
    open() {
        this.readyState = 1;
        this.onopen?.();
    }
    send(text: string) {
        this.sent.push(JSON.parse(text));
    }
    close() {
        this.readyState = 3;
        this.onclose?.();
    }
    receive(event: object) {
        this.onmessage?.({ data: JSON.stringify({ v: 1, ...event }) });
    }
}

describe("AnalysisSocket", () => {
    let states: ConnectionState[];
    let progress: unknown[];
    let results: unknown[];
    let errors: string[];
    let socket: AnalysisSocket;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal("WebSocket", { OPEN: 1 });
        FakeSocket.instances = [];
        states = [];
        progress = [];
        results = [];
        errors = [];
        socket = new AnalysisSocket(
            "ws://test",
            { onState: (s) => states.push(s), onProgress: (r) => progress.push(r), onResult: (r) => results.push(r), onError: (m) => errors.push(m) },
            () => new FakeSocket() as unknown as WebSocket,
        );
    });

    afterEach(() => {
        socket.close();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("sends the pending request once connected and accepts its result", () => {
        socket.connect();
        socket.analyze({ fen: "A", depth: 8 });
        const ws = FakeSocket.instances[0];
        ws.open();
        expect(ws.sent).toEqual([{ type: "analyze", id: "1", fen: "A", depth: 8 }]);
        ws.receive({ type: "result", id: "1", data: { fen: "A", best_move: "e2e4" } });
        expect(results).toEqual([{ fen: "A", best_move: "e2e4" }]);
        expect(states).toEqual(["connecting", "open"]);
    });

    it("reports progress for the current request only", () => {
        socket.connect();
        const ws = FakeSocket.instances[0];
        ws.open();
        socket.analyze({ fen: "A" });
        ws.receive({ type: "progress", id: "1", data: { fen: "A", depth: 1 } });
        socket.analyze({ fen: "B" });
        ws.receive({ type: "progress", id: "1", data: { fen: "A", depth: 2 } });
        expect(progress).toEqual([{ fen: "A", depth: 1 }]);
    });

    it("cancels a running job when replaced and drops its late result", () => {
        socket.connect();
        const ws = FakeSocket.instances[0];
        ws.open();
        socket.analyze({ fen: "A" });
        socket.analyze({ fen: "B" });
        expect(ws.sent.map((m) => m.type)).toEqual(["analyze", "cancel", "analyze"]);
        ws.receive({ type: "error", id: "1", code: "busy", message: "busy" }); // for the replaced request: ignored
        ws.receive({ type: "result", id: "1", data: { fen: "A" } });
        expect(results).toEqual([]);
        ws.receive({ type: "result", id: "2", data: { fen: "B" } });
        expect(results).toEqual([{ fen: "B" }]);
        expect(errors).toEqual([]);
    });

    it("reconnects with backoff and re-sends the unfinished request", () => {
        socket.connect();
        FakeSocket.instances[0].open();
        socket.analyze({ fen: "A" });
        FakeSocket.instances[0].close();
        expect(states.at(-1)).toBe("reconnecting");
        vi.advanceTimersByTime(500);
        const second = FakeSocket.instances[1];
        second.open();
        expect(second.sent).toEqual([{ type: "analyze", id: "1", fen: "A" }]);
    });

    it("goes offline after repeated failures and can retry manually", () => {
        socket.connect();
        for (let i = 0; i < 6; ++i) {
            FakeSocket.instances.at(-1)!.close();
            vi.advanceTimersByTime(10_000);
        }
        expect(states.at(-1)).toBe("offline");
        socket.retry();
        FakeSocket.instances.at(-1)!.open();
        expect(states.at(-1)).toBe("open");
    });

    it("ignores messages with an unknown protocol version", () => {
        socket.connect();
        const ws = FakeSocket.instances[0];
        ws.open();
        socket.analyze({ fen: "A" });
        ws.onmessage?.({ data: JSON.stringify({ v: 2, type: "result", id: "1", data: {} }) });
        expect(results).toEqual([]);
    });
});
