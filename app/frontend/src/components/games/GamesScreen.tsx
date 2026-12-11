import React, { useState } from "react";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { apiClient } from "../../api/client";
import type { SavedGame } from "../../api/types";
import { parsePgn } from "../../game/rules";

export interface GamesScreenProps {
    games: SavedGame[];
    onAddGame: (game: SavedGame) => void;
    onDeleteGame: (id: string) => void;
    onOpenInAnalysis: (pgn: string) => void;
}

const MAX_PGN_BYTES = 2 * 1024 * 1024; // same limit as the backend

function download(filename: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/x-chess-pgn" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

export const GamesScreen: React.FC<GamesScreenProps> = ({ games, onAddGame, onDeleteGame, onOpenInAnalysis }) => {
    const [pgnText, setPgnText] = useState("");
    const [status, setStatus] = useState<{ kind: "info" | "error"; text: string } | null>(null);
    const [busy, setBusy] = useState(false);

    const handleImport = async (e: React.FormEvent) => {
        e.preventDefault();
        const text = pgnText.trim();
        if (!text) return;
        if (new TextEncoder().encode(text).length > MAX_PGN_BYTES) {
            setStatus({ kind: "error", text: "The PGN is larger than 2 MB." });
            return;
        }
        const parsed = parsePgn(text);
        if ("error" in parsed) {
            setStatus({ kind: "error", text: `Invalid PGN: ${parsed.error}` });
            return;
        }
        setBusy(true);
        try {
            // The backend validates the game as well and assigns its id.
            const resp = await apiClient.importPgn({ pgn_text: text });
            const headers = parsed.chess.getHeaders();
            onAddGame({
                id: resp.game_id,
                date: headers.Date ?? "????.??.??",
                pgn: text,
                white: headers.White ?? "?",
                black: headers.Black ?? "?",
                result: headers.Result ?? resp.result,
            });
            setPgnText("");
            setStatus({ kind: "info", text: `Imported a game of ${parsed.chess.history().length} half-moves.` });
        } catch (err) {
            setStatus({ kind: "error", text: `Import failed: ${err instanceof Error ? err.message : "server unavailable"}` });
        } finally {
            setBusy(false);
        }
    };

    const copy = async (pgn: string) => {
        try {
            await navigator.clipboard.writeText(pgn);
            setStatus({ kind: "info", text: "PGN copied to the clipboard." });
        } catch {
            setStatus({ kind: "error", text: "Copy failed: the browser blocked clipboard access." });
        }
    };

    return (
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-3 sm:p-4">
            <Card title="Import PGN">
                <form onSubmit={handleImport} className="flex flex-col gap-3">
                    <label htmlFor="pgn-input" className="sr-only">
                        PGN text
                    </label>
                    <textarea
                        id="pgn-input"
                        rows={5}
                        value={pgnText}
                        onChange={(e) => setPgnText(e.target.value)}
                        placeholder={'[Event "Casual game"]\n\n1. e4 e5 2. Nf3 Nc6 *'}
                        className="w-full rounded-md border border-stone-700 bg-stone-950 p-2.5 font-mono text-sm text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                        <Button type="submit" variant="primary" disabled={busy || !pgnText.trim()}>
                            {busy ? "Importing…" : "Import game"}
                        </Button>
                        {status && (
                            <p role={status.kind === "error" ? "alert" : "status"} className={`text-sm ${status.kind === "error" ? "text-red-300" : "text-stone-400"}`}>
                                {status.text}
                            </p>
                        )}
                    </div>
                </form>
            </Card>

            <Card title="Saved games">
                {games.length === 0 ? (
                    <p className="py-6 text-center text-sm text-stone-500">
                        No saved games yet. Finish a game on the Play tab and save it, or import a PGN.
                    </p>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {games.map((g) => (
                            <li
                                key={g.id}
                                className="flex flex-col gap-2 rounded-md border border-stone-800 bg-stone-950/60 p-3 sm:flex-row sm:items-center sm:justify-between"
                            >
                                <div>
                                    <div className="text-sm font-medium text-stone-100">
                                        {g.white} vs {g.black}
                                    </div>
                                    <div className="text-xs text-stone-400">
                                        {g.date} · {g.result}
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    <Button size="sm" onClick={() => onOpenInAnalysis(g.pgn)}>
                                        Analyse
                                    </Button>
                                    <Button size="sm" onClick={() => copy(g.pgn)}>
                                        Copy PGN
                                    </Button>
                                    <Button size="sm" onClick={() => download(`rooksac-${g.id}.pgn`, g.pgn)}>
                                        Download
                                    </Button>
                                    <Button size="sm" variant="danger" onClick={() => onDeleteGame(g.id)} aria-label={`Delete ${g.white} vs ${g.black}`}>
                                        Delete
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </div>
    );
};
