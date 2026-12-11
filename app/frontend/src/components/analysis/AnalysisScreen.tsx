import React, { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { Move } from "chess.js";
import { ArrowUpDown, Copy, Download, LineChart, Pencil, Play, Square, Wifi, WifiOff, X } from "lucide-react";
import { Board } from "../board/Board";
import type { BoardLook } from "../board/Board";
import { PromotionDialog } from "../board/PromotionDialog";
import { EngineOptionsPicker } from "../engine/EngineOptionsPicker";
import { MoveList } from "../play/MoveList";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { EvalBar } from "./EvalBar";
import { EvalGraph } from "./EvalGraph";
import { useAnalysisSocket } from "../../hooks/useAnalysisSocket";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { useGameEvaluation } from "../../hooks/useGameEvaluation";
import { usePersistentState } from "../../hooks/usePersistentState";
import { MARK_COLORS, NO_ANNOTATIONS, isEmpty } from "../../game/annotations";
import type { Annotations, MarkColor } from "../../game/annotations";
import { DEFAULT_ENGINE_OPTIONS, formatScore, optionFields, optionsProblem, parseEngineOptions, whiteScore } from "../../game/engine";
import { START_FEN, buildPgn, checkedKingSquare, pgnDate, uciLineToSan } from "../../game/rules";
import { downloadText } from "../../utils/download";

export interface AnalysisScreenProps {
    look: BoardLook;
    /** PGN to load when the page opens (from a finished game or the library). */
    initialPgn?: string | null;
}

const DEPTHS = [8, 12, 16, 20];
const GRAPH_DEPTHS = [6, 8, 10, 12];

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
export const AnalysisScreen: React.FC<AnalysisScreenProps> = ({ look, initialPgn = null }) => {
    const [line, setLine] = useState<Line>(() => (initialPgn && lineFromPgn(initialPgn)) || { startFen: START_FEN, moves: [] });
    const [ply, setPly] = useState(line.moves.length);
    const [fenInput, setFenInput] = useState("");
    const [inputError, setInputError] = useState<string | null>(null);
    const [depth, setDepth] = useState(12);
    const [graphDepth, setGraphDepth] = useState(8);
    const [live, setLive] = useState(true);
    const [orientation, setOrientation] = useState<"white" | "black">("white");
    const [selected, setSelected] = useState<string | null>(null);
    const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(null);
    const [notes, setNotes] = useState<Record<string, Annotations>>({});
    const [annotateColor, setAnnotateColor] = useState<MarkColor | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [options, setOptions] = usePersistentState("rooksac.analysis-engine.v1", DEFAULT_ENGINE_OPTIONS, parseEngineOptions);
    const { health } = useEngineStatus();
    const problem = optionsProblem(options, health);
    const socket = useAnalysisSocket();
    const { analyze, cancel } = socket;
    const evaluation = useGameEvaluation(options, graphDepth);

    const fen = fenAt(line, ply);
    const board = useMemo(() => new Chess(fen), [fen]);
    const gameOver = board.isGameOver();
    const fens = useMemo(() => [line.startFen, ...line.moves.map((m) => m.after)], [line]);
    const graphBusy = evaluation.progress !== null;

    // Analyse every position shown while live analysis is on. Replacing the request
    // cancels the previous job on the server. Paused while the whole game is evaluated.
    useEffect(() => {
        if (!live || gameOver || graphBusy || problem || socket.connection !== "open") return;
        analyze({ fen, depth, ...optionFields(options) });
    }, [fen, depth, live, gameOver, graphBusy, problem, options, socket.connection, analyze]);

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

    const pgn = () => buildPgn(line.moves.map((m) => m.san), { Event: "RookSac analysis", Site: "RookSac", Date: pgnDate() }, line.startFen);
    const copy = async (text: string, what: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setNotice(`${what} copied to the clipboard.`);
        } catch {
            setNotice("Copy failed: the browser blocked clipboard access.");
        }
    };

    const ConnectionIcon = socket.connection === "open" ? Wifi : WifiOff;
    const targets = selected
        ? board.moves({ square: selected as never, verbose: true }).map((m) => ({ square: m.to, capture: Boolean(m.captured) }))
        : [];
    const annotations = notes[fen] ?? NO_ANNOTATIONS;
    const graphPoints = fens.map((f) => evaluation.pointFor(f));

    return (
        <div className="mx-auto flex max-w-6xl flex-col gap-4 p-3 sm:p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                    <h1 className="font-display text-2xl font-semibold text-fg">Analysis board</h1>
                    <p className="text-sm text-muted">Moves here are for study and do not affect any game.</p>
                </div>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                <div className="mx-auto flex w-full max-w-[min(100%,calc(100vh-12rem),640px)] flex-col gap-2">
                    <div className="flex gap-2">
                        <EvalBar score={score} orientation={orientation} />
                        <div className="min-w-0 flex-1">
                            <Board
                                id="analysis-board"
                                label="Analysis board"
                                fen={fen}
                                orientation={orientation}
                                look={look}
                                canDrag={(color) => !gameOver && color === board.turn()}
                                onPieceDrop={(from, to) => playMove(from, to)}
                                onSquareClick={onSquareClick}
                                highlights={{
                                    lastMove: ply > 0 && look.highlightLastMove ? { from: line.moves[ply - 1].from, to: line.moves[ply - 1].to } : null,
                                    checkSquare: checkedKingSquare(board),
                                    selected,
                                    targets,
                                }}
                                annotations={annotations}
                                onAnnotationsChange={(next) => setNotes((prev) => ({ ...prev, [fen]: next }))}
                                annotateColor={annotateColor}
                                extraArrows={best && best.length >= 4 ? [{ from: best.slice(0, 2), to: best.slice(2, 4), color: "rgba(80, 170, 255, 0.6)" }] : []}
                            />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setOrientation((o) => (o === "white" ? "black" : "white"))}>
                            <ArrowUpDown size={13} /> Flip
                        </Button>
                        <Button
                            variant={annotateColor ? "secondary" : "ghost"}
                            size="sm"
                            aria-pressed={annotateColor !== null}
                            onClick={() => setAnnotateColor(annotateColor ? null : "amber")}
                            title="Tap a square to highlight it, or two squares to draw an arrow. With a mouse, right-click and drag (Shift, Ctrl and Alt change the colour)."
                        >
                            <Pencil size={13} /> Annotate
                        </Button>
                        {annotateColor &&
                            MARK_COLORS.map((c) => (
                                <button
                                    key={c.id}
                                    type="button"
                                    aria-label={`${c.label} marks`}
                                    aria-pressed={annotateColor === c.id}
                                    onClick={() => setAnnotateColor(c.id)}
                                    className={`h-6 w-6 rounded-full border-2 ${annotateColor === c.id ? "border-fg" : "border-transparent"}`}
                                    style={{ backgroundColor: c.arrow }}
                                />
                            ))}
                        {!isEmpty(annotations) && (
                            <Button variant="ghost" size="sm" onClick={() => setNotes((prev) => ({ ...prev, [fen]: NO_ANNOTATIONS }))}>
                                <X size={13} /> Clear marks
                            </Button>
                        )}
                    </div>

                    <Card title="Game evaluation">
                        <EvalGraph points={graphPoints} currentPly={ply} onSelectPly={setPly} />
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                            {graphBusy ? (
                                <>
                                    <Button size="sm" onClick={evaluation.cancel}>
                                        <Square size={13} /> Stop
                                    </Button>
                                    <span role="status" className="text-sm text-muted">
                                        Evaluating {evaluation.progress?.done} / {evaluation.progress?.total}…
                                    </span>
                                </>
                            ) : (
                                <Button size="sm" variant="primary" disabled={line.moves.length === 0 || problem !== null} onClick={() => void evaluation.run(fens)}>
                                    <LineChart size={13} /> Evaluate game
                                </Button>
                            )}
                            <label className="flex items-center gap-1.5 text-sm text-muted">
                                Depth
                                <select
                                    value={graphDepth}
                                    disabled={graphBusy}
                                    onChange={(e) => setGraphDepth(Number(e.target.value))}
                                    className="h-8 rounded-control border border-line bg-bg px-2 text-fg"
                                >
                                    {GRAPH_DEPTHS.map((d) => (
                                        <option key={d} value={d}>
                                            {d}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        {evaluation.error && (
                            <p role="alert" className="mt-2 text-sm text-danger">
                                {evaluation.error}
                            </p>
                        )}
                        <p className="mt-2 text-xs text-subtle">Each position gets its own fixed-depth search with the evaluation settings on the right.</p>
                    </Card>
                </div>

                <aside className="flex w-full flex-col gap-3 lg:w-96">
                    <Card title="Engine">
                        <div className="mb-3 flex items-center justify-between gap-2 text-sm">
                            <span role="status" className="flex items-center gap-1.5 text-muted">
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
                            <label className="flex items-center gap-1.5 text-sm text-muted">
                                Depth
                                <select
                                    value={depth}
                                    onChange={(e) => setDepth(Number(e.target.value))}
                                    className="h-8 rounded-control border border-line bg-bg px-2 text-fg"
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
                            <p className="text-sm text-muted">The game is over in this position.</p>
                        ) : problem ? (
                            <p role="alert" className="text-sm text-danger">
                                {problem}
                            </p>
                        ) : socket.error ? (
                            <p role="alert" className="text-sm text-danger">
                                {socket.error}
                            </p>
                        ) : result && score ? (
                            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                                <dt className="text-muted">Evaluation</dt>
                                <dd className="font-mono text-fg">{formatScore(score)}</dd>
                                <dt className="text-muted">Best move</dt>
                                <dd className="font-mono text-fg">{pvSan[0] ?? best ?? "—"}</dd>
                                <dt className="text-muted">Depth</dt>
                                <dd className="font-mono text-fg">{result.depth ?? "—"}</dd>
                                <dt className="text-muted">Nodes</dt>
                                <dd className="font-mono text-fg">{result.nodes?.toLocaleString() ?? "—"}</dd>
                                <dt className="text-muted">Speed</dt>
                                <dd className="font-mono text-fg">{result.nps ? `${result.nps.toLocaleString()} nodes/s` : "—"}</dd>
                                <dt className="text-muted">Time</dt>
                                <dd className="font-mono text-fg">{result.time_ms != null ? `${(result.time_ms / 1000).toFixed(2)} s` : "—"}</dd>
                                <dt className="text-muted">Mode used</dt>
                                <dd className="font-mono text-fg">
                                    {result.eval_mode ?? "—"}
                                    {result.eval_mode === "Hybrid" && result.neural_weight != null && ` ${result.neural_weight}%`}
                                    {result.value_evals != null && ` · ${result.value_evals.toLocaleString()} network evals`}
                                    {result.use_policy && ` · ${result.policy_evals?.toLocaleString() ?? 0} policy evals`}
                                </dd>
                                <dt className="text-muted">Best line</dt>
                                <dd className="font-mono text-fg" aria-label="Principal variation">
                                    {pvSan.join(" ") || "—"}
                                </dd>
                            </dl>
                        ) : (
                            <p className="text-sm text-muted">{live && socket.running ? "Analysing…" : graphBusy ? "Paused while the game is evaluated." : "No evaluation yet."}</p>
                        )}
                        <details className="mt-3 border-t border-line pt-3">
                            <summary className="cursor-pointer text-sm text-muted hover:text-fg">Evaluation settings</summary>
                            <div className="mt-3">
                                <EngineOptionsPicker idPrefix="analysis" value={options} onChange={setOptions} />
                            </div>
                        </details>
                    </Card>

                    <MoveList moves={line.moves.map((m) => m.san)} viewPly={ply} onViewPly={setPly} />

                    <Card title="Position">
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
                                className="w-full rounded-control border border-line bg-bg p-2 font-mono text-xs text-fg"
                            />
                            {inputError && (
                                <p role="alert" className="text-sm text-danger">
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
                                <Button size="sm" variant="ghost" onClick={() => copy(fen, "FEN")}>
                                    <Copy size={13} /> FEN
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => copy(pgn(), "PGN")}>
                                    <Copy size={13} /> PGN
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => downloadText("rooksac-analysis.pgn", pgn())}>
                                    <Download size={13} /> PGN
                                </Button>
                            </div>
                            {notice && (
                                <p role="status" className="text-sm text-muted">
                                    {notice}
                                </p>
                            )}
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
