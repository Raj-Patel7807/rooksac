import React, { useEffect, useRef } from "react";
import { Button } from "../ui/Button";

export interface GameOverModalProps {
    isOpen: boolean;
    title: string;
    reason: string;
    onNewGame: () => void;
    onClose: () => void;
}

/** Result dialog. Focus moves into it on open; Escape closes it so the game can be reviewed. */
export const GameOverModal: React.FC<GameOverModalProps> = ({ isOpen, title, reason, onNewGame, onClose }) => {
    const firstButton = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        if (isOpen) firstButton.current?.focus();
    }, [isOpen]);
    if (!isOpen) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onKeyDown={(e) => e.key === "Escape" && onClose()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="game-over-title"
                aria-describedby="game-over-reason"
                className="w-full max-w-xs rounded-lg border border-stone-700 bg-stone-900 p-6 text-center shadow-2xl"
            >
                <h2 id="game-over-title" className="text-xl font-semibold text-stone-50">
                    {title}
                </h2>
                <p id="game-over-reason" className="mt-1 text-sm text-stone-400">
                    {reason}
                </p>
                <div className="mt-6 flex flex-col gap-2">
                    <Button ref={firstButton} variant="primary" onClick={onNewGame}>
                        New game
                    </Button>
                    <Button variant="secondary" onClick={onClose}>
                        Review game
                    </Button>
                </div>
            </div>
        </div>
    );
};
