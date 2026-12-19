import React, { useEffect, useRef } from "react";

export interface DialogProps {
    label: string;
    onClose: () => void;
    children: React.ReactNode;
}

/**
 * Modal dialog. Focus moves to its first button, Tab stays inside, Escape closes it, and
 * focus returns to where it was when it closes.
 */
export const Dialog: React.FC<DialogProps> = ({ label, onClose, children }) => {
    const panel = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        const previous = document.activeElement as HTMLElement | null;
        panel.current?.querySelector("button")?.focus();
        return () => previous?.focus?.();
    }, []);

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
        }
        if (e.key !== "Tab") return;
        const buttons = [...(panel.current?.querySelectorAll("button") ?? [])];
        const edge = e.shiftKey ? buttons[0] : buttons[buttons.length - 1];
        if (document.activeElement === edge) {
            e.preventDefault();
            buttons[e.shiftKey ? buttons.length - 1 : 0]?.focus();
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex animate-backdrop items-center justify-center overscroll-contain bg-black/60 p-4" onKeyDown={onKeyDown}>
            <div
                ref={panel}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                className="animate-dialog rounded-panel border border-line bg-surface p-6 text-center shadow-dialog"
            >
                {children}
            </div>
        </div>
    );
};
