import React, { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import type { Move } from "chess.js";
import { ArrowUpDown, Copy, Download, LineChart, Pencil, Play, Square } from "lucide-react";
import { AnnotationColors } from "../board/AnnotationColors";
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
import { NO_ANNOTATIONS } from "../../game/annotations";
import type { Annotations, MarkColor } from "../../game/annotations";
import { DEFAULT_ENGINE_OPTIONS, formatScore, optionFields, optionsProblem, parseEngineOptions, whiteScore } from "../../game/engine";
import { START_FEN, buildPgn, checkedKingSquare, pgnDate, uciLineToSan } from "../../game/rules";
import { downloadText } from "../../utils/download";

export interface AnalysisScreenProps {
    look: BoardLook;
    /** PGN to load when the page opens (from a finished game or the library). */
    initialPgn?: string | null;
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });
const DEPTHS = [8, 12, 16, 20];
const GRAPH_DEPTHS = [6, 8, 10, 12];

/** A compact depth menu. */
const DepthSelect: React.FC<{ value: number; options: number[]; disabled?: boolean; onChange: (depth: number) => void }> = ({ value, options, disabled, onChange }) => (
    <label className="flex items-center gap-2 text-sm text-muted">
        Depth
        <select
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(Number(e.target.value))}
            className="h-8 rounded-control border border-line bg-bg px-2 text-fg disabled:opacity-50"
        >
            {options.map((d) => (
                <option key={d} value={d}>
                    {d}
                </option>
            ))}
        </select>
    </label>
);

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

    const targets = selected
        ? board.moves({ square: selected as never, verbose: true }).map((m) => ({ square: m.to, capture: Boolean(m.captured) }))
        : [];
    const annotations = notes[fen] ?? NO_ANNOTATIONS;
    const graphPoints = fens.map((f) => evaluation.pointFor(f));

    return (
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-3 py-4 sm:px-5 lg:flex-row lg:items-start lg:justify-center">
            <h1 className="sr-only">Analysis board</h1>
            <div className="mx-auto flex w-full max-w-[min(100%,max(22rem,calc(100dvh-8.5rem)))] flex-col gap-3 lg:mx-0">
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
                        <ArrowUpDown size={14} aria-hidden="true" /> Flip
                    </Button>
                    <Button
                        variant={annotateColor ? "secondary" : "ghost"}
                        size="sm"
                        aria-pressed={annotateColor !== null}
                        onClick={() => setAnnotateColor(annotateColor ? null : "amber")}
                        title="Tap a square to highlight it, or two squares to draw an arrow. With a mouse, right-click and drag (Shift, Ctrl and Alt change the colour)."
                    >
                        <Pencil size={14} aria-hidden="true" /> Annotate
                    </Button>
                </div>
                {annotateColor && (
                    <AnnotationColors
                        value={annotateColor}
                        onChange={setAnnotateColor}
                        onClear={() => setNotes((prev) => ({ ...prev, [fen]: NO_ANNOTATIONS }))}
                    />
                )}

                <Card title="Whole game">
                    {line.moves.length === 0 ? (
                        <p className="text-sm text-muted">Play some moves or load a PGN, then the engine can graph who was ahead after each one.</p>
                    ) : (
                        <EvalGraph points={graphPoints} moves={line.moves.map((m) => m.san)} currentPly={ply} onSelectPly={setPly} />
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                        {graphBusy ? (
                            <>
                                <Button size="sm" onClick={evaluation.cancel}>
                                    <Square size={14} aria-hidden="true" /> Stop
                                </Button>
                                <span role="status" className="text-sm text-muted">
                                    Evaluating {evaluation.progress?.done} / {evaluation.progress?.total}…
                                </span>
                            </>
                        ) : (
                            <Button size="sm" variant="primary" disabled={line.moves.length === 0 || problem !== null} onClick={() => void evaluation.run(fens)}>
                                <LineChart size={14} aria-hidden="true" /> Evaluate game
                            </Button>
                        )}
                        <DepthSelect value={graphDepth} options={GRAPH_DEPTHS} disabled={graphBusy} onChange={setGraphDepth} />
                    </div>
                    {evaluation.error && (
                        <p role="alert" className="mt-2 text-sm text-danger">
                            {evaluation.error}
                        </p>
                    )}
                </Card>
            </div>

            <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[25rem]">
                <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-panel">
                    <section aria-labelledby="engine-title" className="p-4">
                        <div className="flex items-center justify-between gap-3">
                            <h2 id="engine-title" className="font-semibold text-fg">
                                Engine
                            </h2>
                            <span role="status" className={`text-sm ${socket.connection === "open" ? "text-success" : "text-muted"}`}>
                                {CONNECTION_TEXT[socket.connection]}
                            </span>
                        </div>

                        <div className="mt-3 min-h-40">
                            {gameOver ? (
                                <p className="text-sm text-muted">The game is over in this position.</p>
                            ) : problem || socket.error ? (
                                <p role="alert" className="text-sm text-danger">
                                    {problem ?? socket.error}
                                </p>
                            ) : result && score ? (
                                <dl>
                                    <div className="flex items-baseline gap-4">
                                        <dt className="sr-only">Evaluation</dt>
                                        <dd className="font-wide text-5xl text-fg">{formatScore(score)}</dd>
                                        <dt className="sr-only">Best move</dt>
                                        <dd className="font-wide text-2xl text-accent">{pvSan[0] ?? best ?? "\u2014"}</dd>
                                    </div>
                                    <dt className="sr-only">Best line</dt>
                                    <dd className="mt-2 line-clamp-3 min-h-[3.9rem] text-[0.9375rem] leading-snug text-fg" aria-label="Principal variation">
                                        {pvSan.join(" ") || "\u2014"}
                                    </dd>
                                    <div className="mt-3 grid grid-cols-4 gap-2 text-sm">
                                        {[
                                            ["Depth", result.depth ?? "\u2014"],
                                            ["Positions", result.nodes != null ? compact.format(result.nodes) : "\u2014"],
                                            ["Per second", result.nps ? compact.format(result.nps) : "\u2014"],
                                            ["Time", result.time_ms != null ? `${(result.time_ms / 1000).toFixed(2)} s` : "\u2014"],
                                        ].map(([label, value]) => (
                                            <div key={label}>
                                                <dt className="text-subtle">{label}</dt>
                                                <dd className="font-semibold text-fg">{value}</dd>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="mt-3 text-sm text-muted">
                                        <dt className="inline">{socket.running ? "Searching deeper with " : "Mode used: "}</dt>
                                        <dd className="inline">
                                            {socket.running ? options.evalMode : (result.eval_mode ?? "unknown")}
                                            {result.eval_mode === "Hybrid" && result.neural_weight != null && ` ${result.neural_weight}%`}
                                            {result.value_evals ? `, ${result.value_evals.toLocaleString()} network evaluations` : ""}
                                            {result.use_policy ? `, ${result.policy_evals?.toLocaleString() ?? 0} policy calls` : ""}
                                        </dd>
                                    </div>
                                </dl>
                            ) : (
                                <p className="text-sm text-muted">
                                    {live && socket.running ? "Analysing…" : graphBusy ? "Paused while the game is evaluated." : "Start the analysis to see a score and the best line."}
                                </p>
                            )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-3">
                            {socket.connection === "offline" ? (
                                <Button size="sm" variant="primary" onClick={socket.retry}>
                                    Reconnect
                                </Button>
                            ) : (
                                <Button size="sm" variant={live ? "secondary" : "primary"} onClick={toggleLive}>
                                    {live ? <Square size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                                    {live ? "Stop analysis" : "Start analysis"}
                                </Button>
                            )}
                            <DepthSelect value={depth} options={DEPTHS} onChange={setDepth} />
                        </div>
                        <details className="mt-3">
                            <summary className="text-sm font-medium text-muted hover:text-fg">Evaluation settings</summary>
                            <div className="mt-3">
                                <EngineOptionsPicker idPrefix="analysis" value={options} onChange={setOptions} />
                            </div>
                        </details>
                    </section>
                    <div className="border-t border-line">
                        <MoveList moves={line.moves.map((m) => m.san)} viewPly={ply} onViewPly={setPly} className="h-48 lg:h-56" />
                    </div>
                </div>

                <Card title="Load or copy">
                    <label htmlFor="position-input" className="sr-only">
                        FEN or PGN
                    </label>
                    <textarea
                        id="position-input"
                        rows={3}
                        value={fenInput}
                        onChange={(e) => setFenInput(e.target.value)}
                        placeholder="Paste a FEN or PGN…"
                        spellCheck={false}
                        className="w-full rounded-control border border-line bg-bg p-2.5 text-sm text-fg"
                    />
                    {inputError && (
                        <p role="alert" className="text-sm text-danger">
                            {inputError}
                        </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button size="sm" onClick={loadInput} disabled={!fenInput.trim()}>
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
                            <Copy size={14} aria-hidden="true" /> FEN
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => copy(pgn(), "PGN")}>
                            <Copy size={14} aria-hidden="true" /> PGN
                        </Button>
                        <Button size="sm" variant="ghost" aria-label="Download PGN" onClick={() => downloadText("rooksac-analysis.pgn", pgn())}>
                            <Download size={14} aria-hidden="true" />
                        </Button>
                    </div>
                    {notice && (
                        <p role="status" className="mt-2 text-sm text-muted">
                            {notice}
                        </p>
                    )}
                </Card>
            </aside>

            <PromotionDialog
                isOpen={pendingPromotion !== null}
                color={board.turn()}
                pieceSet={look.pieceSet}
                onSelect={(piece) => {
                    if (pendingPromotion) playMove(pendingPromotion.from, pendingPromotion.to, piece);
                    setPendingPromotion(null);
                }}
                onCancel={() => setPendingPromotion(null)}
            />
        </div>
    );
};
