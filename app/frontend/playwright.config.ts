import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real stack: the Vite dev server, the FastAPI backend and
 * the native engine. Build the engine first and, on Windows with MinGW, put the MinGW
 * bin directory on PATH. ENGINE_BINARY_PATH selects the engine binary.
 */
const BACKEND_PORT = 8765;
const FRONTEND_PORT = 3100;

export default defineConfig({
    testDir: "./e2e",
    timeout: 60_000,
    fullyParallel: false,
    workers: 1,
    reporter: [["list"]],
    use: {
        baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
        trace: "retain-on-failure",
    },
    projects: [
        { name: "desktop", use: { ...devices["Desktop Chrome"] }, grepInvert: /@mobile/ },
        { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
    ],
    webServer: [
        {
            command: `uv run python -m uvicorn app.backend.main:app --host 127.0.0.1 --port ${BACKEND_PORT}`,
            cwd: "../..",
            url: `http://127.0.0.1:${BACKEND_PORT}/api/v1/live`,
            reuseExistingServer: false,
            timeout: 60_000,
            env: {
                ENVIRONMENT: "development",
                ALLOWED_ORIGINS: `http://127.0.0.1:${FRONTEND_PORT},http://localhost:${FRONTEND_PORT}`,
                MAX_REQUESTS_PER_MINUTE: "10000",
                MAX_CONCURRENT_WORKERS: "2",
            },
        },
        {
            command: `npx vite --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`,
            url: `http://127.0.0.1:${FRONTEND_PORT}`,
            reuseExistingServer: false,
            timeout: 60_000,
            env: { ROOKSAC_API_PROXY: `http://127.0.0.1:${BACKEND_PORT}` },
        },
    ],
});
