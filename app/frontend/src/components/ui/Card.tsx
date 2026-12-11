import React from "react";

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
    title?: string;
}

/** Panel surface used across screens; renders a labelled section when titled. */
export const Card: React.FC<CardProps> = ({ title, children, className = "", ...props }) => {
    const headingId = title ? `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : undefined;
    return (
        <section
            aria-labelledby={headingId}
            className={`rounded-lg border border-stone-800 bg-stone-900 p-4 ${className}`}
            {...props}
        >
            {title && (
                <h2 id={headingId} className="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
                    {title}
                </h2>
            )}
            {children}
        </section>
    );
};
