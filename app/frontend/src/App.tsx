import React, { Suspense, lazy, useEffect, useState } from "react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { PlayScreen } from "./components/play/PlayScreen";
import { GamesScreen } from "./components/games/GamesScreen";
import { SettingsScreen } from "./components/settings/SettingsScreen";
import { HomePage } from "./components/pages/HomePage";
import { LearnPage } from "./components/pages/LearnPage";
import { AboutPage, NotFoundPage } from "./components/pages/AboutPage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Logo } from "./components/brand/Logo";
import type { SavedGame } from "./api/types";
import { DEFAULT_SETTINGS, parseSettings } from "./settings";
import { usePersistentState } from "./hooks/usePersistentState";
import { EngineStatusContext, useEngineStatusSource } from "./hooks/useEngineStatus";
import type { ServerState } from "./hooks/useEngineStatus";
import { Link, isRoute, navigate, usePath } from "./router";
import type { Route } from "./router";

// Analysis is the heaviest page; load it on demand.
const AnalysisScreen = lazy(() => import("./components/analysis/AnalysisScreen").then((m) => ({ default: m.AnalysisScreen })));

const NAV: { to: Route; label: string }[] = [
    { to: "/play", label: "Play" },
    { to: "/analysis", label: "Analysis" },
    { to: "/learn", label: "Learn" },
    { to: "/games", label: "Games" },
    { to: "/settings", label: "Settings" },
    { to: "/about", label: "About" },
];

const TITLES: Record<Route, string> = {
    "/": "RookSac",
    "/play": "Play · RookSac",
    "/analysis": "Analysis · RookSac",
    "/learn": "Learn · RookSac",
    "/games": "Games · RookSac",
    "/settings": "Settings · RookSac",
    "/about": "About · RookSac",
};

const MAX_SAVED_GAMES = 100;

function parseSavedGames(v: unknown): SavedGame[] | null {
    return Array.isArray(v) && v.every((g) => typeof g === "object" && g !== null && typeof g.id === "string" && typeof g.pgn === "string")
        ? (v as SavedGame[])
        : null;
}

const STATUS_TEXT: Record<ServerState, string> = {
    checking: "Checking engine…",
    ready: "Engine ready",
    degraded: "Engine unavailable",
    offline: "Server offline",
};

function useSystemDark(): boolean {
    const query = "(prefers-color-scheme: dark)";
    const [dark, setDark] = useState(() => typeof window.matchMedia !== "function" || window.matchMedia(query).matches);
    useEffect(() => {
        if (typeof window.matchMedia !== "function") return;
        const media = window.matchMedia(query);
        const update = () => setDark(media.matches);
        media.addEventListener("change", update);
        return () => media.removeEventListener("change", update);
    }, []);
    return dark;
}

export const App: React.FC = () => {
    const path = usePath();
    const route: Route | null = isRoute(path) ? path : null;
    const [settings, setSettings] = usePersistentState("rooksac.settings.v2", DEFAULT_SETTINGS, parseSettings);
    const [games, setGames] = usePersistentState<SavedGame[]>("rooksac.games.v1", [], parseSavedGames);
    const [analysisPgn, setAnalysisPgn] = useState<string | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const status = useEngineStatusSource();
    const systemDark = useSystemDark();
    const dark = settings.appearance === "system" ? systemDark : settings.appearance === "dark";

    useEffect(() => {
        document.documentElement.dataset.theme = dark ? "dark" : "light";
    }, [dark]);

    useEffect(() => {
        document.title = route ? TITLES[route] : "Not found · RookSac";
    }, [route]);

    const addGame = (game: SavedGame) => setGames((prev) => [game, ...prev.filter((g) => g.id !== game.id)].slice(0, MAX_SAVED_GAMES));
    const openInAnalysis = (pgn: string) => {
        setAnalysisPgn(pgn);
        navigate("/analysis");
    };
    const playMode = route === "/play" && window.location.hash === "#local" ? "local" : undefined;

    const navLink = (item: { to: Route; label: string }) => (
        <Link
            key={item.to}
            to={item.to}
            aria-current={route === item.to ? "page" : undefined}
            onClick={() => setMenuOpen(false)}
            className={`block rounded-control px-3 py-2 text-sm font-medium transition-colors ${
                route === item.to ? "bg-raised text-fg" : "text-muted hover:bg-raised hover:text-fg"
            }`}
        >
            {item.label}
        </Link>
    );

    return (
        <EngineStatusContext.Provider value={status}>
            <div className="flex min-h-screen flex-col bg-bg text-fg">
                <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent">
                    Skip to content
                </a>
                <header className="z-40 border-b border-line bg-bg/95 backdrop-blur sm:sticky sm:top-0">
                    <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
                        <Link to="/" aria-label="RookSac home" className="rounded-control">
                            <Logo size={30} />
                        </Link>
                        <nav aria-label="Main" className="hidden md:block">
                            <div className="flex gap-1">{NAV.map(navLink)}</div>
                        </nav>
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={status.refresh}
                                title="Check the server again"
                                className="flex items-center gap-1.5 rounded-control px-2 py-1 text-xs text-muted hover:bg-raised"
                            >
                                <span
                                    aria-hidden="true"
                                    className={`h-2 w-2 rounded-full ${status.state === "ready" ? "bg-success" : status.state === "checking" ? "bg-subtle" : "bg-danger"}`}
                                />
                                <span role="status" className="sr-only sm:not-sr-only">
                                    {STATUS_TEXT[status.state]}
                                </span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setSettings({ ...settings, appearance: dark ? "light" : "dark" })}
                                aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
                                className="flex h-9 w-9 items-center justify-center rounded-control text-muted hover:bg-raised hover:text-fg"
                            >
                                {dark ? <Sun size={17} /> : <Moon size={17} />}
                            </button>
                            <button
                                type="button"
                                onClick={() => setMenuOpen(!menuOpen)}
                                aria-expanded={menuOpen}
                                aria-controls="mobile-nav"
                                aria-label="Menu"
                                className="flex h-9 w-9 items-center justify-center rounded-control text-muted hover:bg-raised hover:text-fg md:hidden"
                            >
                                {menuOpen ? <X size={18} /> : <Menu size={18} />}
                            </button>
                        </div>
                    </div>
                    {menuOpen && (
                        <nav id="mobile-nav" aria-label="Main" className="border-t border-line px-3 py-2 md:hidden">
                            {NAV.map(navLink)}
                        </nav>
                    )}
                </header>

                {(status.state === "offline" || status.state === "degraded") && (
                    <div role="alert" className="border-b border-danger/40 bg-danger/10 px-4 py-2 text-center text-sm text-fg">
                        {status.state === "offline"
                            ? "The server cannot be reached. Two-player games still work; engine games and analysis need the server."
                            : "The server is up but its engine is not ready. Engine games and analysis will fail until it recovers."}
                    </div>
                )}

                <main id="main" className="flex-1">
                    <ErrorBoundary>
                        {/* Play stays mounted so a game in progress survives navigation. */}
                        <div hidden={route !== "/play"}>
                            <PlayScreen settings={settings} onSaveGame={addGame} onAnalyse={openInAnalysis} initialMode={playMode} />
                        </div>
                        {route === "/" && <HomePage look={settings} />}
                        {route === "/analysis" && (
                            <Suspense fallback={<p className="p-6 text-center text-sm text-muted">Loading analysis…</p>}>
                                <AnalysisScreen key={analysisPgn ?? "empty"} look={settings} initialPgn={analysisPgn} />
                            </Suspense>
                        )}
                        {route === "/learn" && <LearnPage look={settings} />}
                        {route === "/games" && (
                            <GamesScreen
                                games={games}
                                onAddGame={addGame}
                                onDeleteGame={(id) => setGames((prev) => prev.filter((g) => g.id !== id))}
                                onOpenInAnalysis={openInAnalysis}
                            />
                        )}
                        {route === "/settings" && <SettingsScreen settings={settings} onUpdateSettings={setSettings} />}
                        {route === "/about" && <AboutPage />}
                        {route === null && <NotFoundPage />}
                    </ErrorBoundary>
                </main>

                <footer className="border-t border-line">
                    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-subtle">
                        <span>RookSac · a from-scratch chess engine</span>
                        <span>Settings and games are stored in this browser only.</span>
                    </div>
                </footer>
            </div>
        </EngineStatusContext.Provider>
    );
};

export default App;
