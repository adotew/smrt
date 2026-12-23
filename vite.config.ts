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

/** Port of server/server.ts while developing; scripts/dev.ts starts it. */
export const webServerPort = 4311;

export default defineConfig({
  // Relative asset URLs, so the app also works under a path of a proxy.
  base: "./",
  plugins: [tailwindcss(), react(), devScripts],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  publicDir: "src/web/public",
  server: {
    proxy: Object.fromEntries(["/api", "/files"].map((prefix) => [prefix, `http://127.0.0.1:${webServerPort}`])),
  },
});
