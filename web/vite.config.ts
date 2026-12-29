import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// rocketsim.js and rocketsim.wasm only work as a pair and have fixed names, so a cache could mix two builds.
const wasmVersion = createHash("sha256")
  .update(readFileSync(new URL("./public/wasm/rocketsim.js", import.meta.url)))
  .update(readFileSync(new URL("./public/wasm/rocketsim.wasm", import.meta.url)))
  .digest("hex")
  .slice(0, 10);

export default defineConfig({
  define: { __WASM_VERSION__: JSON.stringify(wasmVersion) },
  base: process.env.VITE_BASE ?? "/",
  plugins: [
    react(),
    {
      name: "wasm-version",
      transformIndexHtml: {
        order: "post",
        handler: (html) => html.replace("rocketsim.wasm", `rocketsim.wasm?v=${wasmVersion}`),
      },
    },
  ],
  worker: {
    format: "es",
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three")) return "three-vendor";
          if (
            id.includes("node_modules/react") ||
            id.includes("node_modules/scheduler")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8080",
      "/ws": {
        target: "ws://127.0.0.1:8080",
        ws: true,
      },
    },
  },
});
