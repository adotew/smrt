import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const devScripts: Plugin = {
  name: "dev-scripts",
  apply: "serve",
  transformIndexHtml: (html) => html.replace("default-src 'self';", "default-src 'self'; script-src 'self' 'unsafe-inline';"),
};

export const webServerPort = 4311;

export default defineConfig({
  base: "./",
  plugins: [tailwindcss(), react(), devScripts],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  publicDir: "src/web/public",
  server: {
    proxy: Object.fromEntries(["/api", "/files"].map((prefix) => [prefix, `http://127.0.0.1:${webServerPort}`])),
  },
});
