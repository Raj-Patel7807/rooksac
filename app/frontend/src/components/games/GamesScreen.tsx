import React, { useState } from "react";
import { Button, buttonClass } from "../ui/Button";
import { Link } from "../../router";
import { apiClient } from "../../api/client";
import type { SavedGame } from "../../api/types";
import { parsePgn } from "../../game/rules";
import { downloadText } from "../../utils/download";

export interface GamesScreenProps {
    games: SavedGame[];
    onAddGame: (game: SavedGame) => void;
    onDeleteGame: (id: string) => void;
    onOpenInAnalysis: (pgn: string) => void;
}

const MAX_PGN_BYTES = 2 * 1024 * 1024; // same limit as the backend

export const GamesScreen: React.FC<GamesScreenProps> = ({ games, onAddGame, onDeleteGame, onOpenInAnalysis }) => {
    const [pgnText, setPgnText] = useState("");
    const [status, setStatus] = useState<{ kind: "info" | "error"; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    /** Game whose deletion is waiting for confirmation. */
    const [confirming, setConfirming] = useState<string | null>(null);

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
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-5">
            <h1 className="font-wide text-3xl text-fg sm:text-4xl">Your games</h1>
            {status && (
                <p role={status.kind === "error" ? "alert" : "status"} className={`mt-2 ${status.kind === "error" ? "text-danger" : "text-success"}`}>
                    {status.text}
                </p>
            )}
            {games.length === 0 ? (
                <div className="mt-6 rounded-panel border border-dashed border-line px-6 py-10 text-center">
                    <p className="text-lg font-semibold text-fg">No games saved yet</p>
                    <p className="mx-auto mt-1 max-w-[48ch] text-muted">Finish a game and choose Save game, or paste a PGN below. Games are kept in this browser.</p>
                    <Link to="/play" className={`mt-5 ${buttonClass("primary")}`}>
                        Play a game
                    </Link>
                </div>
            ) : (
                <ul className="mt-6 divide-y divide-line border-y border-line">
                    {games.map((g) => (
                        <li key={g.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
                            <span className="font-wide w-14 text-center text-xl text-accent">{g.result.replaceAll("1/2", "\u00bd").replace("-", "\u2013")}</span>
                            <div className="min-w-0 flex-1 basis-48">
                                <p className="truncate font-semibold text-fg">
                                    {g.white} vs {g.black}
                                </p>
                                <p className="text-sm text-muted">{g.date.replaceAll(".", "-")}</p>
                            </div>
                            <div className="flex flex-wrap gap-1">
                                <Button size="sm" onClick={() => onOpenInAnalysis(g.pgn)}>
                                    Analyse
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => copy(g.pgn)}>
                                    Copy PGN
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => downloadText(`rooksac-${g.id}.pgn`, g.pgn)}>
                                    Download
                                </Button>
                                {confirming === g.id ? (
                                    <>
                                        <Button size="sm" variant="danger" onClick={() => onDeleteGame(g.id)}>
                                            Delete for good
                                        </Button>
                                        <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                                            Keep
                                        </Button>
                                    </>
                                ) : (
                                    <Button size="sm" variant="ghost" onClick={() => setConfirming(g.id)} aria-label={`Delete ${g.white} vs ${g.black}`}>
                                        Delete
                                    </Button>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            <form onSubmit={handleImport} className="mt-10">
                <label htmlFor="pgn-input" className="text-lg font-semibold text-fg">
                    Add a game from PGN
                </label>
                <textarea
                    id="pgn-input"
                    rows={5}
                    value={pgnText}
                    onChange={(e) => setPgnText(e.target.value)}
                    placeholder={'[Event "Casual game"]\n\n1. e4 e5 2. Nf3 Nc6 *'}
                    spellCheck={false}
                    className="mt-2 w-full rounded-control border border-line bg-surface p-3 text-sm text-fg"
                />
                <Button type="submit" variant="primary" disabled={busy || !pgnText.trim()} className="mt-2">
                    {busy ? "Importing\u2026" : "Import game"}
                </Button>
            </form>
        </div>
    );
};
