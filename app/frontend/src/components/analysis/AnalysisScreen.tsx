import React, { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { Move } from "chess.js";
import { ArrowUpDown, Play, Square, Wifi, WifiOff } from "lucide-react";
import { Board } from "../board/Board";
import { PromotionDialog } from "../board/PromotionDialog";
import { MoveList } from "../play/MoveList";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { EvalBar } from "./EvalBar";
import { useAnalysisSocket } from "../../hooks/useAnalysisSocket";
import { formatScore, whiteScore } from "../../game/engine";
import { checkedKingSquare, uciLineToSan } from "../../game/rules";
import type { BoardTheme } from "../../api/types";

export interface AnalysisScreenProps {
    boardTheme: BoardTheme;
    showCoordinates: boolean;
    /** PGN to load when the screen opens (from the games library). */
    initialPgn?: string | null;
}

const DEPTHS = [8, 12, 16, 20];
const START_FEN = new Chess().fen();

interface Line {
    startFen: string;
    moves: Move[];
}

function lineFromPgn(pgn: string): Line | null {
    const chess = new Chess();
    try {
        chess.loadPgn(pgn);
    } catch {
        return null;
    }
    const startFen = chess.getHeaders().FEN ?? START_FEN;
    return { startFen, moves: chess.history({ verbose: true }) };
}

function fenAt(line: Line, ply: number): string {
    return ply === 0 ? line.startFen : line.moves[ply - 1].after;
}

const CONNECTION_TEXT = {
    connecting: "Connecting to engine…",
    open: "Engine connected",
    reconnecting: "Connection lost, reconnecting…",
    offline: "Engine offline",
} as const;

/** Position analysis. Separate from live play: moves here never affect a game. */
export const AnalysisScreen: React.FC<AnalysisScreenProps> = ({ boardTheme, showCoordinates, initialPgn = null }) => {
    const [line, setLine] = useState<Line>(() => (initialPgn && lineFromPgn(initialPgn)) || { startFen: START_FEN, moves: [] });
    const [ply, setPly] = useState(line.moves.length);
    const [fenInput, setFenInput] = useState("");
    const [inputError, setInputError] = useState<string | null>(null);
    const [depth, setDepth] = useState(12);
    const [live, setLive] = useState(true);
    const [orientation, setOrientation] = useState<"white" | "black">("white");
    const [selected, setSelected] = useState<string | null>(null);
    const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(null);
    const socket = useAnalysisSocket();
    const { analyze, cancel } = socket;

    const fen = fenAt(line, ply);
    const board = useMemo(() => new Chess(fen), [fen]);
    const gameOver = board.isGameOver();

    // Analyse every position shown while live analysis is on. Replacing the request
    // cancels the previous job on the server.
    useEffect(() => {
        if (!live || gameOver || socket.connection !== "open") return;
        analyze({ fen, depth });
    }, [fen, depth, live, gameOver, socket.connection, analyze]);

    const result = socket.result && socket.result.fen.split(" ").slice(0, 3).join(" ") === fen.split(" ").slice(0, 3).join(" ") ? socket.result : null;
    const score = result ? whiteScore(result) : null;
    const pvSan = result?.pv ? uciLineToSan(fen, result.pv) : [];
    const best = result?.best_move;

    const playMove = (from: string, to: string, promotion?: string): boolean => {
        const chess = new Chess(fen);
        const candidates = chess.moves({ verbose: true }).filter((m) => m.from === from && m.to === to);
        if (candidates.length === 0) return false;
        if (!promotion && candidates.some((m) => m.promotion)) {
            setPendingPromotion({ from, to });
            return false;
        }
        const move = chess.move({ from, to, promotion });
        // Playing from an earlier position replaces the rest of the line.
        setLine({ startFen: line.startFen, moves: [...line.moves.slice(0, ply), move] });
        setPly(ply + 1);
        setSelected(null);
        return true;
    };

    const onSquareClick = (square: string) => {
        if (selected && selected !== square && playMove(selected, square)) return;
        const piece = board.get(square as never);
        setSelected(piece && piece.color === board.turn() && square !== selected ? square : null);
    };

    const loadInput = () => {
        const text = fenInput.trim();
        if (!text) return;
        try {
            const chess = new Chess(text);
            setLine({ startFen: chess.fen(), moves: [] });
            setPly(0);
            setInputError(null);
            return;
        } catch {
            // Not a FEN; try PGN below.
        }
        const fromPgn = lineFromPgn(text);
        if (fromPgn && fromPgn.moves.length > 0) {
            setLine(fromPgn);
            setPly(fromPgn.moves.length);
            setInputError(null);
        } else {
            setInputError("Not a valid FEN or PGN.");
        }
    };

    const toggleLive = () => {
        if (live) cancel();
        setLive(!live);
    };

    const ConnectionIcon = socket.connection === "open" ? Wifi : WifiOff;
    const targets = selected
        ? board.moves({ square: selected as never, verbose: true }).map((m) => ({ square: m.to, capture: Boolean(m.captured) }))
        : [];

    return (
        <div className="mx-auto flex max-w-6xl flex-col gap-4 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-stone-50">Analysis board</h2>
                <p className="text-sm text-stone-400">Moves here are for study and do not affect any game.</p>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                <div className="mx-auto flex w-full max-w-[min(100%,calc(100vh-12rem),640px)] gap-2">
                    <EvalBar score={score} orientation={orientation} />
                    <div className="min-w-0 flex-1">
                        <Board
                            id="analysis-board"
                            label="Analysis board"
                            fen={fen}
                            orientation={orientation}
                            theme={boardTheme}
                            showCoordinates={showCoordinates}
                            draggableColor={gameOver ? null : board.turn()}
                            onPieceDrop={(from, to) => playMove(from, to)}
                            onSquareClick={onSquareClick}
                            highlights={{
                                lastMove: ply > 0 ? { from: line.moves[ply - 1].from, to: line.moves[ply - 1].to } : null,
                                checkSquare: checkedKingSquare(board),
                                selected,
                                targets,
                            }}
                            arrow={best && best.length >= 4 ? { from: best.slice(0, 2), to: best.slice(2, 4) } : null}
                        />
                    </div>
                </div>

                <aside className="flex w-full flex-col gap-3 lg:w-96">
                    <Card title="Engine">
                        <div className="mb-3 flex items-center justify-between gap-2 text-sm">
                            <span role="status" className="flex items-center gap-1.5 text-stone-300">
                                <ConnectionIcon size={14} aria-hidden="true" />
                                {CONNECTION_TEXT[socket.connection]}
                            </span>
                            {socket.connection === "offline" && (
                                <Button size="sm" onClick={socket.retry}>
                                    Reconnect
                                </Button>
                            )}
                        </div>
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                            <Button size="sm" variant={live ? "secondary" : "primary"} onClick={toggleLive} aria-pressed={live}>
                                {live ? <Square size={13} /> : <Play size={13} />}
                                {live ? "Stop analysis" : "Start analysis"}
                            </Button>
                            <label className="flex items-center gap-1.5 text-sm text-stone-400">
                                Depth
                                <select
                                    value={depth}
                                    onChange={(e) => setDepth(Number(e.target.value))}
                                    className="h-8 rounded-md border border-stone-700 bg-stone-950 px-2 text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                                >
                                    {DEPTHS.map((d) => (
                                        <option key={d} value={d}>
                                            {d}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {gameOver ? (
                            <p className="text-sm text-stone-400">The game is over in this position.</p>
                        ) : socket.error ? (
                            <p role="alert" className="text-sm text-red-300">
                                {socket.error}
                            </p>
                        ) : result && score ? (
                            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                                <dt className="text-stone-400">Evaluation</dt>
                                <dd className="font-mono text-stone-50">{formatScore(score)}</dd>
                                <dt className="text-stone-400">Depth</dt>
                                <dd className="font-mono text-stone-200">{result.depth ?? "—"}</dd>
                                <dt className="text-stone-400">Nodes</dt>
                                <dd className="font-mono text-stone-200">{result.nodes?.toLocaleString() ?? "—"}</dd>
                                <dt className="text-stone-400">Speed</dt>
                                <dd className="font-mono text-stone-200">{result.nps ? `${result.nps.toLocaleString()} nodes/s` : "—"}</dd>
                                <dt className="text-stone-400">Time</dt>
                                <dd className="font-mono text-stone-200">{result.time_ms != null ? `${(result.time_ms / 1000).toFixed(2)} s` : "—"}</dd>
                                <dt className="text-stone-400">Best line</dt>
                                <dd className="font-mono text-stone-200" aria-label="Principal variation">
                                    {pvSan.join(" ") || "—"}
                                </dd>
                            </dl>
                        ) : (
                            <p className="text-sm text-stone-400">{live && socket.running ? "Analysing…" : "No evaluation yet."}</p>
                        )}
                    </Card>

                    <MoveList moves={line.moves.map((m) => m.san)} viewPly={ply} onViewPly={setPly} />

                    <Card title="Load position">
                        <div className="flex flex-col gap-2">
                            <label htmlFor="position-input" className="sr-only">
                                FEN or PGN
                            </label>
                            <textarea
                                id="position-input"
                                rows={2}
                                value={fenInput}
                                onChange={(e) => setFenInput(e.target.value)}
                                placeholder="Paste a FEN or PGN"
                                className="w-full rounded-md border border-stone-700 bg-stone-950 p-2 font-mono text-xs text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                            />
                            {inputError && (
                                <p role="alert" className="text-sm text-red-300">
                                    {inputError}
                                </p>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <Button size="sm" onClick={loadInput}>
                                    Load
                                </Button>
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        setLine({ startFen: START_FEN, moves: [] });
                                        setPly(0);
                                    }}
                                >
                                    Reset
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}>
                                    <ArrowUpDown size={13} /> Flip
                                </Button>
                            </div>
                        </div>
                    </Card>
                </aside>
            </div>

            <PromotionDialog
                isOpen={pendingPromotion !== null}
                color={board.turn()}
                onSelect={(piece) => {
                    if (pendingPromotion) playMove(pendingPromotion.from, pendingPromotion.to, piece);
                    setPendingPromotion(null);
                }}
                onCancel={() => setPendingPromotion(null)}
            />
        </div>
    );
};
