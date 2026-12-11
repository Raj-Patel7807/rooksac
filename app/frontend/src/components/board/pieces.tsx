/**
 * Piece sets besides react-chessboard's bundled Staunton-style set ("classic").
 *
 * - geometric: an original flat set drawn for RookSac from simple shapes.
 * - glyph: the Unicode chess symbols rendered with the system font, so no font or image
 *   asset is shipped. Text presentation (U+FE0E) stops phones from drawing them as emoji.
 *
 * Every piece is a 45x45 SVG, the size react-chessboard's own pieces use.
 */
import type { CSSProperties } from "react";
import type { PieceRenderObject } from "react-chessboard";
import type { PieceSet } from "../../settings";

type Kind = "P" | "N" | "B" | "R" | "Q" | "K";
const KINDS: Kind[] = ["P", "N", "B", "R", "Q", "K"];

const INK = { w: { fill: "#f5f2ea", stroke: "#1d1e21", detail: "#1d1e21" }, b: { fill: "#2a2c31", stroke: "#0c0d0f", detail: "#e9e5dc" } };

/** Body shapes of the geometric set; each piece also gets a base plate. */
const GEOMETRIC: Record<Kind, { body: string; detail?: string; dots?: [number, number, number][] }> = {
    P: { body: "M17 34 19.5 23h6L28 34Z", dots: [[22.5, 17, 5.5]] },
    R: { body: "M14 9h4v3.5h2.8V9h3.4v3.5H27V9h4v8l-3 2.5V34H17V19.5L14 17Z", detail: "M17 19.5h11" },
    B: {
        body: "M22.5 8c5.5 4.5 7.5 9 7.5 13 0 4-3 6.5-7.5 6.5S15 25 15 21c0-4 2-8.5 7.5-13ZM19.5 27.5h6l2.5 6.5H17Z",
        detail: "M25 14.5 21 19.5",
        dots: [[22.5, 7, 2]],
    },
    N: {
        body: "M15 34c0-5 2.5-8.5 6-10.5-3 .5-6.5.5-8.5-1.5-1.5-2 0-5.5 4-8l2-5.5 3.5 4c6.5.5 10.5 5.5 10.5 13.5V34Z",
        dots: [[18.6, 17.4, 1.3]],
    },
    Q: {
        body: "M12 30 10.5 14.5l6.5 7.5 5.5-11 5.5 11 6.5-7.5L33 30Z M13.5 30h18v4h-18Z",
        dots: [[10.5, 13, 2], [22.5, 9.5, 2], [34.5, 13, 2]],
    },
    K: {
        body: "M14 30c-2-6 0-12 8.5-14 8.5 2 10.5 8 8.5 14ZM13.5 30h18v4h-18ZM21 5h3v4h3.5v3H24v4h-3v-4h-3.5V9H21Z",
    },
};

function geometricPiece(color: "w" | "b", kind: Kind) {
    const ink = INK[color];
    const shape = GEOMETRIC[kind];
    const isDot = (i: number) => kind === "N" && i === 0;
    return (props?: { svgStyle?: CSSProperties }) => (
        <svg viewBox="0 0 45 45" width="100%" height="100%" style={props?.svgStyle} aria-hidden="true">
            <g fill={ink.fill} stroke={ink.stroke} strokeWidth={1.5} strokeLinejoin="round">
                <rect x="11.5" y="34" width="22" height="4.5" rx="1.5" />
                <path d={shape.body} />
                {shape.dots?.map(([cx, cy, r], i) => (
                    <circle key={i} cx={cx} cy={cy} r={r} fill={isDot(i) ? ink.detail : ink.fill} stroke={isDot(i) ? "none" : ink.stroke} />
                ))}
            </g>
            {shape.detail && <path d={shape.detail} stroke={ink.detail} strokeWidth={1.5} strokeLinecap="round" fill="none" />}
        </svg>
    );
}

const GLYPHS: Record<Kind, string> = { K: "♚", Q: "♛", R: "♜", B: "♝", N: "♞", P: "♟" };

function glyphPiece(color: "w" | "b", kind: Kind) {
    const ink = INK[color];
    return (props?: { svgStyle?: CSSProperties }) => (
        <svg viewBox="0 0 45 45" width="100%" height="100%" style={props?.svgStyle} aria-hidden="true">
            <text
                x="22.5"
                y="24"
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="38"
                fontFamily='"Segoe UI Symbol", "Noto Sans Symbols 2", "DejaVu Sans", "Apple Symbols", serif'
                fill={ink.fill}
                stroke={color === "w" ? ink.stroke : "#8d8a83"}
                strokeWidth={color === "w" ? 1.2 : 0.6}
                paintOrder="stroke"
            >
                {GLYPHS[kind] + "︎"}
            </text>
        </svg>
    );
}

function buildSet(make: (color: "w" | "b", kind: Kind) => PieceRenderObject[string]): PieceRenderObject {
    const set: PieceRenderObject = {};
    for (const color of ["w", "b"] as const) for (const kind of KINDS) set[`${color}${kind}`] = make(color, kind);
    return set;
}

const SETS: Partial<Record<PieceSet, PieceRenderObject>> = {
    geometric: buildSet(geometricPiece),
    glyph: buildSet(glyphPiece),
};

/** Piece renderers for a set, or undefined for react-chessboard's default pieces. */
export function piecesFor(set: PieceSet): PieceRenderObject | undefined {
    return SETS[set];
}
