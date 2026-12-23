import fs from "node:fs";
import path from "node:path";

export function watchLibrary(libraryPath: string, onChange: (paths: string[]) => void) {
  const root = fs.realpathSync(libraryPath);
  let changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const relative = filename.toString();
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
