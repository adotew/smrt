import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  protocol,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { commandList, type Command } from "./commands.ts";
import { createLibrary, withPageStyle } from "./library.ts";
import pageStyle from "./page.css";
import monoFont from "../src/styles/fonts/jetbrains-mono-variable.ttf";
import { checkForUpdates, startUpdates } from "./updates.ts";

export type { Command } from "./commands.ts";
export type Theme = "system" | "light" | "dark";

const isMac = process.platform === "darwin";

/**
 * The page a visual in a note runs in (src/components/visualView.ts), which writes in the HTML the note posts it. A
 * srcdoc or blob frame would take on the app's Content Security Policy and block the visual's scripts; this page, served
 * from its own scheme, has none.
 */
const visualShell = `<!doctype html><meta charset="utf-8"><script>
addEventListener("message", function write(event) {
  if (event.source !== parent || typeof event.data?.smrtVisual !== "string") return;
  removeEventListener("message", write);
  document.open();
  document.write(event.data.smrtVisual);
  document.close();
});
addEventListener("load", () => parent.postMessage({ smrtVisualReady: true }, "*"));
</script>`;

// Dev runs show "Electron" otherwise.
app.setName("Smrt");
// Dev runs keep their own data, so they never touch the real library and can run beside the installed app.
if (process.env.SMRT_USER_DATA) app.setPath("userData", process.env.SMRT_USER_DATA);
// A second copy would clear the first one's undo versions below.
if (!app.requestSingleInstanceLock()) {
  console.error("Smrt is already running.");
  process.exit(0);
}

const libraryPath = path.join(app.getPath("userData"), "Library");
// One-time copy of the library from the deprecated Swift app; its folder is left untouched.
const swiftLibrary = path.join(app.getPath("appData"), "macpdf");
if (!fs.existsSync(libraryPath) && fs.existsSync(swiftLibrary)) fs.cpSync(swiftLibrary, libraryPath, { recursive: true });
// Undo history lasts one session, so earlier versions are cleared on launch.
const versionsPath = path.join(app.getPath("userData"), "Versions");
fs.rmSync(versionsPath, { recursive: true, force: true });
const settingsPath = path.join(app.getPath("userData"), "settings.json");
function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {};
  }
}
function writeSettings(changes: Record<string, unknown>) {
  fs.writeFileSync(settingsPath, JSON.stringify({ ...readSettings(), ...changes }));
}
function readTheme(): Theme {
  const { theme } = readSettings();
  return theme === "light" || theme === "dark" ? theme : "system";
}
function setTheme(theme: Theme) {
  if (theme !== "system" && theme !== "light" && theme !== "dark") throw new Error("Unknown theme.");
  nativeTheme.themeSource = theme;
  writeSettings({ theme });
}
function readInvertPDFs() {
  return readSettings().invertPDFs === true;
}
nativeTheme.themeSource = readTheme();

const library = createLibrary(libraryPath, { trash: (file) => shell.trashItem(file), versionsPath });
// Standard so an HTML page's relative links resolve, secure so its scripts get secure-context APIs.
protocol.registerSchemesAsPrivileged([
  { scheme: "smrt-file", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

async function importPDF(window: BrowserWindow, folder: string) {
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    properties: ["openFile"],
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  return canceled || !filePaths[0] ? null : library.importPDF(filePaths[0], folder);
}

let settingsWindow: BrowserWindow | null = null;
function openSettings() {
  if (settingsWindow) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 420,
    height: 160,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: "Settings",
    backgroundColor: windowBackground(),
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.on("closed", () => (settingsWindow = null));
  load(settingsWindow, "settings");
}

/** Loads the renderer; the hash picks the window's view. */
function load(window: BrowserWindow, hash?: string) {
  // A clicked or dropped link would otherwise replace the app with the page.
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  // HTML pages' new-window links open in the browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  if (process.env.VITE_DEV_SERVER_URL) window.loadURL(process.env.VITE_DEV_SERVER_URL + (hash ? `#${hash}` : ""));
  else window.loadFile("dist/index.html", { hash });
}

function buildMenu(window: BrowserWindow) {
  const send = (command: Command) => () => {
    if (!window.isDestroyed()) window.webContents.send("command", command);
  };
  const commands: Record<Command, { label: string; accelerator?: string }> = commandList(isMac);
  const item = (command: Command, options: MenuItemConstructorOptions = {}): MenuItemConstructorOptions => ({
    ...commands[command],
    click: send(command),
    ...options,
  });
  // Inside an HTML page's frame or another window (such as Settings), undo belongs to that webContents.
  const undoable = (command: "undo" | "redo") => () => {
    const focused = BrowserWindow.getFocusedWindow();
    if (!focused) return;
    if (focused !== window || focused.webContents.focusedFrame?.parent) focused.webContents[command]();
    else send(command)();
  };
  const checkItem = {
    label: "Check for Updates…",
    // Squirrel.Mac only updates a signed, packaged app.
    enabled: app.isPackaged,
    click: checkForUpdates,
  };
  const settingsItem = item("settings", { click: openSettings });
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: "about" },
      checkItem,
      { type: "separator" },
      settingsItem,
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
  const helpMenu: MenuItemConstructorOptions = { role: "help", submenu: [checkItem] };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [appMenu] : []),
      {
        label: "File",
        submenu: [
          item("newMarkdown"),
          item("newDeck"),
          item("newFolder"),
          item("importPDF"),
          { type: "separator" },
          item("quickOpen"),
          item("commandPalette"),
          item("revealInSidebar"),
          { type: "separator" },
          item("rename"),
          item("trash"),
          { type: "separator" },
          // Closes the active tab only, never the main window; with no tabs open it does nothing.
          item("closeTab", {
            click: () => {
              const focused = BrowserWindow.getFocusedWindow();
              if (focused && focused !== window) focused.close();
              else send("closeTab")();
            },
          }),
          item("reopenTab"),
          ...(isMac ? [] : [{ type: "separator" } as const, { role: "quit" } as const]),
        ],
      },
      {
        label: "Edit",
        submenu: [
          // The renderer decides between a text field's own undo and the document's.
          item("undo", { click: undoable("undo") }),
          item("redo", { click: undoable("redo") }),
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          { type: "separator" },
          item("find"),
          item("findNext"),
          item("findPrevious"),
          ...(isMac ? [] : [{ type: "separator" } as const, settingsItem]),
        ],
      },
      {
        label: "View",
        submenu: [
          // Shown but left to the renderer, so a text editor's own Cmd+B (bold) wins.
          item("toggleSidebar", { registerAccelerator: false }),
          item("toggleNotes"),
          item("toggleSplit"),
          { type: "separator" },
          item("zoomReset"),
          item("zoomIn"),
          item("zoomOut"),
          item("zoomFit"),
          { type: "separator" },
          { role: "togglefullscreen" },
          { role: "toggleDevTools" },
        ],
      },
      {
        label: "Go",
        submenu: [
          item("nextTab"),
          item("previousTab"),
          { type: "separator" },
          item("previousPage"),
          item("nextPage"),
          item("firstPage"),
          item("lastPage"),
          item("goToPage"),
        ],
      },
      {
        label: "Tools",
        submenu: [item("highlight"), item("addNote"), item("addImage"), { type: "separator" }, item("editCards")],
      },
      { role: "windowMenu" },
      ...(isMac ? [] : [helpMenu]),
    ]),
  );
}

/** Everything the renderer may invoke; preload.ts exposes these as `window.smrt`. */
function createHandlers(window: BrowserWindow) {
  const { inLibrary: _inLibrary, urlFile: _urlFile, ...exposed } = library;
  return {
    ...exposed,
    importPDF: (folder: string) => importPDF(window, folder),
    importPDFFile: (source: string, folder: string) => library.importPDF(source, folder),
    openSettings: () => void openSettings(),
    readTheme,
    setTheme,
    readInvertPDFs,
    setInvertPDFs: (invert: boolean) => {
      writeSettings({ invertPDFs: invert === true });
      window.webContents.send("invertPDFs", invert === true);
    },
  };
}

export type Handlers = ReturnType<typeof createHandlers>;

/**
 * Tells the renderer which library files changed on disk, so the sidebar and open files show changes agents make
 * through the MCP server (mcp.ts). The app's own saves are reported too; the renderer compares contents.
 */
function watchLibrary(window: BrowserWindow) {
  const root = fs.realpathSync(libraryPath);
  let changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // shortcut: recursive fs.watch needs Node 20 on Linux, which Electron has; revisit if events are missed on a platform.
  const watcher = fs.watch(root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const relative = filename.toString();
    // Temporary files from atomic writes, the history's manifest, hidden files and reading positions aren't news.
    if (/\.tmp$|\.position\.json$/i.test(relative) || relative.split(path.sep).some((part) => part.startsWith("."))) return;
    changed.add(path.join(root, relative));
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!window.isDestroyed()) window.webContents.send("libraryChanged", [...changed]);
      changed = new Set();
    }, 150);
  });
  watcher.on("error", (error) => console.error("Watching the library failed:", error));
  window.on("closed", () => watcher.close());
}

app.whenReady().then(() => {
  protocol.handle("smrt-file", async (request) => {
    if (request.url === "smrt-file://app/page.css") return new Response(pageStyle, { headers: { "content-type": "text/css" } });
    if (request.url === "smrt-file://app/visual.html") return new Response(visualShell, { headers: { "content-type": "text/html" } });
    if (request.url === "smrt-file://app/jetbrains-mono.ttf") return new Response(monoFont, { headers: { "content-type": "font/ttf" } });
    try {
      const file = library.urlFile(request.url);
      if (/\.html$/i.test(file)) {
        // shortcut: assumes UTF-8, as nearly all generated pages are; sniff the charset if others turn up.
        const html = withPageStyle(await fs.promises.readFile(file, "utf8"));
        return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      return await net.fetch(pathToFileURL(file).href);
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    title: "Smrt",
    // Elsewhere a hidden title bar would also hide the window controls.
    // y centres the traffic lights in the 52px toolbar.
    ...(isMac && { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 11 } }),
    show: false,
    backgroundColor: windowBackground(),
    webPreferences: { preload: path.join(__dirname, "preload.cjs") },
  });
  buildMenu(window);
  watchLibrary(window);
  app.on("second-instance", () => {
    if (!window.isDestroyed()) window.show();
    else settingsWindow?.show();
  });

  for (const [channel, fn] of Object.entries(createHandlers(window))) {
    ipcMain.handle(channel, (_event, ...args) => (fn as (...args: unknown[]) => unknown)(...args));
  }

  // Shows while resizing before the page repaints, so match --background in app.css.
  nativeTheme.on("updated", () => {
    for (const w of BrowserWindow.getAllWindows()) w.setBackgroundColor(windowBackground());
  });
  window.on("enter-full-screen", () => window.webContents.send("fullscreen", true));
  window.on("leave-full-screen", () => window.webContents.send("fullscreen", false));
  window.once("ready-to-show", () => {
    window.show();
    if (app.isPackaged) startUpdates();
  });
  load(window);
  if (process.env.VITE_DEV_SERVER_URL) window.webContents.openDevTools({ mode: "detach" });
});

function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? "#0d0d0d" : "#ebebee";
}

app.on("window-all-closed", () => app.quit());
