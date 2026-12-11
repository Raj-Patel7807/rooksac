/**
 * Environment configuration for RookSac Frontend.
 *
 * Provides typed access to backend API and WebSocket endpoints:
 * - In local development (Vite dev server), relative URLs (/api/v1) route
 *   through Vite's proxy to the local backend.
 * - In production (e.g. Vercel deployment), VITE_API_BASE_URL and VITE_WS_BASE_URL
 *   allow targeting remote backends (e.g. Render).
 * - If unset in production, relative paths fall back to same-origin proxies (e.g. Docker/Nginx).
 *
 * NOTE: Never expose secrets in client-side VITE_* environment variables!
 */

export interface EnvConfig {
    apiBaseUrl: string;
    wsBaseUrl: string;
    isDev: boolean;
    isProd: boolean;
}

/**
 * Trims trailing slashes from a URL string.
 */
export function sanitizeUrl(url: string): string {
    return url.replace(/\/+$/, "");
}

/**
 * Converts an HTTP/HTTPS URL into its corresponding WS/WSS URL.
 */
export function httpToWsUrl(httpUrl: string): string {
    if (httpUrl.startsWith("https://")) {
        return "wss://" + httpUrl.slice("https://".length);
    }
    if (httpUrl.startsWith("http://")) {
        return "ws://" + httpUrl.slice("http://".length);
    }
    return httpUrl;
}

/**
 * Resolves the API Base URL for HTTP requests.
 * Defaults to "/api/v1" if VITE_API_BASE_URL is not set or in development mode.
 */
export function getApiBaseUrl(): string {
    const customApi = import.meta.env?.VITE_API_BASE_URL;
    if (customApi && typeof customApi === "string" && customApi.trim().length > 0) {
        return sanitizeUrl(customApi.trim());
    }
    return "/api/v1";
}

/**
 * Resolves the URL of the live-analysis WebSocket (`/api/v1/ws/analysis`).
 * - VITE_WS_BASE_URL, if set, is used as the complete socket URL.
 * - Otherwise it is derived from the API base URL (http -> ws, https -> wss).
 * - A relative API base resolves against the page's host, which works with the Vite
 *   dev proxy and a same-origin reverse proxy.
 */
export function getAnalysisSocketUrl(): string {
    const customWs = import.meta.env?.VITE_WS_BASE_URL;
    if (customWs && typeof customWs === "string" && customWs.trim().length > 0) {
        return sanitizeUrl(customWs.trim());
    }
    const api = getApiBaseUrl();
    if (/^https?:\/\//.test(api)) {
        return `${httpToWsUrl(api)}/ws/analysis`;
    }
    if (typeof window !== "undefined" && window.location) {
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        return `${protocol}//${window.location.host}${api}/ws/analysis`;
    }
    return `ws://localhost:8000${api}/ws/analysis`;
}

export const envConfig: EnvConfig = {
    get apiBaseUrl() {
        return getApiBaseUrl();
    },
    get wsBaseUrl() {
        return getAnalysisSocketUrl();
    },
    isDev: Boolean(import.meta.env?.DEV),
    isProd: Boolean(import.meta.env?.PROD),
};
