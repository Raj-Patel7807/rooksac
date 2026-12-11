import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
    plugins: [react()],
    test: {
        globals: true,
        environment: "jsdom",
        setupFiles: "./src/test/setup.ts",
        // Playwright end-to-end tests run separately with `npm run e2e`.
        exclude: ["e2e/**", "node_modules/**"],
    },
});
