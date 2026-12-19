import React from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends React.ComponentProps<"button"> {
    variant?: ButtonVariant;
    size?: ButtonSize;
}

const VARIANTS: Record<ButtonVariant, string> = {
    primary: "bg-accent text-on-accent font-semibold hover:bg-accent-strong",
    secondary: "bg-raised text-fg hover:bg-line",
    danger: "bg-raised text-danger hover:bg-danger/20",
    ghost: "text-muted hover:bg-raised hover:text-fg",
};

const SIZES: Record<ButtonSize, string> = {
    sm: "h-8 px-2.5 text-[0.8125rem] gap-1.5",
    md: "h-10 px-4 text-sm gap-2",
    lg: "h-12 px-6 text-base gap-2",
};

/** Button styling, shared with links that look like buttons. */
export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md"): string {
    return `inline-flex shrink-0 items-center whitespace-nowrap justify-center rounded-control font-medium transition-[background-color,color,transform] duration-100 active:translate-y-px disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant]} ${SIZES[size]}`;
}

export const Button: React.FC<ButtonProps> = ({ variant, size, className = "", type = "button", ...props }) => (
    <button type={type} className={`${buttonClass(variant, size)} ${className}`} {...props} />
);
