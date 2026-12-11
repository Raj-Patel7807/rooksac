import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { PlayScreen } from "./components/play/PlayScreen";
import { GamesScreen } from "./components/games/GamesScreen";
import { SettingsScreen } from "./components/settings/SettingsScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { apiClient } from "./api/client";
import { DEFAULT_SETTINGS } from "./api/types";
import type { SavedGame, UserSettings } from "./api/types";
import { usePersistentState } from "./hooks/usePersistentState";

// Analysis is the least-used view; load it on demand.
const AnalysisScreen = lazy(() => import("./components/analysis/AnalysisScreen").then((m) => ({ default: m.AnalysisScreen })));

export type TabType = "play" | "analysis" | "games" | "settings";

const TABS: { id: TabType; label: string }[] = [
    { id: "play", label: "Play" },
    { id: "analysis", label: "Analysis" },
    { id: "games", label: "Games" },
    { id: "settings", label: "Settings" },
];

const MAX_SAVED_GAMES = 100;

function isSettings(v: unknown): v is UserSettings {
    const s = v as UserSettings;
    return (
        typeof v === "object" &&
        v !== null &&
        ["green", "wood", "slate"].includes(s.boardTheme) &&
        typeof s.showLegalMoves === "boolean" &&
        typeof s.showCoordinates === "boolean" &&
        typeof s.soundEnabled === "boolean"
    );
}

function isSavedGames(v: unknown): v is SavedGame[] {
    return Array.isArray(v) && v.every((g) => typeof g === "object" && g !== null && typeof g.id === "string" && typeof g.pgn === "string");
}

type BackendState = "checking" | "ready" | "degraded" | "offline";

const BACKEND_TEXT: Record<BackendState, string> = {
    checking: "Checking engine…",
    ready: "Engine ready",
    degraded: "Engine unavailable",
    offline: "Server offline",
};

export const App: React.FC = () => {
    const [activeTab, setActiveTab] = useState<TabType>("play");
    const [settings, setSettings] = usePersistentState<UserSettings>("rooksac.settings.v2", DEFAULT_SETTINGS, isSettings);
    const [games, setGames] = usePersistentState<SavedGame[]>("rooksac.games.v1", [], isSavedGames);
    const [analysisPgn, setAnalysisPgn] = useState<string | null>(null);
    const [backend, setBackend] = useState<BackendState>("checking");

    const checkBackend = useCallback(async (signal?: AbortSignal) => {
        try {
            const health = await apiClient.getHealth(signal);
            setBackend(health.engine_ready ? "ready" : "degraded");
        } catch {
            if (!signal?.aborted) setBackend("offline");
        }
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        apiClient
            .getHealth(controller.signal)
            .then((health) => setBackend(health.engine_ready ? "ready" : "degraded"))
            .catch(() => {
                if (!controller.signal.aborted) setBackend("offline");
            });
        return () => controller.abort();
    }, []);

    const addGame = (game: SavedGame) => setGames((prev) => [game, ...prev.filter((g) => g.id !== game.id)].slice(0, MAX_SAVED_GAMES));

    return (
        <div className="flex min-h-screen flex-col bg-stone-950 text-stone-100">
            <header className="z-40 border-b border-stone-800 bg-stone-950/95 sm:sticky sm:top-0">
                <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
                    <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-400 text-lg text-stone-950">
                            ♜
                        </span>
                        <h1 className="text-base font-semibold tracking-tight">RookSac</h1>
                    </div>
                    <nav aria-label="Main">
                        <div role="tablist" className="flex gap-1">
                            {TABS.map((tab) => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    id={`tab-${tab.id}`}
                                    aria-selected={activeTab === tab.id}
                                    aria-controls="main-panel"
                                    onClick={() => setActiveTab(tab.id)}
                                    className={`h-9 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                                        activeTab === tab.id ? "bg-stone-800 text-stone-50" : "text-stone-400 hover:bg-stone-900 hover:text-stone-200"
                                    }`}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>
                    </nav>
                    <button
                        type="button"
                        onClick={() => void checkBackend()}
                        title="Check the server again"
                        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-stone-400 hover:bg-stone-900"
                    >
                        <span
                            aria-hidden="true"
                            className={`h-2 w-2 rounded-full ${backend === "ready" ? "bg-emerald-400" : backend === "checking" ? "bg-stone-500" : "bg-red-400"}`}
                        />
                        <span role="status">{BACKEND_TEXT[backend]}</span>
                    </button>
                </div>
            </header>

            {(backend === "offline" || backend === "degraded") && (
                <div role="alert" className="border-b border-red-900 bg-red-950/60 px-4 py-2 text-center text-sm text-red-200">
                    {backend === "offline"
                        ? "The server cannot be reached. Two-player games still work; engine games and analysis need the server."
                        : "The server is up but its engine is not ready. Engine games and analysis will fail until it recovers."}
                </div>
            )}

            <main id="main-panel" role="tabpanel" aria-labelledby={`tab-${activeTab}`} className="flex-1">
                <ErrorBoundary>
                    {/* Play stays mounted so a game in progress survives tab switches. */}
                    <div hidden={activeTab !== "play"}>
                        <PlayScreen settings={settings} onSaveGame={addGame} />
                    </div>
                    {activeTab === "analysis" && (
                        <Suspense fallback={<p className="p-6 text-center text-sm text-stone-400">Loading analysis…</p>}>
                            <AnalysisScreen
                                key={analysisPgn ?? "empty"}
                                boardTheme={settings.boardTheme}
                                showCoordinates={settings.showCoordinates}
                                initialPgn={analysisPgn}
                            />
                        </Suspense>
                    )}
                    {activeTab === "games" && (
                        <GamesScreen
                            games={games}
                            onAddGame={addGame}
                            onDeleteGame={(id) => setGames((prev) => prev.filter((g) => g.id !== id))}
                            onOpenInAnalysis={(pgn) => {
                                setAnalysisPgn(pgn);
                                setActiveTab("analysis");
                            }}
                        />
                    )}
                    {activeTab === "settings" && <SettingsScreen settings={settings} onUpdateSettings={setSettings} />}
                </ErrorBoundary>
            </main>
        </div>
    );
};

export default App;
