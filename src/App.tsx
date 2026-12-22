import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  DockviewReact,
  themeLight,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { commandFor, commandList, formatAccelerator, type Command, type CommandInfo } from "../electron/commands.ts";
import type { Folder } from "../electron/library.ts";
import { Button } from "./components/ui/button.tsx";
import BackupNotice from "./components/BackupNotice.tsx";
import ContextMenu, { contextMenu } from "./components/ContextMenu.tsx";
import FileIcon from "./components/FileIcon.tsx";
import FileTree, { addToFolder, addToFolderItems, type FileTreeHandle } from "./components/FileTree.tsx";
import Icon, { IconButton } from "./components/Icon.tsx";
import Logo from "./components/Logo.tsx";
import { allFiles, announceChanges, fileType, followInvertPDFs, store, useLibrary } from "./lib/library.ts";
import Pane, { type PaneHandle } from "./components/Pane.tsx";
import PaneEdges from "./components/PaneEdges.tsx";
import QuickOpen from "./components/QuickOpen.tsx";
import Saving from "./components/Saving.tsx";
import SettingsDialog from "./components/SettingsDialog.tsx";

const api = window.smrt;

const SIDEBAR = { key: "sidebarWidth", fallback: 240, min: 180, max: 480 } as const;
const MIN_DOCK = 240;
/** Milliseconds the PDF toolbar stays after the pointer leaves its pane. */
const HOVER_GRACE = 600;

function readWidth({ key, fallback, min, max }: { key: string; fallback: number; min: number; max: number }) {
  const parsed = Number(localStorage.getItem(key));
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(max, Math.max(min, parsed)) : fallback;
}

const baseName = (name: string) => name.replace(/\.(pdf|md|cards|quiz|html)$/i, "");
const title = (path: string) => baseName(path.split(/[\\/]/).pop()!);
const inFolder = (file: string, folder: string) => file.startsWith(folder) && /[\\/]/.test(file[folder.length] ?? "");
const pathOf = (panel: { params?: Record<string, unknown> }) => panel.params?.path as string;

const mac = api.platform === "darwin";
const commandInfo = commandList(mac);

/** Files whose tabs were closed, most recent last, for Reopen Closed Tab. */
const closedTabs: string[] = [];

/** Closes a tab by hand, remembering its file; tabs closed because their file went aren't remembered. */
function closeTab(panel: { close: () => void }, path: string) {
  closedTabs.push(path);
  if (closedTabs.length > 20) closedTabs.shift();
  panel.close();
}

/** Returns every ancestor folder path of `target` in `folders`, outermost first. */
function ancestorFolders(folders: Folder[], target: string): string[] {
  for (const folder of folders) {
    if (folder.path === target) return [folder.path];
    if (inFolder(target, folder.path)) {
      return [folder.path, ...ancestorFolders(folder.folders, target)];
    }
  }
  return [];
}

/** Dockview's light theme, recoloured from app.css so it follows dark mode too. */
const theme = { ...themeLight, className: "dockview-theme-light dock-theme" };

/** What the dock's panels need from App; dockview renders them outside App's props. */
const Panes = createContext<{
  views: RefObject<Record<string, PaneHandle | null>>;
  active: string | null;
  openFile: (path: string) => void;
  onerror: (error: unknown) => void;
}>(null!);

/** Which of the dock's edges a panel's group touches, for the inset of its card. */
function edgesOf(panel: IDockviewPanelProps["api"]) {
  const group = panel.group.element.getBoundingClientRect();
  const dock = panel.group.element.closest("#dock")?.getBoundingClientRect();
  const touches = (a: number, b: number | undefined) => b !== undefined && Math.abs(a - b) < 1;
  const edges = [
    touches(group.left, dock?.left) && "left",
    touches(group.right, dock?.right) && "right",
    touches(group.top, dock?.top) && "top",
    touches(group.bottom, dock?.bottom) && "bottom",
  ];
  return edges.filter(Boolean).join(" ");
}

function FilePanel({ api: panel, containerApi, params }: IDockviewPanelProps<{ path: string }>) {
  const { views, active, openFile, onerror } = useContext(Panes);
  const [hovering, setHovering] = useState(false);
  const leaving = useRef<number>(undefined);
  useEffect(() => () => clearTimeout(leaving.current), []);

  // Marks the pane's group with the dock edges it touches, for its inset. Measured a frame after a change, once the
  // dock has laid the groups out.
  useEffect(() => {
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const edges = edgesOf(panel);
        const group = panel.group.element;
        if (group.dataset.edges !== edges) {
          group.dataset.edges = edges;
          // The inset changes the content's size, which dockview only measures, for placing the overlays, when it
          // lays out.
          containerApi.layout(containerApi.width, containerApi.height, true);
        }
      });
    };
    const subscriptions = [containerApi.onDidLayoutChange(refresh), panel.onDidGroupChange(refresh)];
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      subscriptions.forEach((subscription) => subscription.dispose());
    };
  }, [panel, containerApi]);

  function onPointerEnter() {
    clearTimeout(leaving.current);
    setHovering(true);
  }

  // Waits a moment before hiding, so brushing past the edge doesn't flicker the PDF toolbar away.
  function onPointerLeave(event: ReactPointerEvent) {
    clearTimeout(leaving.current);
    // A finger leaves whenever it lifts, so the toolbar stays with the pane it last touched.
    if (event.pointerType === "touch") return;
    leaving.current = window.setTimeout(() => setHovering(false), HOVER_GRACE);
  }

  return (
    <div className="pane" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
      <Pane
        ref={(handle) => void (views.current[panel.id] = handle)}
        path={params.path}
        active={panel.id === active}
        hovering={hovering}
        onOpenFile={openFile}
        onerror={onerror}
      />
    </div>
  );
}

const components = { file: FilePanel };

/** File tab with its icon before its name (as in VS Code), middle-click closing, and a Solar close button. */
function FileTab({ api: panel, params }: IDockviewPanelHeaderProps<{ path: string }>) {
  const [name, setName] = useState(panel.title ?? "");
  const middle = useRef(false);

  useEffect(() => {
    setName(panel.title ?? "");
    const disposable = panel.onDidTitleChange((event) => setName(event.title));
    return () => disposable.dispose();
  }, [panel]);

  return (
    <div
      className="dv-default-tab file-tab"
      onPointerDown={(event) => {
        middle.current = event.button === 1;
      }}
      onPointerUp={(event) => {
        if (middle.current && event.button === 1) {
          middle.current = false;
          event.preventDefault();
          closeTab(panel, params.path);
        }
      }}
      onPointerLeave={() => {
        middle.current = false;
      }}
    >
      <FileIcon type={fileType(params.path)} size={16} />
      <span className="dv-default-tab-content">{name}</span>
      <button
        type="button"
        className="dv-default-tab-action"
        aria-label="Close tab"
        onPointerDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.preventDefault();
          closeTab(panel, params.path);
        }}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
const Watermark = () => (
  <>
    <div className="drag-strip"></div>
    <div className="watermark">
      <Logo className="watermark-logo" />
    </div>
  </>
);

export default function App() {
  const { library: folders } = useLibrary();
  const [expanded, setExpanded] = useState<string[]>([]);
  /** Folder used for imports. */
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const dock = useRef<DockviewApi>(null);
  /** The same, as state, for what draws over the dock once it's ready. */
  const [dockApi, setDockApi] = useState<DockviewApi | null>(null);
  /** The active panel's id and file, which the sidebar and menu commands follow. */
  const [active, setActive] = useState<{ id: string; path: string } | null>(null);
  const views = useRef<Record<string, PaneHandle | null>>({});
  const [showingSidebar, setShowingSidebar] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => readWidth(SIDEBAR));
  const [resizing, setResizing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showingSettings, setShowingSettings] = useState(false);
  const [quickOpening, setQuickOpening] = useState<"files" | "commands" | null>(null);
  const main = useRef<HTMLElement>(null);
  const tree = useRef<FileTreeHandle>(null);

  const promptDialog = useRef<HTMLDialogElement>(null);
  const promptInput = useRef<HTMLInputElement>(null);
  const [prompt, setPrompt] = useState({ title: "", confirm: "", value: "" });
  const alertDialog = useRef<HTMLDialogElement>(null);
  const [alertMessage, setAlertMessage] = useState("");

  // Leaves room for the traffic lights outside fullscreen.
  const windowed = api.desktop && mac && !fullscreen;
  const filePath = active?.path ?? null;
  const panels = () => dock.current?.panels ?? [];
  const view = () => {
    const id = dock.current?.activePanel?.id;
    return id ? views.current[id] : null;
  };
  /** Lets pending markdown and deck saves land before their file moves. */
  const flushEditors = () => Promise.all(Object.values(views.current).map((v) => v?.flush()));
  const saveLayout = () => dock.current && localStorage.setItem("layout", JSON.stringify(dock.current.toJSON()));
  const toggleSidebar = () => setShowingSidebar((showing) => !showing);
  const expand = (...paths: string[]) =>
    setExpanded((prev) => {
      const next = [...prev];
      for (const p of paths) if (p && !next.includes(p)) next.push(p);
      return next.length === prev.length ? prev : next;
    });

  // Listeners are added once and reach the latest render through this.
  const onCommand = useRef<(command: Command) => void>(null);
  onCommand.current = (command) => {
    const field = document.activeElement;
    const editable = (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && !field.readOnly;
    if ((command === "undo" || command === "redo") && editable) {
      document.execCommand(command);
      return;
    }
    const pane = view();
    const page = pane?.page();
    // New files go in the selected folder, or the first one when none is.
    const target = folderPath ?? folders[0]?.path;
    const needFolder = () => showError("Create a folder first.");
    const commands: Record<Command, () => void> = {
      newMarkdown: () => (target ? newFile(target, "md") : needFolder()),
      newDeck: () => (target ? newFile(target, "cards") : needFolder()),
      // Like the sidebar's New Folder button; the add button makes one inside the selected folder.
      newFolder: () => newFolder(),
      importPDF: () => (target ? importInto(target) : needFolder()),
      quickOpen: () => setQuickOpening("files"),
      commandPalette: () => setQuickOpening("commands"),
      rename: () => filePath && renameActive(filePath),
      revealInSidebar,
      trash: () => filePath && trashItems([{ path: filePath, kind: "file" }]),
      closeTab: () => {
        const panel = dock.current?.activePanel;
        if (panel) closeTab(panel.api, pathOf(panel));
      },
      reopenTab,
      settings: () => (api.desktop ? void api.openSettings() : setShowingSettings(true)),
      undo: () => pane?.undo(),
      redo: () => pane?.redo(),
      find: () => pane?.find(),
      findNext: () => pane?.findStep(1),
      findPrevious: () => pane?.findStep(-1),
      toggleSidebar,
      toggleNotes: () => pane?.toggleNotes(),
      toggleSplit,
      zoomIn: () => pane?.zoomIn(),
      zoomOut: () => pane?.zoomOut(),
      zoomReset: () => pane?.zoom(1),
      zoomFit: () => pane?.zoom(null),
      nextTab: () => stepTab(1),
      previousTab: () => stepTab(-1),
      previousPage: () => page && pane?.goToPage(page.current - 1),
      nextPage: () => page && pane?.goToPage(page.current + 1),
      firstPage: () => pane?.goToPage(1),
      lastPage: () => page && pane?.goToPage(page.count),
      goToPage: async () => {
        if (!page) return;
        const answer = await ask(`Go to Page (1–${page.count})`, "Go", String(page.current));
        const number = Number(answer);
        if (answer && Number.isFinite(number)) pane?.goToPage(number);
      },
      highlight: () => pane?.highlight(),
      addNote: () => pane?.addNote(),
      addImage: () => pane?.addImage(),
      editCards: () => pane?.startEditing(),
    };
    commands[command]();
  };

  /** Runs the shortcuts the menu bar handles in the desktop app. Those that do nothing right now are left to the browser. */
  const onShortcut = useRef<(event: KeyboardEvent) => void>(null);
  onShortcut.current = (event) => {
    const command = commandFor(event, mac);
    // The handler below sees to the sidebar, so a text editor's own ⌘B wins.
    if (!command || command === "toggleSidebar") return;
    const undoing = command === "undo" || command === "redo";
    // Text fields and the markdown editor undo by themselves.
    if (undoing && (event.target as Element).closest("input, textarea, [contenteditable=true]")) return;
    if (!undoing && command !== "commandPalette" && !applies(command)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!document.querySelector("dialog[open]")) onCommand.current?.(command);
  };

  /** Whether each command does anything right now; the palette lists only those that do. */
  function applies(command: Command) {
    const type = filePath ? fileType(filePath) : null;
    const pdf = type === "pdf";
    const pdfCommands: Command[] = [
      "find",
      "findNext",
      "findPrevious",
      "toggleNotes",
      "zoomIn",
      "zoomOut",
      "zoomReset",
      "zoomFit",
      "previousPage",
      "nextPage",
      "firstPage",
      "lastPage",
      "goToPage",
      "highlight",
      "addNote",
      "addImage",
    ];
    if (pdfCommands.includes(command)) return pdf;
    switch (command) {
      // Opening the palette from itself, or undoing in its search field, means nothing.
      case "commandPalette":
      case "undo":
      case "redo":
        return false;
      case "rename":
      case "trash":
      case "closeTab":
      case "revealInSidebar":
        return filePath != null;
      case "reopenTab":
        return closedTabs.length > 0;
      case "nextTab":
      case "previousTab":
      case "toggleSplit":
        return panels().length > 1;
      case "editCards":
        return type === "cards";
      default:
        return true;
    }
  }

  async function renameActive(path: string) {
    const name = await ask("Rename", "Rename", title(path));
    if (name != null) await renameItem(path, "file", name);
  }

  /** Shows the active file in the sidebar and moves the keyboard there, so arrows and Enter browse the library. */
  function revealInSidebar() {
    const file = filePath && allFiles(folders).find((f) => f.path === filePath);
    const target = file ? file.path : (folderPath ?? folders[0]?.path);
    if (!target) return;
    flushSync(() => {
      setShowingSidebar(true);
      expand(...ancestorFolders(folders, file ? file.folderPath : target).filter((p) => p !== target));
    });
    tree.current?.focusItem(target);
  }

  /** Activates the next or previous tab, across split panes and round the ends. */
  function stepTab(step: 1 | -1) {
    const all = dock.current?.groups.flatMap((group) => group.panels) ?? [];
    const index = all.findIndex((panel) => panel.id === dock.current?.activePanel?.id);
    if (all.length < 2 || index < 0) return;
    all[(index + step + all.length) % all.length].api.setActive();
  }

  /** Reopens the most recently closed tab whose file is still there. */
  function reopenTab() {
    const existing = new Set(allFiles(store.get().library).map((file) => file.path));
    while (closedTabs.length) {
      const path = closedTabs.pop()!;
      if (existing.has(path)) return openFile(path);
    }
  }

  const paletteCommands = (Object.keys(commandInfo) as Command[]).filter(applies).map((id) => {
    const { label, accelerator, inBrowser }: CommandInfo = commandInfo[id];
    const shortcut = (!api.desktop && inBrowser) || accelerator;
    return { id, label, shortcut: shortcut && formatAccelerator(shortcut, mac) };
  });

  useEffect(() => {
    // The web app's first load can fail, and its server then reports changes once it's back.
    let restored = false;
    async function load() {
      await reload();
      if (restored) return;
      restored = true;
      restoreLayout();
    }
    perform(load);
    const listening = [
      api.on("fullscreen", setFullscreen),
      followInvertPDFs(),
      api.on("command", (command) => onCommand.current?.(command)),
      api.on("libraryChanged", (paths) => {
        // Tabs follow the app's own renames and moves, so a file missing now went another way, such as by an agent.
        // Files may still be mid-move; the next change brings the sidebar up to date.
        load().then(closeMissing, () => {});
        announceChanges(paths);
      }),
    ];
    function onkeydown(event: KeyboardEvent) {
      const mod = mac ? event.metaKey : event.ctrlKey;
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "b" && !event.defaultPrevented) {
        event.preventDefault();
        toggleSidebar();
      } else if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "Tab") {
        // Control+Tab switches tabs as in browsers, alongside the Go menu's shortcuts.
        event.preventDefault();
        onCommand.current?.(event.shiftKey ? "previousTab" : "nextTab");
      }
    }
    window.addEventListener("keydown", onkeydown);
    // Before the page, as a menu bar would: the sidebar takes any letter as the start of a filter.
    const onshortcut = (event: KeyboardEvent) => onShortcut.current?.(event);
    if (!api.desktop) window.addEventListener("keydown", onshortcut, true);
    return () => {
      window.removeEventListener("keydown", onkeydown);
      window.removeEventListener("keydown", onshortcut, true);
      for (const stop of listening) stop();
    };
  }, []);

  function onReady({ api: dockApi }: DockviewReadyEvent) {
    dock.current = dockApi;
    setDockApi(dockApi);
    dockApi.onDidActivePanelChange(({ panel }) => setActive(panel ? { id: panel.id, path: pathOf(panel) } : null));
    dockApi.onDidLayoutChange(saveLayout);
  }

  /** Reopens the last session's layout, leaving out files that have gone since. */
  function restoreLayout() {
    const saved = localStorage.getItem("layout");
    if (!saved || !dock.current) return;
    try {
      dock.current.fromJSON(JSON.parse(saved));
    } catch {
      dock.current.clear();
    }
    closeMissing();
  }

  /** Closes the tabs whose file has gone. Saves to a file that has gone fail, so a pending one shows an error instead. */
  function closeMissing() {
    const existing = new Set(allFiles(store.get().library).map((file) => file.path));
    for (const panel of panels().filter((p) => !existing.has(pathOf(p)))) panel.api.close();
  }

  function showError(error: unknown) {
    setAlertMessage(String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '\w+': (Error: )?/, ""));
    alertDialog.current!.showModal();
  }

  async function perform(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      showError(error);
    }
  }

  function ask(title: string, confirm: string, value = ""): Promise<string | null> {
    const dialog = promptDialog.current!;
    flushSync(() => setPrompt({ title, confirm, value }));
    dialog.returnValue = "";
    dialog.showModal();
    // Selected, so typing replaces a suggested name or page number.
    promptInput.current!.select();
    return new Promise((resolve) =>
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok" ? promptInput.current!.value : null), { once: true }),
    );
  }

  async function reload() {
    store.set({ library: await api.listLibrary() });
  }

  async function newFolder(parent?: string) {
    const name = await ask("New Folder", "Create");
    if (name == null) return;
    await perform(async () => {
      const created = await api.createFolder(name, parent);
      expand(...(parent ? [parent] : []), created);
      setFolderPath(created);
      await reload();
    });
  }

  async function importInto(target: string | null) {
    await perform(async () => {
      if (!target) return;
      const imported = await api.importPDF(target);
      if (!imported) return;
      await reload();
      openFile(imported);
    });
  }

  async function newFile(target: string, type: "md" | "cards") {
    const name = await ask(type === "md" ? "New Markdown File" : "New Flashcard Deck", "Create");
    if (name == null) return;
    await perform(async () => {
      const created = await (type === "md" ? api.createMarkdown(target, name) : api.createDeck(target, name));
      await reload();
      openFile(created);
    });
  }

  /** Opens `path` as a tab in the active group, or in a new group to its right with `beside`; a file already open just gets focus. */
  function openFile(path: string, beside = false) {
    const library = store.get().library;
    const match = allFiles(library).find((p) => p.path === path);
    setFolderPath(match?.folderPath ?? null);
    if (match) expand(...ancestorFolders(library, match.folderPath));
    remember([path, ...store.get().recent.filter((p) => p !== path)]);
    const dockApi = dock.current;
    if (!dockApi) return;
    // Two panels on one file would overwrite each other's saves.
    const open = panels().find((p) => pathOf(p) === path);
    if (open) return open.api.setActive();
    const group = dockApi.activeGroup;
    dockApi.addPanel({
      id: crypto.randomUUID(),
      component: "file",
      title: title(path),
      params: { path },
      ...(beside && group && { position: { referenceGroup: group, direction: "right" } }),
    });
  }

  /** Moves the active file into a group of its own on the right, or gathers every file back into one group. */
  function toggleSplit() {
    const dockApi = dock.current;
    const panel = dockApi?.activePanel;
    if (!dockApi || !panel) return;
    if (dockApi.groups.length > 1) {
      const target = dockApi.groups[0];
      for (const p of panels()) if (p.group !== target) p.api.moveTo({ group: target });
      panel.api.setActive();
    } else if (panel.group.panels.length > 1) {
      panel.api.moveTo({ group: panel.group, position: "right" });
    }
  }

  function remember(recent: string[]) {
    store.set({ recent: recent.slice(0, 20) });
    localStorage.setItem("recent", JSON.stringify(store.get().recent));
  }

  /** Closes the panels showing what `matches`, letting pending saves land first so they can't recreate it. */
  async function closeShowing(matches: (path: string) => boolean) {
    const showing = panels().filter((p) => matches(pathOf(p)));
    if (!showing.length) return;
    await flushEditors();
    flushSync(() => showing.forEach((p) => p.api.close()));
  }

  /** Moves the panels and recent files showing what `move` renames. */
  function follow(move: (path: string) => string) {
    for (const panel of panels()) {
      const path = move(pathOf(panel));
      if (path === pathOf(panel)) continue;
      panel.api.updateParameters({ path });
      panel.api.setTitle(title(path));
    }
    const current = dock.current?.activePanel;
    if (current) setActive({ id: current.id, path: pathOf(current) });
    saveLayout();
    remember(store.get().recent.map(move));
  }

  function rewritePath(path: string, from: string, to: string) {
    if (path === from) return to;
    if (inFolder(path, from)) return to + path.slice(from.length);
    return path;
  }

  async function renameItem(target: string, kind: "folder" | "file", name: string) {
    await perform(async () => {
      await flushEditors();
      const renamed = kind === "folder" ? await api.renameFolder(target, name) : await api.renameFile(target, name);
      if (renamed === target) return;
      follow((p) => rewritePath(p, target, renamed));
      if (kind === "folder") {
        setExpanded((prev) => prev.map((p) => rewritePath(p, target, renamed)));
        setFolderPath((prev) => (prev ? rewritePath(prev, target, renamed) : prev));
      }
      await reload();
    });
  }

  async function moveItems(sources: string[], targetFolder: string | null) {
    await perform(async () => {
      await flushEditors();
      const moves: [string, string][] = [];
      try {
        for (const source of sources) {
          const destination = await api.move(source, targetFolder);
          if (destination !== source) moves.push([source, destination]);
        }
      } finally {
        // Items moved before a failure still need their tabs and paths updated.
        if (moves.length) {
          const remap = (p: string) => moves.reduce((acc, [from, to]) => rewritePath(acc, from, to), p);
          follow(remap);
          setExpanded((prev) => prev.map(remap));
          setFolderPath((prev) => (prev ? remap(prev) : prev));
          await reload();
        }
      }
    });
  }

  async function dropExternalFiles(files: File[], targetFolder: string) {
    await perform(async () => {
      let lastImported: string | null = null;
      try {
        for (const file of files) lastImported = await api.importDroppedPDF(file, targetFolder);
      } finally {
        await reload();
      }
      if (lastImported) openFile(lastImported);
    });
  }

  async function trashItems(targets: { path: string; kind: "folder" | "file" }[]) {
    await perform(async () => {
      const matches = (p: string) =>
        targets.some((t) => p === t.path || (t.kind === "folder" && inFolder(p, t.path)));
      await closeShowing(matches);
      try {
        for (const target of targets) {
          if (target.kind === "folder") await api.trashFolder(target.path);
          else await api.trashFile(target.path);
        }
      } finally {
        await reload();
      }
      setExpanded((prev) => prev.filter((p) => !matches(p)));
      setFolderPath((prev) => (prev && matches(prev) ? null : prev));
      remember(store.get().recent.filter((p) => !matches(p)));
    });
  }

  async function addMenu(target: string) {
    const choice = await contextMenu(addToFolderItems);
    addToFolder(choice, target, { onNewFolder: newFolder, onImportPDF: importInto, onNewFile: newFile });
  }

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);

    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const containerWidth = main.current?.clientWidth ?? window.innerWidth;
    const max = Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, containerWidth - MIN_DOCK));
    let latest = startWidth;

    setResizing(true);

    function onMove(move: PointerEvent) {
      latest = Math.round(Math.min(max, Math.max(SIDEBAR.min, startWidth + move.clientX - startX)));
      setSidebarWidth(latest);
    }

    function onEnd() {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      setResizing(false);
      localStorage.setItem(SIDEBAR.key, String(latest));
    }

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  }

  function resetWidth() {
    setSidebarWidth(SIDEBAR.fallback);
    localStorage.setItem(SIDEBAR.key, String(SIDEBAR.fallback));
  }

  return (
    <>
      <main
        ref={main}
        className={`${windowed ? "windowed" : ""} ${showingSidebar ? "" : "sidebar-hidden"} ${resizing ? "resizing" : ""}`}
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        {/* Kept in place while hidden, so it can slide out; `inert` keeps it out of reach meanwhile. */}
        <aside id="sidebar" inert={!showingSidebar}>
          <FileTree
            ref={tree}
            folders={folders}
            expanded={expanded}
            onExpandedChange={setExpanded}
            activeFile={filePath}
            onSelectFolder={setFolderPath}
            onOpenFile={openFile}
            onRename={renameItem}
            onMove={moveItems}
            onDropExternalFiles={dropExternalFiles}
            onTrash={trashItems}
            onNewFolder={newFolder}
            onImportPDF={importInto}
            onNewFile={newFile}
            onEditCards={(path) => {
              flushSync(() => openFile(path));
              view()?.startEditing();
            }}
          />
        </aside>
        {showingSidebar && (
          <div
            className={`resize-sash ${resizing ? "active" : ""}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuenow={sidebarWidth}
            aria-valuemin={SIDEBAR.min}
            aria-valuemax={SIDEBAR.max}
            onPointerDown={startResize}
            onDoubleClick={resetWidth}
          />
        )}
        <section id="dock">
          <Panes.Provider value={{ views, active: active?.id ?? null, openFile, onerror: showError }}>
            <DockviewReact
              components={components}
              defaultTabComponent={FileTab}
              watermarkComponent={Watermark}
              onReady={onReady}
              theme={theme}
              defaultRenderer="always"
              disableFloatingGroups
            />
          </Panes.Provider>
          <PaneEdges api={dockApi} />
        </section>
        {/* Rendered after #dock so Electron's DOM-order app-region hit test keeps these buttons clickable over drag regions. */}
        <div id="window-controls">
          <IconButton name="sidebar" size={16} title={showingSidebar ? "Hide Sidebar" : "Show Sidebar"} onClick={toggleSidebar} />
          {showingSidebar && (
            <>
              <IconButton name="newFolder" size={16} title="New Folder" onClick={() => newFolder()} />
              <IconButton name="newFile" size={16} title="Add to Folder" onClick={() => folderPath && addMenu(folderPath)} disabled={!folderPath} />
              {/* In place of the menu bar, and for tablets without a keyboard. */}
              {!api.desktop && <IconButton name="command" size={16} title="Commands" onClick={() => setQuickOpening("commands")} />}
            </>
          )}
        </div>
      </main>

      <ContextMenu />
      <Saving />
      <BackupNotice />
      <SettingsDialog open={showingSettings} onClose={() => setShowingSettings(false)} />
      <QuickOpen
        open={quickOpening}
        commands={paletteCommands}
        onClose={() => setQuickOpening(null)}
        onOpen={openFile}
        onRun={(id) => onCommand.current?.(id as Command)}
      />

      <dialog
        ref={promptDialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close("cancel");
        }}
      >
        <form method="dialog">
          <h2>{prompt.title}</h2>
          <input
            required
            ref={promptInput}
            placeholder="Name"
            value={prompt.value}
            onChange={(event) => setPrompt({ ...prompt, value: event.target.value })}
          />
          <div className="buttons">
            <Button type="submit" size="sm" value="ok">
              {prompt.confirm}
            </Button>
            <Button type="submit" variant="ghost" size="sm" value="cancel" formNoValidate>
              Cancel
            </Button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={alertDialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <form method="dialog">
          <h2>Something went wrong</h2>
          <p>{alertMessage}</p>
          <div className="buttons">
            <Button type="submit" size="sm">
              OK
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
