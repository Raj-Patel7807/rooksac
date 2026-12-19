import React, { Suspense, lazy, useEffect, useState } from "react";
import { GraduationCap, Library, LineChart, Moon, SlidersHorizontal, Sun, Swords } from "lucide-react";
import type { LucideIcon } from "lucide-react";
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

const NAV: { to: Route; label: string; icon: LucideIcon }[] = [
    { to: "/play", label: "Play", icon: Swords },
    { to: "/analysis", label: "Analysis", icon: LineChart },
    { to: "/learn", label: "Learn", icon: GraduationCap },
    { to: "/games", label: "Games", icon: Library },
    { to: "/settings", label: "Settings", icon: SlidersHorizontal },
];

const TITLES: Record<Route, string> = {
    "/": "RookSac",
    "/play": "Play | RookSac",
    "/analysis": "Analysis | RookSac",
    "/learn": "Learn | RookSac",
    "/games": "Games | RookSac",
    "/settings": "Settings | RookSac",
    "/about": "About | RookSac",
};

export const REPO_URL = "https://github.com/Raj-Patel7807/rooksac";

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
    const status = useEngineStatusSource();
    const systemDark = useSystemDark();
    const dark = settings.appearance === "system" ? systemDark : settings.appearance === "dark";

    useEffect(() => {
        document.documentElement.dataset.theme = dark ? "dark" : "light";
    }, [dark]);

    useEffect(() => {
        document.title = route ? TITLES[route] : "Not found | RookSac";
    }, [route]);

    const addGame = (game: SavedGame) => setGames((prev) => [game, ...prev.filter((g) => g.id !== game.id)].slice(0, MAX_SAVED_GAMES));
    const openInAnalysis = (pgn: string) => {
        setAnalysisPgn(pgn);
        navigate("/analysis");
    };
    const playMode = route === "/play" && window.location.hash === "#local" ? "local" : undefined;

    const statusColor = status.state === "ready" ? "bg-success" : status.state === "checking" ? "bg-subtle" : "bg-danger";

    return (
        <EngineStatusContext.Provider value={status}>
            <div className="flex min-h-dvh flex-col bg-bg pb-[calc(3.5rem+env(safe-area-inset-bottom))] text-fg md:pb-0">
                <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent">
                    Skip to content
                </a>
                <header className="z-40 border-b border-line bg-bg md:sticky md:top-0">
                    <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-3 sm:px-5">
                        <Link to="/" aria-label="RookSac home" className="rounded-control">
                            <Logo />
                        </Link>
                        <nav aria-label="Main" className="hidden h-full md:flex">
                            {NAV.map((item) => (
                                <Link
                                    key={item.to}
                                    to={item.to}
                                    aria-current={route === item.to ? "page" : undefined}
                                    className={`flex items-center border-b-[3px] px-3 pt-[3px] text-[0.9375rem] font-medium transition-colors ${
                                        route === item.to ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
                                    }`}
                                >
                                    {item.label}
                                </Link>
                            ))}
                        </nav>
                        <div className="ml-auto flex items-center gap-1">
                            <button
                                type="button"
                                onClick={status.refresh}
                                title="Check the server again"
                                className="flex h-9 items-center gap-2 rounded-control px-2.5 text-sm text-muted transition-colors hover:bg-raised hover:text-fg"
                            >
                                <span aria-hidden="true" className={`h-2 w-2 rounded-full ${statusColor}`} />
                                <span role="status">{STATUS_TEXT[status.state]}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setSettings({ ...settings, appearance: dark ? "light" : "dark" })}
                                aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
                                className="flex h-9 w-9 items-center justify-center rounded-control text-muted transition-colors hover:bg-raised hover:text-fg"
                            >
                                {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
                            </button>
                        </div>
                    </div>
                </header>

                <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
                    {NAV.map((item) => (
                        <Link
                            key={item.to}
                            to={item.to}
                            aria-current={route === item.to ? "page" : undefined}
                            className={`flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium ${route === item.to ? "text-accent" : "text-muted"}`}
                        >
                            <item.icon size={20} aria-hidden="true" />
                            {item.label}
                        </Link>
                    ))}
                </nav>

                {(status.state === "offline" || status.state === "degraded") && (
                    <div role="alert" className="border-b border-danger/40 bg-danger/10 px-4 py-2 text-center text-sm text-fg">
                        {status.state === "offline"
                            ? "The server cannot be reached. Two-player games still work; engine games and analysis need the server."
                            : "The server is up but its engine is not ready. Engine games and analysis will fail until it recovers."}
                    </div>
                )}

                <main id="main" className="flex-1 scroll-mt-14">
                    <ErrorBoundary>
                        {/* Play stays mounted so a game in progress survives navigation. */}
                        <div hidden={route !== "/play"}>
                            <PlayScreen settings={settings} onSaveGame={addGame} onAnalyse={openInAnalysis} initialMode={playMode} />
                        </div>
                        {route !== "/play" && (
                            <div key={path} className="animate-page">
                                {route === "/" && <HomePage look={settings} onAnalyse={openInAnalysis} />}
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
                            </div>
                        )}
                    </ErrorBoundary>
                </main>

                <footer className="border-t border-line">
                    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-5 text-sm text-subtle sm:px-5">
                        <span>Settings and games stay in this browser.</span>
                        <Link to="/about" className="font-medium text-muted underline-offset-4 hover:text-fg hover:underline sm:ml-auto">
                            About the engine
                        </Link>
                        <a href={REPO_URL} target="_blank" rel="noreferrer" className="font-medium text-muted underline-offset-4 hover:text-fg hover:underline">
                            Source code
                        </a>
                    </div>
                </footer>
            </div>
        </EngineStatusContext.Provider>
    );
};

export default App;
