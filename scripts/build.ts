import { build } from "esbuild";

export const buildServer = () =>
  build({
    entryPoints: { mcp: "server/mcp/mcp.ts", server: "server/web/server.ts" },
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
