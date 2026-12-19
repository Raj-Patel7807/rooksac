import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import { PlayScreen } from "../components/play/PlayScreen";
import { DEFAULT_SETTINGS } from "../settings";

// react-chessboard needs real layout, which jsdom lacks; moves are entered through the
// typed-move input here. The Playwright tests cover the real board.
vi.mock("../components/board/Board", () => ({
    Board: ({ fen, label }: { fen: string; label: string }) => <div role="group" aria-label={label} data-fen={fen} />,
}));

function typeMove(text: string) {
    fireEvent.change(screen.getByLabelText(/Type a move/), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
}

function choose(group: string, option: RegExp) {
    fireEvent.click(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: option }));
}

function engineReply(bestMove: string) {
    return Promise.resolve(new Response(JSON.stringify({ fen: "x", best_move: bestMove, depth: 1 }), { status: 200 }));
}

describe("play flow", () => {
    beforeEach(() => localStorage.clear());
    afterEach(() => vi.restoreAllMocks());

    it("plays a complete two-player game to checkmate", () => {
        render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={vi.fn()} />);
        choose("Opponent", /Two players/);
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        for (const m of ["f3", "e5", "g4"]) typeMove(m);
        typeMove("Qh5"); // illegal for Black: rejected with a message
        expect(screen.getByRole("alert")).toHaveTextContent("not a legal move");
        typeMove("Qh4#");
        expect(screen.getByRole("dialog", { name: "Black won" })).toHaveTextContent("Checkmate");
        fireEvent.click(screen.getByRole("button", { name: "Review game" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByLabelText(/Type a move/)).toBeDisabled();
    });

    it("gets the engine's reply and lets the player resign", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => engineReply("e7e5"));
        const onSave = vi.fn();
        render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={onSave} />);
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        typeMove("e4");
        await waitFor(() => expect(screen.getByText("e5")).toBeInTheDocument());
        const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
        expect(body).toEqual({ fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", depth: 4, eval_mode: "Classical", use_policy: false });
        fireEvent.click(screen.getByRole("button", { name: /Resign/ }));
        expect(screen.getByRole("dialog", { name: "RookSac won" })).toHaveTextContent("White resigned");
        fireEvent.click(screen.getByRole("button", { name: "Review game" }));
        fireEvent.click(screen.getByRole("button", { name: "Save game" }));
        expect(onSave.mock.calls[0][0].result).toBe("0-1");
        expect(onSave.mock.calls[0][0].pgn).toContain("1. e4 e5 0-1");
    });

    it("lets the engine open when the player takes Black", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(() => engineReply("d2d4"));
        render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={vi.fn()} />);
        choose("Play as", /Black/);
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        await waitFor(() => expect(screen.getByText("d4")).toBeInTheDocument());
        expect(screen.getByLabelText(/Type a move/)).not.toBeDisabled();
    });

    it("discards an engine reply that arrives after a new game started", async () => {
        let release: (r: Response) => void = () => {};
        vi.spyOn(globalThis, "fetch").mockImplementation(
            (_url, init) =>
                new Promise<Response>((resolve, reject) => {
                    release = resolve;
                    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
                }),
        );
        render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        typeMove("e4");
        expect(screen.getByText("RookSac is thinking…")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /New game/ }));
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        await act(async () => release(new Response(JSON.stringify({ fen: "x", best_move: "e7e5" }))));
        expect(screen.queryByText("e5")).not.toBeInTheDocument();
        expect(within(screen.getByRole("region", { name: "Moves" })).queryByText("e4")).not.toBeInTheDocument();
    });

    it("shows an engine error with a working retry", async () => {
        const fetchMock = vi
            .spyOn(globalThis, "fetch")
            .mockImplementationOnce(() => Promise.resolve(new Response(JSON.stringify({ detail: "Engine queue full." }), { status: 429 })))
            .mockImplementation(() => engineReply("e7e5"));
        render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: "Start game" }));
        typeMove("e4");
        await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Engine queue full."));
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await waitFor(() => expect(screen.getByText("e5")).toBeInTheDocument());
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("ends a timed game on flag fall and blocks further moves", () => {
        vi.useFakeTimers();
        try {
            render(<PlayScreen settings={DEFAULT_SETTINGS} onSaveGame={vi.fn()} />);
            choose("Opponent", /Two players/);
            fireEvent.click(screen.getByRole("radio", { name: /1 \| 0/ }));
            fireEvent.click(screen.getByRole("button", { name: "Start game" }));
            typeMove("e4"); // White's first move starts Black's clock
            expect(screen.getByRole("timer", { name: "Black clock" })).toHaveTextContent("1:00");
            act(() => vi.advanceTimersByTime(30_000));
            expect(screen.getByRole("timer", { name: "Black clock" })).toHaveTextContent("0:30");
            act(() => vi.advanceTimersByTime(31_000));
            expect(screen.getByRole("dialog", { name: "White won" })).toHaveTextContent("Black ran out of time");
            fireEvent.click(screen.getByRole("button", { name: "Review game" }));
            expect(screen.getByLabelText(/Type a move/)).toBeDisabled();
        } finally {
            vi.useRealTimers();
        }
    });
});
