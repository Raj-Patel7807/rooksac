import React from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { useEngineStatus } from "../../hooks/useEngineStatus";
import { EVAL_MODE_INFO } from "../../game/engine";
import type { EvalMode } from "../../api/types";

const REPO = "https://github.com/Raj-Patel7807/rooksac";

const STATE_TEXT = {
    checking: "Checking…",
    ready: "Ready",
    degraded: "Not ready",
    offline: "Server unreachable",
} as const;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <>
            <dt className="text-muted">{label}</dt>
            <dd className="font-mono text-fg">{children}</dd>
        </>
    );
}

/** What the engine is, how it evaluates, and what the server is running right now. */
export const AboutPage: React.FC = () => {
    const { state, health, refresh } = useEngineStatus();
    const details = health?.model_details;

    return (
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-3 sm:p-4">
            <div>
                <h1 className="font-display text-2xl font-semibold text-fg">About RookSac</h1>
                <p className="max-w-2xl text-sm text-muted">
                    A personal learning project: a chess engine written from scratch in C++20, a PyTorch pipeline that trains a network on
                    Lichess games, and this web app. Every part is meant to be understood, tested and measured honestly.
                </p>
            </div>

            <Card title="Live server status">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    <Row label="Engine">{STATE_TEXT[state]}</Row>
                    {health && (
                        <>
                            <Row label="Version">{health.version}</Row>
                            <Row label="Default mode">
                                {health.eval_mode}
                                {health.fallback_active && ` (configured ${health.configured_eval_mode}, falling back)`}
                            </Row>
                            <Row label="Neural model">
                                {health.model_ready
                                    ? `Loaded${details?.blocks != null ? ` · ${details.blocks} blocks × ${details.channels} channels` : ""}`
                                    : "Not loaded"}
                            </Row>
                            {health.model_error && <Row label="Model error">{health.model_error}</Row>}
                            <Row label="Available modes">{health.available_modes.join(", ")}</Row>
                            <Row label="Workers">
                                {health.active_workers} busy of {health.max_workers} · {health.queue_size} queued
                            </Row>
                        </>
                    )}
                </dl>
                <Button size="sm" variant="ghost" className="mt-3" onClick={refresh}>
                    <RefreshCw size={13} /> Check again
                </Button>
            </Card>

            <Card title="Evaluation modes">
                <ul className="flex flex-col gap-3 text-sm">
                    {(Object.keys(EVAL_MODE_INFO) as EvalMode[]).map((mode) => (
                        <li key={mode}>
                            <span className="font-medium text-fg">{EVAL_MODE_INFO[mode].label}.</span>{" "}
                            <span className="text-muted">{EVAL_MODE_INFO[mode].summary}</span>
                        </li>
                    ))}
                    <li>
                        <span className="font-medium text-fg">Policy ordering.</span>{" "}
                        <span className="text-muted">
                            Optional. The network&apos;s move probabilities reorder moves at the root and at deeper interior nodes, which changes
                            which lines are searched first but not the evaluation itself.
                        </span>
                    </li>
                </ul>
                <p className="mt-3 text-sm text-muted">
                    Every analysis reports the mode that was actually used and how many positions went through the network, so a fallback to
                    Classical is visible instead of silent.
                </p>
            </Card>

            <Card title="Honest numbers">
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
                    <li>The network runs in plain C++ inside the search and is roughly a thousand times slower per node than classical evaluation.</li>
                    <li>At equal time it therefore searches far shallower, and in the recorded 20-game test match Hybrid scored below Classical.</li>
                    <li>No Elo rating has been measured. Levels in the Play page set search depth, not a rating.</li>
                    <li>Move generation is verified against a perft suite; the network output matches PyTorch to within 1e-6.</li>
                </ul>
            </Card>

            <Card title="Under the hood">
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
                    <li>Bitboard move generation; alpha-beta with iterative deepening, aspiration windows, PVS, a transposition table, null-move pruning, LMR, killers, history and SEE.</li>
                    <li>Tapered classical evaluation with endgame terms.</li>
                    <li>A residual CNN with policy and value heads, trained offline and exported to a checksummed file.</li>
                    <li>FastAPI backend with a bounded pool of UCI engine processes; React frontend with live analysis over WebSocket.</li>
                </ul>
                <a href={REPO} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">
                    Source code and documentation <ExternalLink size={13} aria-hidden="true" />
                </a>
            </Card>
        </div>
    );
};

export const NotFoundPage: React.FC = () => (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-10 text-center">
        <p className="font-mono text-5xl font-semibold text-accent">404</p>
        <h1 className="font-display text-xl font-semibold text-fg">No such page</h1>
        <p className="text-sm text-muted">The address does not match any page on this site.</p>
        <a href="/" className="text-sm font-medium text-accent hover:underline">
            Go to the home page
        </a>
    </div>
);
