import React from "react";

export interface ButtonProps extends React.ComponentProps<"button"> {
    variant?: "primary" | "secondary" | "danger" | "ghost";
    size?: "sm" | "md";
}

const VARIANTS = {
    primary: "bg-amber-400 text-stone-950 hover:bg-amber-300",
    secondary: "bg-stone-800 text-stone-100 hover:bg-stone-700 border border-stone-700",
    danger: "bg-stone-800 text-red-300 hover:bg-red-950 border border-stone-700 hover:border-red-800",
    ghost: "text-stone-300 hover:bg-stone-800 hover:text-stone-50",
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
        className={`inline-flex items-center justify-center rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-stone-950 disabled:opacity-40 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
        {...props}
    >
        {children}
    </button>
);
