import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  const backend =
    process.env.VITE_API_TARGET ||
    env.BACKEND_PROXY_TARGET ||
    env.VITE_API_TARGET ||
    "http://127.0.0.1:8000";

  const websocket = backend.replace(/^http/, "ws");

  return {
    plugins: [react()],

    server: {
      host: "localhost",
      port: 5173,
      strictPort: true,

      proxy: {
        "/api": {
          target: backend,
          changeOrigin: true,
        },

        "/ws": {
          target: websocket,
          changeOrigin: false,
          ws: true,
        },
      },
    },

    build: {
      outDir: "dist",
      sourcemap: false,
    },
  };
});