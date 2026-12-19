import React from "react";
import { RefreshCw } from "lucide-react";
import { Button, buttonClass } from "../ui/Button";
import { Card } from "../ui/Card";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { EVAL_MODE_INFO, MEASUREMENTS } from "../../game/engine";
import { Link } from "../../router";
import type { EvalMode } from "../../api/types";

const STATE_TEXT = {
    checking: "Checking\u2026",
    ready: "Ready",
    degraded: "Not ready",
    offline: "Server unreachable",
} as const;

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
    <section className="max-w-[65ch] border-t border-line py-8 leading-relaxed text-muted">
        <h2 className="font-wide mb-3 text-2xl text-fg">{title}</h2>
        {children}
    </section>
);

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <div className="flex justify-between gap-4 border-b border-line/60 py-2 last:border-0">
        <dt className="text-muted">{label}</dt>
        <dd className="text-right font-medium text-fg">{children}</dd>
    </div>
);

/** What the engine is, how it evaluates, and what the server is running right now. */
export const AboutPage: React.FC = () => {
    const { state, health, refresh } = useEngineStatus();
    const details = health?.model_details;

    return (
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-5">
            <h1 className="font-wide text-3xl text-fg sm:text-4xl">About the engine</h1>
            <p className="mt-2 max-w-[65ch] text-lg text-muted">
                A personal project: a chess engine written from scratch in C++20, a training pipeline that learns from public Lichess games,
                and this site.
            </p>
            <div className="mt-8 grid items-start gap-x-16 gap-y-8 lg:grid-cols-[1fr_22rem]">
                <div className="order-2 lg:order-1">
                    <Section title="Search">
                        <p>
                            RookSac looks one half-move deeper each round. Alpha-beta pruning skips lines that cannot change the result, a
                            transposition table remembers positions reached by another route, and captures are followed to the end so a piece is
                            never counted as safe in the middle of an exchange.
                        </p>
                    </Section>
                    <Section title="Evaluation">
                        <dl className="space-y-3">
                            {(Object.keys(EVAL_MODE_INFO) as EvalMode[]).map((mode) => (
                                <div key={mode}>
                                    <dt className="font-semibold text-fg">{EVAL_MODE_INFO[mode].label}</dt>
                                    <dd>{EVAL_MODE_INFO[mode].summary}</dd>
                                </div>
                            ))}
                            <div>
                                <dt className="font-semibold text-fg">Policy move ordering</dt>
                                <dd>
                                    An optional second network that has seen which moves strong players chose. It changes which moves are searched
                                    first, not how positions are scored.
                                </dd>
                            </div>
                        </dl>
                        <p className="mt-4">
                            Every result states the mode that was used and how many positions the network scored. If the server has no model, the
                            neural modes are switched off here rather than silently replaced.
                        </p>
                    </Section>
                    <Section title="Measured, not claimed">
                        <ul className="list-disc space-y-2 pl-5">
                            {MEASUREMENTS.map((m) => (
                                <li key={m}>{m}</li>
                            ))}
                        </ul>
                    </Section>
                </div>
                <div className="order-1 lg:order-2">
                    <Card title="This server">
                        <dl className="text-sm">
                            <Row label="Engine">{STATE_TEXT[state]}</Row>
                            {health && (
                                <>
                                    <Row label="Version">{health.version}</Row>
                                    <Row label="Default mode">
                                        {health.eval_mode}
                                        {health.fallback_active && ` (configured ${health.configured_eval_mode})`}
                                    </Row>
                                    <Row label="Neural model">{health.model_ready ? "Loaded" : "Not loaded"}</Row>
                                    {details?.value_hidden != null && <Row label="Value network">{details.value_hidden} units per side</Row>}
                                    {details?.blocks != null && (
                                        <Row label="Policy network">
                                            {details.blocks} blocks of {details.channels} channels
                                        </Row>
                                    )}
                                    {health.model_error && <Row label="Model error">{health.model_error}</Row>}
                                    <Row label="Available modes">{health.available_modes.join(", ")}</Row>
                                    <Row label="Busy workers">
                                        {health.active_workers} of {health.max_workers}
                                    </Row>
                                    <Row label="Waiting requests">{health.queue_size}</Row>
                                </>
                            )}
                        </dl>
                        <Button size="sm" className="mt-3" onClick={refresh}>
                            <RefreshCw size={14} aria-hidden="true" /> Check again
                        </Button>
                    </Card>
                </div>
            </div>
        </div>
    );
};

export const NotFoundPage: React.FC = () => (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-20 text-center">
        <p className="font-wide text-7xl text-accent">404??</p>
        <h1 className="font-wide text-2xl text-fg">No such page</h1>
        <p className="text-muted">In chess notation, ?? marks a blunder. This address does not match any page here.</p>
        <Link to="/" className={`mt-2 ${buttonClass("primary")}`}>
            Go to the home page
        </Link>
    </div>
);
