import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { PieceSymbol } from "chess.js";
import {
    ArrowUpDown,
    Copy,
    Download,
    Flag,
    Handshake,
    LineChart,
    Maximize2,
    Minimize2,
    Pencil,
    RotateCcw,
    Undo2,
    X,
} from "lucide-react";
import { Board } from "../board/Board";
import type { BoardLook } from "../board/Board";
import { MoveInput } from "../board/MoveInput";
import { PromotionDialog } from "../board/PromotionDialog";
import { AnnotationColors } from "../board/AnnotationColors";
import { Button } from "../ui/Button";
import { GameOverModal } from "./GameOverModal";
import { DEFAULT_SETUP, GameSetup, parseSetupChoice } from "./GameSetup";
import type { SetupChoice } from "./GameSetup";
import { MoveList } from "./MoveList";
import { PlayerHeader } from "./PlayerHeader";
import { NO_ANNOTATIONS } from "../../game/annotations";
import type { Annotations, MarkColor } from "../../game/annotations";
import { DEFAULT_LEVEL, EVAL_MODE_INFO } from "../../game/engine";
import { remainingMs } from "../../game/clock";
import { isPremoveCandidate, premoveNeedsPromotion, premoveTargets } from "../../game/premove";
import { buildPgn, checkedKingSquare, material, parseTypedMove, pgnDate, resultTag, sideName } from "../../game/rules";
import type { GameResult, StartPosition } from "../../game/rules";
import { TIME_PRESETS, presetLabel } from "../../game/timeControls";
import { STANDARD_START, usePlayGame } from "../../game/usePlayGame";
import type { GameConfig } from "../../game/usePlayGame";
import { usePersistentState } from "../../hooks/usePersistentState";
import type { SavedGame } from "../../api/types";
import type { UserSettings } from "../../settings";
import { downloadText } from "../../utils/download";
import { soundFx } from "../../utils/sound";

export interface PlayScreenProps {
    settings: UserSettings;
    onSaveGame: (game: SavedGame) => void;
    /** Opens a PGN on the Analysis page. */
    onAnalyse?: (pgn: string) => void;
    /** Pre-selects the opponent when arriving from a link such as "Play a friend". */
    initialMode?: "engine" | "local";
}

function toConfig(setup: SetupChoice, start: StartPosition, random: () => number = Math.random): GameConfig {
    const preset = TIME_PRESETS.find((p) => p.id === setup.timeControlId);
    return {
        mode: setup.mode,
        humanColor: setup.side === "random" ? (random() < 0.5 ? "w" : "b") : setup.side,
        level: setup.level,
        timeControl: preset ? { baseMinutes: preset.baseMinutes, incrementSeconds: preset.incrementSeconds } : null,
        engine: setup.engine,
        start,
    };
}

function resultTitle(result: GameResult, config: GameConfig): string {
    if (result.winner === null) return "Draw";
    if (config.mode === "engine") return result.winner === config.humanColor ? "You won" : "RookSac won";
    return `${sideName(result.winner)} won`;
}

function engineLabel(config: GameConfig): string {
    const { evalMode, neuralWeight } = config.engine;
    return evalMode === "Hybrid" ? `Hybrid ${neuralWeight}%` : EVAL_MODE_INFO[evalMode].label;
}

export const PlayScreen: React.FC<PlayScreenProps> = ({ settings, onSaveGame, onAnalyse, initialMode }) => {
    const [setup, setSetup] = usePersistentState<SetupChoice>(
        "rooksac.setup.v1",
        { ...DEFAULT_SETUP, level: DEFAULT_LEVEL },
        (v) => parseSetupChoice(v, DEFAULT_LEVEL),
    );
    // Until "Start game" the board is idle: a local-mode placeholder never triggers engine moves.
    const game = usePlayGame({ ...toConfig({ ...setup, mode: "local" }, STANDARD_START), humanColor: "w", timeControl: null });
    const { config } = game;
    const [showSetup, setShowSetup] = useState(true);
    const [started, setStarted] = useState(false);
    const [flipped, setFlipped] = useState(false);
    const [viewPly, setViewPly] = useState<number | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; premove: boolean } | null>(null);
    const [dismissedResult, setDismissedResult] = useState<GameResult | null>(null);
    const [savedResult, setSavedResult] = useState<GameResult | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    // Annotations belong to the position they were drawn on; a new position starts clean.
    const [marked, setMarked] = useState<{ key: string; annotations: Annotations }>({ key: "", annotations: NO_ANNOTATIONS });
    const [annotateColor, setAnnotateColor] = useState<MarkColor | null>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const boardArea = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (initialMode) setSetup((s) => (s.mode === initialMode ? s : { ...s, mode: initialMode }));
    }, [initialMode, setSetup]);

    useEffect(() => soundFx.setEnabled(settings.soundEnabled), [settings.soundEnabled]);

    // Sounds for every new move and for the end of the game.
    const lastMove = game.moves[game.moves.length - 1];
    const playedCount = useRef(0);
    useEffect(() => {
        if (game.moves.length > playedCount.current && lastMove) {
            if (lastMove.san.endsWith("+") || lastMove.san.endsWith("#")) soundFx.playCheck();
            else if (lastMove.captured) soundFx.playCapture();
            else soundFx.playMove();
        }
        playedCount.current = game.moves.length;
    }, [game.moves.length, lastMove]);
    useEffect(() => {
        if (game.result) soundFx.playGameOver();
    }, [game.result]);


    useEffect(() => {
        const onChange = () => setFullscreen(document.fullscreenElement === boardArea.current);
        document.addEventListener("fullscreenchange", onChange);
        return () => document.removeEventListener("fullscreenchange", onChange);
    }, []);

    const shownPly = viewPly ?? game.moves.length;
    const markKey = `${game.fen}|${viewPly}`;
    const annotations = marked.key === markKey ? marked.annotations : NO_ANNOTATIONS;
    const setAnnotations = (next: Annotations) => setMarked({ key: markKey, annotations: next });
    const isLive = shownPly === game.moves.length;
    const shownFen = game.fens[shownPly] ?? game.fen;
    const shownBoard = useMemo(() => new Chess(shownFen), [shownFen]);
    const mat = useMemo(() => material(shownBoard), [shownBoard]);
    const canInteract = isLive && game.isHumanTurn && !showSetup;
    const canPremove = isLive && !showSetup && settings.premoves && game.canPremove && game.engine.state === "thinking";

    // Arrow keys step through the game; Escape cancels a premove.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
            if (e.key === "Escape" && game.premove) game.cancelPremove();
            if (showSetup || game.moves.length === 0) return;
            if (e.key === "ArrowLeft") setViewPly(Math.max(0, shownPly - 1));
            else if (e.key === "ArrowRight") setViewPly(shownPly + 1 >= game.moves.length ? null : shownPly + 1);
            else return;
            e.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [game, shownPly, showSetup]);

    const baseOrientation = config.mode === "engine" ? config.humanColor : "w";
    const bottom = flipped ? (baseOrientation === "w" ? "b" : "w") : baseOrientation;
    const top = bottom === "w" ? "b" : "w";

    const playerName = (side: "w" | "b") =>
        config.mode === "local" ? sideName(side) : side === config.humanColor ? "You" : `RookSac (level ${config.level})`;
    const clockFor = (side: "w" | "b") => (game.clock ? remainingMs(game.clock, side, game.now) : null);

    const queuePremove = (from: string, to: string, promotion?: PieceSymbol): boolean => {
        if (!isPremoveCandidate(game.fen, from, to, config.humanColor)) return false;
        if (!promotion && premoveNeedsPromotion(game.fen, from, to, config.humanColor)) {
            setPendingPromotion({ from, to, premove: true });
            return false;
        }
        game.queuePremove({ from, to, promotion });
        setSelected(null);
        return false; // the piece stays put until the premove is played
    };

    const attempt = (from: string, to: string, promotion?: string): boolean => {
        if (canPremove) return queuePremove(from, to, promotion as PieceSymbol | undefined);
        const outcome = game.tryMove(from, to, promotion);
        if (outcome === "needs-promotion") {
            setPendingPromotion({ from, to, premove: false });
            return false;
        }
        if (outcome === "moved") {
            setSelected(null);
            return true;
        }
        return false;
    };

    const ownPieceAt = (square: string) => {
        const piece = shownBoard.get(square as never);
        if (!piece) return false;
        return canPremove ? piece.color === config.humanColor : piece.color === game.turn;
    };

    const onSquareClick = (square: string) => {
        if (!canInteract && !canPremove) return;
        if (selected && selected !== square && attempt(selected, square)) return;
        if (pendingPromotion) return;
        setSelected(ownPieceAt(square) && square !== selected ? square : null);
    };

    const onTypedMove = (text: string): string | null => {
        if (!canInteract) return "It is not your turn.";
        const move = parseTypedMove(game.currentGame(), text);
        if (!move) return `"${text.trim()}" is not a legal move here.`;
        return game.tryMove(move.from, move.to, move.promotion) === "moved" ? null : "That move could not be played.";
    };

    const start = (position: StartPosition | null) => {
        game.newGame(toConfig(setup, position ?? STANDARD_START));
        setShowSetup(false);
        setStarted(true);
        setViewPly(null);
        setSelected(null);
        setPendingPromotion(null);
        setDismissedResult(null);
        setSavedResult(null);
        setNotice(null);
        setFlipped(false);
    };

    const pgnHeaders = (): Record<string, string> => ({
        Event: config.mode === "engine" ? "RookSac engine game" : "RookSac local game",
        Site: "RookSac",
        Date: pgnDate(),
        White: config.mode === "engine" ? (config.humanColor === "w" ? "Player" : `RookSac level ${config.level}`) : "White",
        Black: config.mode === "engine" ? (config.humanColor === "b" ? "Player" : `RookSac level ${config.level}`) : "Black",
        Result: resultTag(game.result),
        ...(config.timeControl
            ? { TimeControl: `${config.timeControl.baseMinutes * 60}+${config.timeControl.incrementSeconds}` }
            : {}),
        ...(game.result ? { Termination: game.result.reason } : {}),
    });
    const currentPgn = () =>
        buildPgn(
            game.moves.map((m) => m.san),
            pgnHeaders(),
            game.startFen,
        );

    const saveGame = () => {
        const headers = pgnHeaders();
        onSaveGame({
            id: `${Date.now()}`,
            date: headers.Date,
            pgn: currentPgn(),
            white: headers.White,
            black: headers.Black,
            result: headers.Result,
        });
        setSavedResult(game.result);
        setNotice("Game saved to your library.");
    };

    const copy = async (text: string, what: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setNotice(`${what} copied to the clipboard.`);
        } catch {
            setNotice("Copy failed: the browser blocked clipboard access.");
        }
    };

    const offerDraw = () => {
        if (!game.offerDraw()) setNotice("RookSac declined the draw: its last evaluation does not favour you enough.");
    };

    const toggleFullscreen = async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await boardArea.current?.requestFullscreen();
        } catch {
            setNotice("Fullscreen is not available in this browser.");
        }
    };

    const last = isLive ? lastMove : game.moves[shownPly - 1];
    const targetSquares = selected
        ? canPremove
            ? premoveTargets(game.fen, selected, config.humanColor).map((sq) => ({ square: sq, capture: false }))
            : settings.showLegalMoves
              ? game.legalTargets(selected).map((sq) => ({ square: sq, capture: Boolean(shownBoard.get(sq as never)) }))
              : []
        : [];

    const engineThinking = game.engine.state === "thinking";
    const header = (side: "w" | "b") => (
        <PlayerHeader
            name={playerName(side)}
            note={engineThinking && side !== config.humanColor ? "thinking" : undefined}
            isEngine={config.mode === "engine" && side !== config.humanColor}
            timeMs={clockFor(side)}
            isActive={!game.result && game.clock?.running === side}
            captured={mat.capturedBy[side]}
            capturedColor={side === "w" ? "b" : "w"}
            advantage={side === "w" ? mat.balance : -mat.balance}
        />
    );

    const statusText = game.result
        ? `${resultTitle(game.result, config)}: ${game.result.reason}`
        : engineThinking
          ? "RookSac is thinking…"
          : `${sideName(game.turn)} to move`;
    const info = game.lastEngineInfo;
    const look: BoardLook = settings;
    const fullscreenSupported = typeof document !== "undefined" && document.fullscreenEnabled;

    return (
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-3 py-2 sm:px-5 lg:flex-row lg:items-start lg:justify-center lg:py-3">
            <h1 className="sr-only">Play</h1>
            <div
                ref={boardArea}
                className={`mx-auto flex w-full flex-col lg:mx-0 ${fullscreen ? "h-full items-center justify-center bg-bg p-4" : "max-w-[min(100%,max(20rem,calc(100dvh-13.5rem)))]"}`}
            >
                <div className={fullscreen ? "w-full max-w-[min(100%,calc(100dvh-11rem))]" : "w-full"}>
                    {header(top)}
                    <Board
                        id="play-board"
                        label={`Game board, ${sideName(game.turn)} to move`}
                        fen={shownFen}
                        orientation={bottom === "w" ? "white" : "black"}
                        look={look}
                        canDrag={(color) => (canInteract && color === game.turn) || (canPremove && color === config.humanColor)}
                        onPieceDrop={(from, to) => attempt(from, to)}
                        onSquareClick={onSquareClick}
                        highlights={{
                            lastMove: last && settings.highlightLastMove ? { from: last.from, to: last.to } : null,
                            checkSquare: checkedKingSquare(shownBoard),
                            selected,
                            targets: targetSquares,
                            premove: isLive && game.premove ? game.premove : null,
                        }}
                        annotations={annotations}
                        onAnnotationsChange={setAnnotations}
                        clearAnnotationsOnLeftClick
                        onRightClick={() => {
                            if (!game.premove) return false;
                            game.cancelPremove();
                            return true;
                        }}
                        annotateColor={annotateColor}
                    />
                    {header(bottom)}
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                        <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
                            {isLive ? statusText : `Viewing move ${shownPly} of ${game.moves.length}`}
                        </p>
                        <div className="flex items-center gap-1">
                            <Button
                                variant={annotateColor ? "secondary" : "ghost"}
                                size="sm"
                                aria-pressed={annotateColor !== null}
                                onClick={() => setAnnotateColor(annotateColor ? null : "amber")}
                                title="Annotate: tap a square to highlight it, or two squares to draw an arrow. With a mouse, right-click and drag."
                            >
                                <Pencil size={14} aria-hidden="true" /> Annotate
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setFlipped((f) => !f)} aria-label="Flip board">
                                <ArrowUpDown size={14} aria-hidden="true" /> Flip
                            </Button>
                            {fullscreenSupported && (
                                <Button variant="ghost" size="sm" onClick={toggleFullscreen} aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen board"}>
                                    {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                                </Button>
                            )}
                        </div>
                    </div>
                    {annotateColor && <AnnotationColors value={annotateColor} onChange={setAnnotateColor} onClear={() => setAnnotations(NO_ANNOTATIONS)} />}
                    {game.premove && isLive && (
                        <div className="mt-2 flex items-center justify-between gap-3 rounded-control bg-raised px-3 py-1.5 text-sm">
                            <span>
                                Premove queued: <span className="font-semibold">{game.premove.from}-{game.premove.to}</span>
                                {game.premove.promotion ? `=${game.premove.promotion.toUpperCase()}` : ""}
                            </span>
                            <Button size="sm" variant="ghost" onClick={game.cancelPremove} aria-label="Cancel premove">
                                <X size={14} /> Cancel
                            </Button>
                        </div>
                    )}
                    {game.premoveNotice && (
                        <p role="status" className="mt-2 text-sm text-muted">
                            {game.premoveNotice}
                        </p>
                    )}
                    {game.engine.state === "error" && (
                        <div role="alert" className="mt-2 flex items-center justify-between gap-3 rounded-control border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
                            <span>Engine unavailable: {game.engine.message}</span>
                            <Button size="sm" onClick={game.retryEngine}>
                                Retry
                            </Button>
                        </div>
                    )}
                </div>
            </div>

            <aside className="w-full shrink-0 lg:w-[25rem] lg:pt-12">
                {showSetup ? (
                    <GameSetup value={setup} onChange={setSetup} onStart={start} onBack={started ? () => setShowSetup(false) : undefined} />
                ) : (
                    <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-panel">
                        <div className="border-b border-line px-4 py-3">
                            <h2 className="font-semibold text-fg">
                                {config.mode === "engine" ? `RookSac, level ${config.level}` : "Two players"}
                                <span className="font-normal text-muted">, {config.timeControl ? presetLabel(config.timeControl) : "no clock"}</span>
                            </h2>
                            {config.mode === "engine" && (
                                <p className="mt-0.5 text-sm text-muted" aria-label="Last engine search">
                                    {info
                                        ? `Last move: ${info.eval_mode ?? "unknown"} evaluation, depth ${info.depth ?? "?"}, ${info.nodes?.toLocaleString() ?? "?"} positions`
                                        : `${engineLabel(config)} evaluation`}
                                    {info?.value_evals ? `, ${info.value_evals.toLocaleString()} by the network` : ""}
                                    {info?.use_policy ? `, move order from ${info.policy_evals?.toLocaleString() ?? 0} policy calls` : ""}
                                </p>
                            )}
                        </div>
                        <MoveList moves={game.moves.map((m) => m.san)} viewPly={shownPly} onViewPly={(p) => setViewPly(p === game.moves.length ? null : p)} />
                        <div className="border-t border-line p-4">
                            <MoveInput onSubmit={onTypedMove} disabled={!canInteract} />
                            <div className="mt-4 grid grid-cols-3 gap-2">
                                {!game.result ? (
                                    <>
                                        <Button onClick={game.takeBack} disabled={!game.canTakeBack} title="Available in untimed games" className="!px-2">
                                            <Undo2 size={16} aria-hidden="true" /> Take back
                                        </Button>
                                        <Button onClick={offerDraw} disabled={engineThinking} className="!px-2">
                                            <Handshake size={16} aria-hidden="true" /> {config.mode === "local" ? "Agree draw" : "Offer draw"}
                                        </Button>
                                        <Button variant="danger" onClick={game.resign} className="!px-2">
                                            <Flag size={16} aria-hidden="true" /> Resign
                                        </Button>
                                    </>
                                ) : (
                                    <>
                                        <Button variant="primary" onClick={() => setShowSetup(true)} className="!px-2">
                                            New game
                                        </Button>
                                        <Button onClick={() => onAnalyse?.(currentPgn())} disabled={!onAnalyse} className="!px-2">
                                            <LineChart size={16} aria-hidden="true" /> Analyse
                                        </Button>
                                        <Button onClick={saveGame} disabled={savedResult === game.result} className="!px-2">
                                            {savedResult === game.result ? "Saved" : "Save game"}
                                        </Button>
                                    </>
                                )}
                            </div>
                            <div className="-mx-2.5 mt-3 flex flex-wrap">
                                {!game.result && (
                                    <Button size="sm" variant="ghost" onClick={() => setShowSetup(true)}>
                                        <RotateCcw size={14} aria-hidden="true" /> New game
                                    </Button>
                                )}
                                <Button size="sm" variant="ghost" onClick={() => copy(shownFen, "FEN")}>
                                    <Copy size={14} aria-hidden="true" /> Copy FEN
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => copy(currentPgn(), "PGN")}>
                                    <Copy size={14} aria-hidden="true" /> Copy PGN
                                </Button>
                                <Button size="sm" variant="ghost" aria-label="Download PGN" onClick={() => downloadText(`rooksac-${pgnDate().replace(/\./g, "-")}.pgn`, currentPgn())}>
                                    <Download size={14} aria-hidden="true" />
                                </Button>
                            </div>
                            {notice && (
                                <p role="status" className="mt-2 text-sm text-fg">
                                    {notice}
                                </p>
                            )}
                        </div>
                    </div>
                )}
            </aside>

            <PromotionDialog
                isOpen={pendingPromotion !== null}
                color={pendingPromotion?.premove ? config.humanColor : game.turn}
                pieceSet={settings.pieceSet}
                onSelect={(piece) => {
                    if (pendingPromotion?.premove) queuePremove(pendingPromotion.from, pendingPromotion.to, piece);
                    else if (pendingPromotion) attempt(pendingPromotion.from, pendingPromotion.to, piece);
                    setPendingPromotion(null);
                }}
                onCancel={() => setPendingPromotion(null)}
            />
            <GameOverModal
                isOpen={game.result !== null && dismissedResult !== game.result}
                title={game.result ? resultTitle(game.result, config) : ""}
                reason={game.result?.reason ?? ""}
                score={resultTag(game.result)}
                onAnalyse={onAnalyse && (() => onAnalyse(currentPgn()))}
                onNewGame={() => {
                    setDismissedResult(game.result);
                    setShowSetup(true);
                }}
                onClose={() => setDismissedResult(game.result)}
            />
        </div>
    );
};
