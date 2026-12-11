import React from "react";
import { formatScore } from "../../game/engine";
import type { WhiteScore } from "../../game/engine";

export interface EvalBarProps {
    /** Score from White's point of view, or null when there is no evaluation. */
    score: WhiteScore | null;
    orientation?: "white" | "black";
}

/** Vertical evaluation bar; the white share follows a logistic curve of the centipawn score. */
export const EvalBar: React.FC<EvalBarProps> = ({ score, orientation = "white" }) => {
    let whiteShare = 50;
    if (score?.mate != null) whiteShare = score.mate > 0 ? 100 : 0;
    else if (score?.cp != null) whiteShare = Math.round(100 / (1 + Math.pow(10, -score.cp / 400)));
    const text = score ? formatScore(score) : "—";
    const whiteOnBottom = orientation === "white";

    return (
        <div
            role="meter"
            aria-label={`Evaluation: ${text}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={whiteShare}
            className={`relative flex w-6 shrink-0 self-stretch overflow-hidden rounded-sm border border-stone-700 bg-stone-950 ${whiteOnBottom ? "flex-col-reverse" : "flex-col"}`}
        >
            <div className="w-full bg-stone-200 transition-[height] duration-300" style={{ height: `${whiteShare}%` }} />
            <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center font-mono text-[10px] font-semibold text-amber-300 mix-blend-difference">
                {text}
            </span>
        </div>
    );
};
