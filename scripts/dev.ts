import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";
import { webServerPort } from "../vite.config.ts";
import { buildServer } from "./build.ts";
import { devLibrary, seed } from "./seed.ts";

if (!fs.existsSync(devLibrary)) await seed(devLibrary);
await buildServer();
const server = spawn(process.execPath, ["build/server.cjs"], {
  stdio: "inherit",
  env: { ...process.env, PORT: String(webServerPort), SMRT_USER_DATA: path.dirname(devLibrary) },
});
const vite = await createServer({ server: { host: true, port: 5174, strictPort: true } });
await vite.listen();
vite.printUrls();

const shutdown = () => {
  server.kill();
  vite.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
server.on("exit", shutdown);
