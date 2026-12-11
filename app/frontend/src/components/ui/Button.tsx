import React from "react";

export interface ButtonProps extends React.ComponentProps<"button"> {
    variant?: "primary" | "secondary" | "danger" | "ghost";
    size?: "sm" | "md";
}

const VARIANTS = {
    primary: "bg-accent text-on-accent hover:bg-accent-strong",
    secondary: "bg-raised text-fg hover:bg-line border border-line",
    danger: "bg-raised text-danger hover:bg-danger/15 border border-line hover:border-danger/60",
    ghost: "text-muted hover:bg-raised hover:text-fg",
};

const SIZES = {
    sm: "h-8 px-2.5 text-xs gap-1.5",
    md: "h-10 px-4 text-sm gap-2",
};

export const Button: React.FC<ButtonProps> = ({
    children,
    variant = "secondary",
    size = "md",
    className = "",
    type = "button",
    ...props
}) => (
    <button
        type={type}
        className={`inline-flex items-center justify-center rounded-control font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
        {...props}
    >
        {children}
    </button>
);
