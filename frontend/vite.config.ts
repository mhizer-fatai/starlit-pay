import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Connect, type Plugin } from "vite";

// The same mapping public/_redirects gives Netlify: the circuits' versioned
// address serves the files in /zk/spp/dist/circuits. Locally the compressed
// address gets the plain files too, since these servers don't send the
// Content-Encoding header Netlify does.
const VERSIONED_CIRCUITS = /^\/zk\/circuits(-br)?\/[^/]+\//;

function useVersionedCircuits(server: { middlewares: Connect.Server }) {
  server.middlewares.use((req, _res, next) => {
    if (req.url) req.url = req.url.replace(VERSIONED_CIRCUITS, "/zk/spp/dist/circuits/");
    next();
  });
}

const versionedCircuits: Plugin = {
  name: "versioned-circuits",
  configureServer: useVersionedCircuits,
  configurePreviewServer: useVersionedCircuits,
};

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), versionedCircuits],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      canvg: fileURLToPath(new URL("./src/lib/empty.ts", import.meta.url)),
    },
  },
  define: {
    global: "globalThis",
  },
  server: {
    port: 5175,
    host: true,
    strictPort: true,
  },
});
