import React from "react";

export interface GraphPoint {
    /** White's share in [0, 1]: 0.5 is equal, 1 is winning for White. */
    share: number;
    /** Score as text, e.g. "+0.35" or "M3". */
    label: string;
}

export interface EvalGraphProps {
    /** One entry per ply from the start position; null where no evaluation exists yet. */
    points: (GraphPoint | null)[];
    currentPly: number;
    onSelectPly: (ply: number) => void;
}

const W = 600;
const H = 120;

/**
 * Evaluation over the game, from engine searches of each position. White's advantage is
 * the light area above the middle line. Clicking jumps to that position.
 */
export const EvalGraph: React.FC<EvalGraphProps> = ({ points, currentPly, onSelectPly }) => {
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
    const current = points[currentPly];

    return (
        <figure className="flex flex-col gap-1">
            <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                className="h-28 w-full cursor-pointer rounded-control border border-line bg-[#2a2c31]"
                role="img"
                aria-label={`Evaluation graph: ${known} of ${n} positions evaluated`}
                onClick={(e) => {
                    const box = e.currentTarget.getBoundingClientRect();
                    onSelectPly(Math.round(((e.clientX - box.left) / box.width) * (n - 1)));
                }}
            >
                {segments.map((seg, i) => (
                    <path
                        key={i}
                        d={`M${x(seg[0].ply)},${H} ${seg.map((p) => `L${x(p.ply)},${y(p.share)}`).join(" ")} L${x(seg[seg.length - 1].ply)},${H} Z`}
                        fill="#ece9e1"
                    />
                ))}
                <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="#8a8780" strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
                <line x1={x(currentPly)} x2={x(currentPly)} y1={0} y2={H} stroke="var(--rs-accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
            <figcaption className="flex justify-between text-xs text-subtle">
                <span>
                    {known} / {n} positions
                </span>
                <span>{current ? `Move ${currentPly}: ${current.label}` : "No evaluation for this position"}</span>
            </figcaption>
        </figure>
    );
};
