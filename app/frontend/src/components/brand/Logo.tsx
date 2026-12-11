import React from "react";

/** The RookSac mark: a crenellated rook on a rounded tile, the same drawing as the favicon. */
export const LogoMark: React.FC<{ size?: number; className?: string }> = ({ size = 32, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={className}>
        <rect width="32" height="32" rx="7" className="fill-raised" />
        <path className="fill-accent" d="M9 7h3v3h2.5V7h3v3H20V7h3v6l-2 2v7l2 2v2H9v-2l2-2v-7l-2-2z" />
        <path className="fill-raised" d="M13 15.5h6v1.6h-6z" />
    </svg>
);

export const Logo: React.FC<{ size?: number }> = ({ size = 32 }) => (
    <span className="inline-flex items-center gap-2.5">
        <LogoMark size={size} />
        <span className="font-display text-lg font-semibold tracking-tight text-fg">
            Rook<span className="text-accent">Sac</span>
        </span>
    </span>
);
