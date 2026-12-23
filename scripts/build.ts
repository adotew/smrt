// Bundles the web app's server and the MCP server into build/.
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
    // The page stylesheet, visual shell and code font server.ts serves and the HTML page guide mcp.ts serves are bundled
    // in, as deploying leaves out server/, src/ and docs/.
    loader: { ".css": "text", ".html": "text", ".md": "text", ".ttf": "binary" },
    sourcemap: true,
    logLevel: "warning",
  });

if (import.meta.main) await buildServer();
