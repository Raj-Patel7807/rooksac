import React from "react";

const ROOK = "M6 4.5h5v3.6h2.8V4.5h4.4v3.6H21V4.5h5v7.7l-2.8 2.6v8.7l3.3 2.7v2.3h-21v-2.3l3.3-2.7v-8.7L6 12.2z";

/** The RookSac mark: a rook whose arrow slits spell "!!", the notation for a brilliant sacrifice. */
export const LogoMark: React.FC<{ size?: number; className?: string }> = ({ size = 32, className = "" }) => (
    <svg width={size} height={size} viewBox="4 3 24 27" aria-hidden="true" className={className}>
        <path className="fill-accent" d={ROOK} />
        <g className="fill-bg">
            <rect x="12.3" y="15" width="2.7" height="5.6" rx="1" />
            <rect x="17" y="15" width="2.7" height="5.6" rx="1" />
            <rect x="12.3" y="21.9" width="2.7" height="2.7" rx="1.35" />
            <rect x="17" y="21.9" width="2.7" height="2.7" rx="1.35" />
        </g>
    </svg>
);

export const Logo: React.FC = () => (
    <span className="inline-flex items-center gap-2">
        <LogoMark size={30} />
        <span className="font-wide text-lg text-fg">RookSac</span>
    </span>
);
