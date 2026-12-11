/**
 * Minimal client-side routing with the History API. The site has a handful of fixed
 * pages, so a routing library would add more than it saves. nginx, Vercel and the Vite
 * dev server all serve index.html for unknown paths.
 */
import React, { useSyncExternalStore } from "react";

export const ROUTES = ["/", "/play", "/analysis", "/learn", "/games", "/settings", "/about"] as const;
export type Route = (typeof ROUTES)[number];

const CHANGE = "rooksac:navigate";

function subscribe(onChange: () => void) {
    window.addEventListener("popstate", onChange);
    window.addEventListener(CHANGE, onChange);
    return () => {
        window.removeEventListener("popstate", onChange);
        window.removeEventListener(CHANGE, onChange);
    };
}

/** Current path without a trailing slash; unknown paths are returned as they are. */
export function usePath(): string {
    return useSyncExternalStore(subscribe, () => window.location.pathname.replace(/(.)\/+$/, "$1"));
}

export function isRoute(path: string): path is Route {
    return (ROUTES as readonly string[]).includes(path);
}

export function navigate(to: Route, options: { hash?: string } = {}): void {
    const url = to + (options.hash ? `#${options.hash}` : "");
    if (window.location.pathname + window.location.hash !== url) window.history.pushState(null, "", url);
    window.dispatchEvent(new Event(CHANGE));
    if (!options.hash) window.scrollTo({ top: 0 });
}

export interface LinkProps extends Omit<React.ComponentProps<"a">, "href"> {
    to: Route;
}

/** Same-site link: plain clicks navigate in place; modified clicks open normally. */
export const Link: React.FC<LinkProps> = ({ to, onClick, ...props }) => (
    <a
        href={to}
        onClick={(e) => {
            onClick?.(e);
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            navigate(to);
        }}
        {...props}
    />
);
