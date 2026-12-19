import React from "react";
import { MARK_COLORS } from "../../game/annotations";
import type { MarkColor } from "../../game/annotations";
import { Button } from "../ui/Button";

export interface AnnotationColorsProps {
    value: MarkColor;
    onChange: (color: MarkColor) => void;
    onClear: () => void;
}

/** Colour swatches for drawing on the board, shown while annotating. */
export const AnnotationColors: React.FC<AnnotationColorsProps> = ({ value, onChange, onClear }) => (
    <div className="mt-1 flex items-center gap-2">
        {MARK_COLORS.map((c) => (
            <button
                key={c.id}
                type="button"
                aria-label={`${c.label} marks`}
                aria-pressed={value === c.id}
                onClick={() => onChange(c.id)}
                className={`h-7 w-7 rounded-full border-2 ${value === c.id ? "border-fg" : "border-transparent"}`}
                style={{ backgroundColor: c.arrow }}
            />
        ))}
        <Button variant="ghost" size="sm" onClick={onClear}>
            Clear marks
        </Button>
    </div>
);
