import React from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

export interface GameOverModalProps {
    isOpen: boolean;
    title: string;
    reason: string;
    /** Score as written on a scoresheet: 1-0, 0-1 or 1/2-1/2. */
    score: string;
    onNewGame: () => void;
    onAnalyse?: () => void;
    onClose: () => void;
}

/** Result dialog. Escape closes it so the game can be reviewed. */
export const GameOverModal: React.FC<GameOverModalProps> = ({ isOpen, title, reason, score, onNewGame, onAnalyse, onClose }) => {
    if (!isOpen) return null;
    return (
        <Dialog label={title} onClose={onClose}>
            <p className="font-wide text-5xl text-accent">{score.replaceAll("1/2", "\u00bd").replace("-", "\u2013")}</p>
            <h2 className="font-wide mt-3 text-xl text-fg">{title}</h2>
            <p className="mt-1 text-sm text-muted">{reason}</p>
            <div className="mt-6 flex w-60 flex-col gap-2">
                <Button variant="primary" onClick={onNewGame}>
                    New game
                </Button>
                {onAnalyse && <Button onClick={onAnalyse}>Analyse this game</Button>}
                <Button variant="ghost" onClick={onClose}>
                    Review game
                </Button>
            </div>
        </Dialog>
    );
};
