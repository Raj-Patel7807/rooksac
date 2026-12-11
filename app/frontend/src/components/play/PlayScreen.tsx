import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { ArrowUpDown, Flag, Handshake, Loader2, RotateCcw, Undo2 } from "lucide-react";
import { Board } from "../board/Board";
import { MoveInput } from "../board/MoveInput";
import { PromotionDialog } from "../board/PromotionDialog";
import { Button } from "../ui/Button";
import { GameOverModal } from "./GameOverModal";
import { GameSetup } from "./GameSetup";
import type { SetupChoice } from "./GameSetup";
import { MoveList } from "./MoveList";
import { PlayerHeader } from "./PlayerHeader";
import { DEFAULT_LEVEL, ENGINE_LEVELS } from "../../game/engine";
import { remainingMs } from "../../game/clock";
import { buildPgn, checkedKingSquare, material, parseTypedMove, pgnDate, resultTag, sideName } from "../../game/rules";
import type { GameResult } from "../../game/rules";
import { TIME_PRESETS, presetLabel } from "../../game/timeControls";
import { usePlayGame } from "../../game/usePlayGame";
import type { GameConfig } from "../../game/usePlayGame";
import { usePersistentState } from "../../hooks/usePersistentState";
import type { SavedGame, UserSettings } from "../../api/types";
import { soundFx } from "../../utils/sound";

export interface PlayScreenProps {
    settings: UserSettings;
    onSaveGame: (game: SavedGame) => void;
}

const DEFAULT_SETUP: SetupChoice = { mode: "engine", side: "w", level: DEFAULT_LEVEL, timeControlId: "none" };

function isSetupChoice(v: unknown): v is SetupChoice {
    const s = v as SetupChoice;
    return (
        typeof v === "object" &&
        v !== null &&
        (s.mode === "engine" || s.mode === "local") &&
        ["w", "b", "random"].includes(s.side) &&
        ENGINE_LEVELS.some((l) => l.level === s.level) &&
        (s.timeControlId === "none" || TIME_PRESETS.some((p) => p.id === s.timeControlId))
    );
}

function toConfig(setup: SetupChoice, random: () => number = Math.random): GameConfig {
    const preset = TIME_PRESETS.find((p) => p.id === setup.timeControlId);
    return {
        mode: setup.mode,
        humanColor: setup.side === "random" ? (random() < 0.5 ? "w" : "b") : setup.side,
        level: setup.level,
        timeControl: preset ? { baseMinutes: preset.baseMinutes, incrementSeconds: preset.incrementSeconds } : null,
    };
}

function resultTitle(result: GameResult, config: GameConfig): string {
    if (result.winner === null) return "Draw";
    if (config.mode === "engine") return result.winner === config.humanColor ? "You won" : "RookSac won";
    return `${sideName(result.winner)} won`;
}

export const PlayScreen: React.FC<PlayScreenProps> = ({ settings, onSaveGame }) => {
    const [setup, setSetup] = usePersistentState<SetupChoice>("rooksac.setup.v1", DEFAULT_SETUP, isSetupChoice);
    // Until "Start game" the board is idle: a local-mode placeholder never triggers engine moves.
    const game = usePlayGame({ mode: "local", humanColor: "w", level: setup.level, timeControl: null });
    const { config } = game;
    const [showSetup, setShowSetup] = useState(true);
    const [flipped, setFlipped] = useState(false);
    const [viewPly, setViewPly] = useState<number | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(null);
    const [dismissedResult, setDismissedResult] = useState<GameResult | null>(null);
    const [savedResult, setSavedResult] = useState<GameResult | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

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

    const shownPly = viewPly ?? game.moves.length;
    const isLive = shownPly === game.moves.length;
    const shownFen = game.fens[shownPly] ?? game.fen;
    const shownBoard = useMemo(() => new Chess(shownFen), [shownFen]);
    const mat = useMemo(() => material(shownBoard), [shownBoard]);
    const canInteract = isLive && game.isHumanTurn && !showSetup;

    const baseOrientation = config.mode === "engine" ? config.humanColor : "w";
    const bottom = flipped ? (baseOrientation === "w" ? "b" : "w") : baseOrientation;
    const top = bottom === "w" ? "b" : "w";

    const playerName = (side: "w" | "b") =>
        config.mode === "local" ? sideName(side) : side === config.humanColor ? "You" : `RookSac (level ${config.level})`;
    const clockFor = (side: "w" | "b") => (game.clock ? remainingMs(game.clock, side, game.now) : null);

    const attempt = (from: string, to: string, promotion?: string): boolean => {
        const outcome = game.tryMove(from, to, promotion);
        if (outcome === "needs-promotion") {
            setPendingPromotion({ from, to });
            return false;
        }
        if (outcome === "moved") {
            setSelected(null);
            return true;
        }
        return false;
    };

    const onSquareClick = (square: string) => {
        if (!canInteract) return;
        if (selected && selected !== square && attempt(selected, square)) return;
        if (pendingPromotion) return;
        const piece = game.currentGame().get(square as never);
        setSelected(piece && piece.color === game.turn && square !== selected ? square : null);
    };

    const onTypedMove = (text: string): string | null => {
        if (!canInteract) return "It is not your turn.";
        const move = parseTypedMove(game.currentGame(), text);
        if (!move) return `"${text.trim()}" is not a legal move here.`;
        return game.tryMove(move.from, move.to, move.promotion) === "moved" ? null : "That move could not be played.";
    };

    const start = () => {
        game.newGame(toConfig(setup));
        setShowSetup(false);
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
    const currentPgn = () => buildPgn(game.moves.map((m) => m.san), pgnHeaders());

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

    const copyPgn = async () => {
        try {
            await navigator.clipboard.writeText(currentPgn());
            setNotice("PGN copied to the clipboard.");
        } catch {
            setNotice("Copy failed: the browser blocked clipboard access.");
        }
    };

    const last = isLive ? lastMove : game.moves[shownPly - 1];
    const targets =
        selected && settings.showLegalMoves
            ? game.legalTargets(selected).map((sq) => ({ square: sq, capture: Boolean(shownBoard.get(sq as never)) }))
            : [];

    const header = (side: "w" | "b") => (
        <PlayerHeader
            name={playerName(side)}
            isEngine={config.mode === "engine" && side !== config.humanColor}
            timeMs={clockFor(side)}
            isActive={!game.result && game.clock?.running === side}
            captured={mat.capturedBy[side]}
            capturedColor={side === "w" ? "b" : "w"}
            advantage={side === "w" ? mat.balance : -mat.balance}
        />
    );

    const engineThinking = game.engine.state === "thinking";
    const statusText = game.result
        ? `${resultTitle(game.result, config)}: ${game.result.reason}`
        : engineThinking
          ? "RookSac is thinking…"
          : `${sideName(game.turn)} to move`;

    return (
        <div className="mx-auto flex max-w-6xl flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:items-start lg:justify-center">
            <div className="mx-auto flex w-full max-w-[min(100%,calc(100vh-10rem),640px)] flex-col">
                {header(top)}
                <Board
                    id="play-board"
                    label={`Game board, ${sideName(game.turn)} to move`}
                    fen={shownFen}
                    orientation={bottom === "w" ? "white" : "black"}
                    theme={settings.boardTheme}
                    showCoordinates={settings.showCoordinates}
                    draggableColor={canInteract ? game.turn : null}
                    onPieceDrop={(from, to) => canInteract && attempt(from, to)}
                    onSquareClick={onSquareClick}
                    highlights={{
                        lastMove: last ? { from: last.from, to: last.to } : null,
                        checkSquare: checkedKingSquare(shownBoard),
                        selected,
                        targets,
                    }}
                />
                {header(bottom)}
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-stone-300">
                        {engineThinking && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                        {isLive ? statusText : `Viewing move ${shownPly} of ${game.moves.length}`}
                    </p>
                    <Button variant="ghost" size="sm" onClick={() => setFlipped((f) => !f)} aria-label="Flip board">
                        <ArrowUpDown size={14} /> Flip
                    </Button>
                </div>
                {game.engine.state === "error" && (
                    <div role="alert" className="mt-2 flex items-center justify-between gap-3 rounded-md border border-red-900 bg-red-950/50 px-3 py-2 text-sm text-red-200">
                        <span>Engine unavailable: {game.engine.message}</span>
                        <Button size="sm" onClick={game.retryEngine}>
                            Retry
                        </Button>
                    </div>
                )}
            </div>

            <aside className="flex w-full flex-col gap-3 lg:w-96">
                {showSetup ? (
                    <GameSetup value={setup} onChange={setSetup} onStart={start} />
                ) : (
                    <>
                        <div className="flex items-center justify-between text-sm text-stone-400">
                            <span>
                                {config.mode === "engine" ? `vs RookSac · level ${config.level}` : "Two players"}
                                {" · "}
                                {config.timeControl ? presetLabel(config.timeControl) : "untimed"}
                            </span>
                        </div>
                        <MoveList moves={game.moves.map((m) => m.san)} viewPly={shownPly} onViewPly={(p) => setViewPly(p === game.moves.length ? null : p)} />
                        <MoveInput onSubmit={onTypedMove} disabled={!canInteract} />
                        <div className="grid grid-cols-2 gap-2">
                            {!game.result ? (
                                <>
                                    <Button variant="danger" onClick={game.resign}>
                                        <Flag size={15} /> Resign
                                    </Button>
                                    {config.mode === "local" ? (
                                        <Button onClick={game.agreeDraw}>
                                            <Handshake size={15} /> Agree draw
                                        </Button>
                                    ) : (
                                        <Button onClick={game.takeBack} disabled={!game.canTakeBack} title="Available in untimed games">
                                            <Undo2 size={15} /> Take back
                                        </Button>
                                    )}
                                </>
                            ) : (
                                <>
                                    <Button onClick={saveGame} disabled={savedResult === game.result}>
                                        Save game
                                    </Button>
                                    <Button onClick={copyPgn}>Copy PGN</Button>
                                </>
                            )}
                            <Button variant="primary" className="col-span-2" onClick={() => setShowSetup(true)}>
                                <RotateCcw size={15} /> New game
                            </Button>
                        </div>
                        {notice && (
                            <p role="status" className="text-sm text-stone-400">
                                {notice}
                            </p>
                        )}
                    </>
                )}
            </aside>

            <PromotionDialog
                isOpen={pendingPromotion !== null}
                color={game.turn}
                onSelect={(piece) => {
                    if (pendingPromotion) attempt(pendingPromotion.from, pendingPromotion.to, piece);
                    setPendingPromotion(null);
                }}
                onCancel={() => setPendingPromotion(null)}
            />
            <GameOverModal
                isOpen={game.result !== null && dismissedResult !== game.result}
                title={game.result ? resultTitle(game.result, config) : ""}
                reason={game.result?.reason ?? ""}
                onNewGame={() => {
                    setDismissedResult(game.result);
                    setShowSetup(true);
                }}
                onClose={() => setDismissedResult(game.result)}
            />
        </div>
    );
};
