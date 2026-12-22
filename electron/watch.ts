import fs from "node:fs";
import path from "node:path";

/**
 * Reports which library files changed on disk, as absolute paths, so the app shows changes agents make through the MCP
 * server (mcp.ts). The app's own saves are reported too; the renderer compares contents. Returns a function that stops.
 */
export function watchLibrary(libraryPath: string, onChange: (paths: string[]) => void) {
  const root = fs.realpathSync(libraryPath);
  let changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // shortcut: recursive fs.watch needs Node 20 on Linux; revisit if events are missed on a platform.
  const watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const relative = filename.toString();
    // Temporary files from atomic writes, the history's manifest, hidden files and reading positions aren't news.
    if (/\.tmp$|\.position\.json$/i.test(relative) || relative.split(path.sep).some((part) => part.startsWith("."))) return;
    changed.add(path.join(root, relative));
    clearTimeout(timer);
    timer = setTimeout(() => {
      onChange([...changed]);
      changed = new Set();
    }, 150);
  });
  watcher.on("error", (error) => console.error("Watching the library failed:", error));
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
