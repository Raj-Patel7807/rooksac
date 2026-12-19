import React, { useState } from "react";

export interface GraphPoint {
    /** White's share in [0, 1]: 0.5 is equal, 1 is winning for White. */
    share: number;
    /** Score as text, e.g. "+0.35" or "M3". */
    label: string;
}

export interface EvalGraphProps {
    /** One entry per ply from the start position; null where no evaluation exists yet. */
    points: (GraphPoint | null)[];
    /** Move names by ply, used in the readout: moves[0] leads to points[1]. */
    moves?: string[];
    currentPly: number;
    onSelectPly: (ply: number) => void;
}

const W = 600;
const H = 120;

/**
 * Evaluation over the game, from engine searches of each position. White's advantage is
 * the light area above the middle line. Pointing reads a position, clicking jumps to it.
 */
export const EvalGraph: React.FC<EvalGraphProps> = ({ points, moves = [], currentPly, onSelectPly }) => {
    const [hoverPly, setHoverPly] = useState<number | null>(null);
    const n = points.length;
    if (n < 2) return null;
    const x = (ply: number) => (ply / (n - 1)) * W;
    const y = (share: number) => (1 - share) * H;

    // Segments of consecutive known points, so missing evaluations leave gaps.
    const segments: { ply: number; share: number }[][] = [];
    points.forEach((p, ply) => {
        if (!p) return;
        const last = segments[segments.length - 1];
        if (last && last[last.length - 1].ply === ply - 1) last.push({ ply, share: p.share });
        else segments.push([{ ply, share: p.share }]);
    });

    const known = points.filter(Boolean).length;
    const shown = hoverPly ?? currentPly;
    const point = points[shown];
    const moveName = shown === 0 ? "Start" : `${Math.ceil(shown / 2)}${shown % 2 === 1 ? "." : "\u2026"} ${moves[shown - 1] ?? ""}`;
    const plyAt = (e: React.MouseEvent<SVGSVGElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        return Math.max(0, Math.min(n - 1, Math.round(((e.clientX - box.left) / box.width) * (n - 1))));
    };

    return (
        <figure>
            <figcaption className="mb-2 flex justify-between gap-4 text-sm">
                <span className="text-fg">
                    {moveName}: <span className="font-semibold">{point ? point.label : "not evaluated"}</span>
                </span>
                <span className="text-subtle">
                    {known} of {n} positions evaluated
                </span>
            </figcaption>
            <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                className="block h-28 w-full cursor-pointer rounded-sm bg-[#0b0f1c]"
                role="img"
                aria-label={`Evaluation graph: ${known} of ${n} positions evaluated`}
                onMouseMove={(e) => setHoverPly(plyAt(e))}
                onMouseLeave={() => setHoverPly(null)}
                onClick={(e) => onSelectPly(plyAt(e))}
            >
                {segments.map((seg, i) => (
                    <path
                        key={i}
                        d={`M${x(seg[0].ply)},${H} ${seg.map((p) => `L${x(p.ply)},${y(p.share)}`).join(" ")} L${x(seg[seg.length - 1].ply)},${H} Z`}
                        fill="#f4f5fa"
                    />
                ))}
                <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="#8791b5" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                {hoverPly !== null && (
                    <line x1={x(hoverPly)} x2={x(hoverPly)} y1={0} y2={H} stroke="#8791b5" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                )}
                <line x1={x(currentPly)} x2={x(currentPly)} y1={0} y2={H} stroke="#e0a800" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
        </figure>
    );
};
