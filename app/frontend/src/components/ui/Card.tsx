import React, { useId } from "react";

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
    title?: string;
}

/** Panel surface used across screens; renders a labelled section when titled. */
export const Card: React.FC<CardProps> = ({ title, children, className = "", ...props }) => {
    const headingId = useId();
    return (
        <section aria-labelledby={title ? headingId : undefined} className={`rounded-panel border border-line bg-surface p-4 shadow-panel ${className}`} {...props}>
            {title && (
                <h2 id={headingId} className="mb-3 text-base font-semibold text-fg">
                    {title}
                </h2>
            )}
            {children}
        </section>
    );
};
