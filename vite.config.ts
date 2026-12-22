import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

// Fast refresh's preamble is an inline script, which index.html's CSP only allows while developing.
const devScripts: Plugin = {
  name: "dev-scripts",
  apply: "serve",
  transformIndexHtml: (html) => html.replace("default-src 'self';", "default-src 'self'; script-src 'self' 'unsafe-inline';"),
};

/** Port of electron/server.ts while developing the web app; scripts/dev-web.ts starts it. */
export const webServerPort = 4311;

export default defineConfig(({ mode }) => ({
  // Electron loads the build from file://, so asset URLs must be relative.
  base: "./",
  plugins: [tailwindcss(), react(), devScripts],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // `--mode web` builds the phone app (web.html), which electron/server.ts serves, with its icons and manifest.
  ...(mode === "web" && {
    publicDir: "src/web/public",
    build: { outDir: "dist-web", rollupOptions: { input: "web.html" } },
    server: {
      proxy: Object.fromEntries(["/api", "/files"].map((prefix) => [prefix, `http://127.0.0.1:${webServerPort}`])),
    },
  }),
}));
