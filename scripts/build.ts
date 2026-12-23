import { build } from "esbuild";

export const buildServer = () =>
  build({
    entryPoints: ["server/mcp.ts", "server/server.ts"],
    outdir: "build",
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    target: "node24",
    format: "cjs",
    packages: "external",
    loader: { ".css": "text", ".html": "text", ".md": "text", ".ttf": "binary" },
    sourcemap: true,
    logLevel: "warning",
  });

if (import.meta.main) await buildServer();
