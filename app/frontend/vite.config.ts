import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vite.dev/config/
export default defineConfig({
    plugins: [react(), tailwindcss()],
    server: {
        port: 3000,
        proxy: {
            // REST and the live-analysis WebSocket (/api/v1/ws/analysis).
            "/api": {
                target: process.env.ROOKSAC_API_PROXY ?? "http://127.0.0.1:8000",
                changeOrigin: true,
                ws: true,
            },
        },
    },
});
