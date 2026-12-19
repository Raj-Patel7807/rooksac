import React from "react";
import { Link, navigate } from "../../router";
import type { BoardLook } from "../board/Board";
import { buttonClass } from "../ui/Button";
import { EVAL_MODE_INFO } from "../../game/engine";
import type { EvalMode } from "../../api/types";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { SacrificeReplay } from "./SacrificeReplay";

const STEPS = [
    { title: "List the legal moves", text: "Bitboards generate every move, checked against known node counts down to the last en passant." },
    { title: "Try the promising ones first", text: "Earlier results, captures that win material and moves that worked nearby go to the front." },
    { title: "Look ahead, skip what cannot matter", text: "Alpha-beta search goes one ply deeper each round and drops lines already refuted." },
    { title: "Score the quiet positions", text: "Once the captures settle, the evaluation you picked puts a number on the position." },
];

export const HomePage: React.FC<{ look: BoardLook; onAnalyse: (pgn: string) => void }> = ({ look, onAnalyse }) => {
    const { health } = useEngineStatus();

    return (
        <div className="mx-auto max-w-7xl px-4 sm:px-5">
            <section className="grid items-center gap-x-16 gap-y-10 grid-cols-[minmax(0,1fr)] py-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)] lg:py-12">
                <div>
                    <h1 className="font-wide max-w-[13ch] text-[2.75rem] leading-[1.02] text-fg sm:text-6xl xl:text-7xl">Play an engine that knows when to give up a rook.</h1>
                    <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-muted">
                        RookSac is a chess engine written from scratch in C++. Play against it, put your own games through it, or watch how it
                        thinks, with hand-written rules or a trained neural network judging each position.
                    </p>
                    <div className="mt-8 flex flex-wrap gap-3">
                        <Link to="/play" className={buttonClass("primary", "lg")}>
                            Play RookSac
                        </Link>
                        <Link to="/analysis" className={buttonClass("secondary", "lg")}>
                            Analyse a game
                        </Link>
                    </div>
                </div>
                <SacrificeReplay look={look} onAnalyse={onAnalyse} />
            </section>

            <section aria-labelledby="home-do" className="border-t border-line py-12">
                <h2 id="home-do" className="font-wide text-3xl text-fg">
                    What you can do here
                </h2>
                <dl className="mt-6 grid gap-x-12 gap-y-8 sm:grid-cols-2">
                    <div>
                        <dt className="text-lg font-semibold text-fg">Play the engine</dt>
                        <dd className="mt-1 max-w-[56ch] text-muted">
                            Six levels, with or without a clock. Take moves back, queue a premove, offer a draw, or start from your own position.{" "}
                            <Link to="/play" className="font-medium text-accent underline-offset-4 hover:underline">
                                Start a game
                            </Link>
                        </dd>
                    </div>
                    <div>
                        <dt className="text-lg font-semibold text-fg">Play someone next to you</dt>
                        <dd className="mt-1 max-w-[56ch] text-muted">
                            Two players, one device, real clocks. It works even when the server is down.{" "}
                            <a
                                href="/play#local"
                                onClick={(e) => {
                                    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                                    e.preventDefault();
                                    navigate("/play", { hash: "local" });
                                }}
                                className="font-medium text-accent underline-offset-4 hover:underline"
                            >
                                Set up the board
                            </a>
                        </dd>
                    </div>
                    <div>
                        <dt className="text-lg font-semibold text-fg">Analyse a position or a whole game</dt>
                        <dd className="mt-1 max-w-[56ch] text-muted">
                            Paste a FEN or PGN. The engine reports its score, depth and best line as it searches, and can graph every move of the
                            game.{" "}
                            <Link to="/analysis" className="font-medium text-accent underline-offset-4 hover:underline">
                                Open the analysis board
                            </Link>
                        </dd>
                    </div>
                    <div>
                        <dt className="text-lg font-semibold text-fg">Practise the basic tactics</dt>
                        <dd className="mt-1 max-w-[56ch] text-muted">
                            Forks, pins, skewers, smothered mates and the rook sacrifice, one position each.{" "}
                            <Link to="/learn" className="font-medium text-accent underline-offset-4 hover:underline">
                                Try a puzzle
                            </Link>
                        </dd>
                    </div>
                </dl>
            </section>

            <section aria-labelledby="home-how" className="border-t border-line py-12">
                <h2 id="home-how" className="font-wide text-3xl text-fg">
                    How it picks a move
                </h2>
                <ol className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
                    {STEPS.map((step, i) => (
                        <li key={step.title} className="flex gap-3">
                            <span aria-hidden="true" className="font-wide text-2xl leading-none text-accent">
                                {i + 1}.
                            </span>
                            <div>
                                <h3 className="font-semibold leading-snug text-fg">{step.title}</h3>
                                <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.text}</p>
                            </div>
                        </li>
                    ))}
                </ol>
            </section>

            <section aria-labelledby="home-modes" className="border-t border-line py-12">
                <h2 id="home-modes" className="font-wide text-3xl text-fg">
                    Three ways to judge a position
                </h2>
                <p className="mt-3 max-w-[65ch] text-muted">
                    You choose the evaluation for every game and every analysis, and the result always states which one the engine really used.
                </p>
                <dl className="mt-6 divide-y divide-line border-y border-line">
                    {(Object.keys(EVAL_MODE_INFO) as EvalMode[]).map((mode) => (
                        <div key={mode} className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr_auto] sm:items-baseline sm:gap-6">
                            <dt className="text-lg font-semibold text-fg">{EVAL_MODE_INFO[mode].label}</dt>
                            <dd className="text-muted">{EVAL_MODE_INFO[mode].summary}</dd>
                            {health && (
                                <dd className={`text-sm ${health.available_modes.includes(mode) ? "text-success" : "text-subtle"}`}>
                                    {health.available_modes.includes(mode) ? "Available now" : "No model on this server"}
                                </dd>
                            )}
                        </div>
                    ))}
                </dl>
                <Link to="/about" className="mt-5 inline-block font-medium text-accent underline-offset-4 hover:underline">
                    Read the measurements
                </Link>
            </section>
        </div>
    );
};
