// Develops the web app: runs electron/server.ts against the sample library, and Vite with hot reload in front of it.
// Open the printed address on this computer, or on a phone on the same network. Changes under electron/ need a restart.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";
import { webServerPort } from "../vite.config.ts";
import { buildElectron } from "./electron.ts";
import { devLibrary, seed } from "./seed.ts";

if (!fs.existsSync(devLibrary)) await seed(devLibrary);
await buildElectron();
const server = spawn(process.execPath, ["build/server.cjs"], {
  stdio: "inherit",
  env: { ...process.env, PORT: String(webServerPort), SMRT_USER_DATA: path.dirname(devLibrary) },
});
const vite = await createServer({ mode: "web", server: { host: true, port: 5174, strictPort: true } });
await vite.listen();
// The root serves the desktop app's index.html.
for (const url of vite.resolvedUrls?.network ?? []) console.log(`Open ${url}web.html`);
console.log("Open http://localhost:5174/web.html");

const shutdown = () => {
  server.kill();
  vite.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
server.on("exit", shutdown);
