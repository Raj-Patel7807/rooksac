import React from "react";
import { formatScore, whiteShare } from "../../game/engine";
import type { WhiteScore } from "../../game/engine";

export interface EvalBarProps {
    /** Score from White's point of view, or null when there is no evaluation. */
    score: WhiteScore | null;
    orientation?: "white" | "black";
}

/** Vertical evaluation bar; the white share follows a logistic curve of the centipawn score. */
export const EvalBar: React.FC<EvalBarProps> = ({ score, orientation = "white" }) => {
    const share = Math.round(whiteShare(score) * 100);
    const text = score ? formatScore(score) : "\u2014";
    const whiteAhead = share >= 50;
    // The number sits at the end that belongs to the side that is ahead.
    const atBottom = whiteAhead === (orientation === "white");

    return (
        <div
            role="meter"
            aria-label={`Evaluation: ${text}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={share}
            className="relative w-7 shrink-0 self-stretch overflow-hidden rounded-sm bg-[#0b0f1c]"
        >
            <div
                className={`absolute inset-x-0 h-full bg-[#f4f5fa] transition-transform duration-300 ease-out ${orientation === "white" ? "origin-bottom" : "origin-top"}`}
                style={{ transform: `scaleY(${share / 100})` }}
            />
            {score && (
                <span
                    className={`absolute inset-x-0 py-1 text-center text-[0.6875rem] font-semibold tracking-tight ${atBottom ? "bottom-0" : "top-0"} ${whiteAhead ? "text-[#0b0f1c]" : "text-[#f4f5fa]"}`}
                >
                    {text.replace(/^[+-]/, "").replace(/(\.\d)\d$/, "$1")}
                </span>
            )}
        </div>
    );
};
