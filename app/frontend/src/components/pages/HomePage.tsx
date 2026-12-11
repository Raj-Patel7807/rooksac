import React from "react";
import { BookOpen, Cpu, LineChart, Swords, Users } from "lucide-react";
import { Chessboard } from "react-chessboard";
import { Link, navigate } from "../../router";
import { piecesFor } from "../board/pieces";
import type { BoardLook } from "../board/Board";
import { BOARD_THEMES } from "../../settings";
import { useEngineStatus } from "../../hooks/useEngineStatus";

// A position from the Italian Game, shown as decoration only.
const HERO_FEN = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2P2N2/PP1P1PPP/RNBQK2R w KQkq - 1 5";

const ACTIONS = [
    { to: "/play", hash: undefined, icon: Swords, title: "Play the engine", text: "Choose a level, a time control and how RookSac evaluates positions." },
    { to: "/play", hash: "local", icon: Users, title: "Play a friend", text: "Two players on one device, with clocks and PGN export." },
    { to: "/analysis", hash: undefined, icon: LineChart, title: "Analyse", text: "Paste a FEN or PGN, watch live engine lines and graph a whole game." },
    { to: "/learn", hash: undefined, icon: BookOpen, title: "Learn tactics", text: "Short exercises on forks, pins, skewers and mates." },
] as const;

export const HomePage: React.FC<{ look: BoardLook }> = ({ look }) => {
    const { state, health } = useEngineStatus();
    const theme = BOARD_THEMES.find((t) => t.id === look.boardTheme) ?? BOARD_THEMES[0];
    const engineLine =
        state === "ready"
            ? `Engine online · ${health?.eval_mode ?? "Classical"} evaluation${health?.model_ready ? " · neural model loaded" : ""}`
            : state === "checking"
              ? "Checking the engine…"
              : "Engine unavailable: two-player games still work.";

    return (
        <div className="mx-auto flex max-w-6xl flex-col gap-12 p-4 sm:p-6">
            <section className="grid items-center gap-8 md:grid-cols-[1.1fr_1fr]">
                <div className="flex flex-col gap-5">
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">Every sacrifice has a purpose</p>
                    <h1 className="font-display text-4xl font-semibold leading-tight text-fg sm:text-5xl">A chess engine built from scratch, ready to play.</h1>
                    <p className="max-w-xl text-base text-muted">
                        RookSac is a C++20 alpha-beta engine with a hand-written evaluation and an optional neural network trained on Lichess
                        games. Play it, analyse with it, or read how it works.
                    </p>
                    <div className="flex flex-wrap gap-3">
                        <Link
                            to="/play"
                            className="inline-flex h-11 items-center gap-2 rounded-control bg-accent px-5 text-sm font-semibold text-on-accent hover:bg-accent-strong"
                        >
                            <Swords size={16} aria-hidden="true" /> Play now
                        </Link>
                        <Link
                            to="/analysis"
                            className="inline-flex h-11 items-center gap-2 rounded-control border border-line bg-raised px-5 text-sm font-medium text-fg hover:bg-line"
                        >
                            <LineChart size={16} aria-hidden="true" /> Open analysis
                        </Link>
                    </div>
                    <p className="flex items-center gap-2 text-sm text-muted">
                        <span
                            aria-hidden="true"
                            className={`h-2 w-2 rounded-full ${state === "ready" ? "bg-success" : state === "checking" ? "bg-subtle" : "bg-danger"}`}
                        />
                        {engineLine}
                    </p>
                </div>
                <div aria-hidden="true" className="pointer-events-none mx-auto w-full max-w-md overflow-hidden rounded-card shadow-board">
                    <Chessboard
                        options={{
                            id: "home-hero",
                            position: HERO_FEN,
                            pieces: piecesFor(look.pieceSet),
                            showNotation: false,
                            allowDragging: false,
                            darkSquareStyle: { backgroundColor: theme.dark },
                            lightSquareStyle: { backgroundColor: theme.light },
                        }}
                    />
                </div>
            </section>

            <section aria-labelledby="home-start" className="flex flex-col gap-4">
                <h2 id="home-start" className="font-display text-xl font-semibold text-fg">
                    Start here
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {ACTIONS.map((a) => (
                        <a
                            key={a.title}
                            href={a.to + (a.hash ? `#${a.hash}` : "")}
                            onClick={(e) => {
                                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                                e.preventDefault();
                                navigate(a.to, { hash: a.hash });
                            }}
                            className="group flex flex-col gap-2 rounded-card border border-line bg-surface p-4 transition-colors hover:border-accent"
                        >
                            <a.icon size={20} className="text-accent" aria-hidden="true" />
                            <span className="font-medium text-fg">{a.title}</span>
                            <span className="text-sm text-muted">{a.text}</span>
                        </a>
                    ))}
                </div>
            </section>

            <section aria-labelledby="home-engine" className="grid gap-4 rounded-card border border-line bg-surface p-5 md:grid-cols-[auto_1fr]">
                <Cpu size={28} className="text-accent" aria-hidden="true" />
                <div className="flex flex-col gap-2">
                    <h2 id="home-engine" className="font-display text-xl font-semibold text-fg">
                        Three ways to evaluate
                    </h2>
                    <p className="text-sm text-muted">
                        <strong className="text-fg">Classical</strong> uses hand-tuned material, mobility, king safety and pawn terms and is the
                        default. <strong className="text-fg">Neural</strong> replaces it with the trained network, and{" "}
                        <strong className="text-fg">Hybrid</strong> blends the two. The network is far slower per position, so it searches much
                        less deeply; the About page has the measured numbers.
                    </p>
                    <Link to="/about" className="text-sm font-medium text-accent hover:underline">
                        How RookSac works →
                    </Link>
                </div>
            </section>
        </div>
    );
};
