export interface CommandInfo {
  label: string;
  accelerator?: string;
  inBrowser?: string;
}

export function commandList(mac: boolean) {
  const annotate = (key: string) => (mac ? `Ctrl+Cmd+${key}` : `Ctrl+Alt+${key}`);
  return {
    newMarkdown: { label: "New Markdown File…", accelerator: "CmdOrCtrl+N", inBrowser: annotate("M") },
    newDeck: { label: "New Flashcard Deck…" },
    newFolder: { label: "New Folder…", accelerator: "Alt+CmdOrCtrl+N" },
    importPDF: { label: "Import PDF…", accelerator: "CmdOrCtrl+O" },
    quickOpen: { label: "Go to File…", accelerator: "CmdOrCtrl+P" },
    commandPalette: { label: "Command Palette…", accelerator: "Shift+CmdOrCtrl+P" },
    rename: { label: "Rename…" },
    revealInSidebar: { label: "Reveal in Sidebar", accelerator: "Shift+CmdOrCtrl+E" },
    trash: { label: "Move to Trash" },
    closeTab: { label: "Close Tab", accelerator: "CmdOrCtrl+W", inBrowser: annotate("W") },
    reopenTab: { label: "Reopen Closed Tab", accelerator: "Shift+CmdOrCtrl+T", inBrowser: `Shift+${annotate("T")}` },
    settings: { label: "Settings…", accelerator: "CmdOrCtrl+," },

    undo: { label: "Undo", accelerator: "CmdOrCtrl+Z" },
    redo: { label: "Redo", accelerator: "Shift+CmdOrCtrl+Z" },
    find: { label: "Find…", accelerator: "CmdOrCtrl+F" },
    findNext: { label: "Find Next", accelerator: "CmdOrCtrl+G" },
    findPrevious: { label: "Find Previous", accelerator: "Shift+CmdOrCtrl+G" },

    toggleSidebar: { label: "Toggle Sidebar", accelerator: "CmdOrCtrl+B" },
    toggleNotes: { label: "Toggle Notes", accelerator: "CmdOrCtrl+Shift+N", inBrowser: `Shift+${annotate("N")}` },
    toggleSplit: { label: "Toggle Split View", accelerator: "CmdOrCtrl+\\" },
    zoomReset: { label: "Actual Size", accelerator: "CmdOrCtrl+0" },
    zoomIn: { label: "Zoom In", accelerator: "CmdOrCtrl+=" },
    zoomOut: { label: "Zoom Out", accelerator: "CmdOrCtrl+-" },
    zoomFit: { label: "Zoom to Fit", accelerator: "CmdOrCtrl+9" },

    nextTab: { label: "Next Tab", accelerator: "Shift+CmdOrCtrl+]", inBrowser: annotate("]") },
    previousTab: { label: "Previous Tab", accelerator: "Shift+CmdOrCtrl+[", inBrowser: annotate("[") },
    previousPage: { label: "Previous Page", accelerator: "Alt+CmdOrCtrl+Up" },
    nextPage: { label: "Next Page", accelerator: "Alt+CmdOrCtrl+Down" },
    firstPage: { label: "First Page" },
    lastPage: { label: "Last Page" },
    goToPage: { label: "Go to Page…", accelerator: "Alt+CmdOrCtrl+G" },

    highlight: { label: "Highlight Selection", accelerator: annotate("H") },
    addNote: { label: "Add Note to Page", accelerator: annotate("T") },
    addImage: { label: "Add Image to Page…" },
    editCards: { label: "Edit Cards" },
  } satisfies Record<string, CommandInfo>;
}

export type Command = keyof ReturnType<typeof commandList>;

const symbols: Record<string, string> = {
  Cmd: "⌘",
  Ctrl: "⌃",
  Alt: "⌥",
  Shift: "⇧",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Backspace: "⌫",
  Enter: "↩",
};
const macOrder = ["Ctrl", "Alt", "Shift", "Cmd"];

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const punctuation: Record<string, string> = { BracketLeft: "[", BracketRight: "]", Backslash: "\\", Comma: ",", Equal: "=", Minus: "-" };

export function commandFor(event: Keys, mac: boolean): Command | null {
  const typed = event.key.replace(/^Arrow/, "").toUpperCase();
  const placed = /^[A-Z]$/.test(typed) ? null : (punctuation[event.code] ?? /^(?:Key|Digit)(\w)$/.exec(event.code)?.[1] ?? null);
  function matches(accelerator: string, pressed: string | null) {
    const parts = accelerator.split(/\+(?!$)/).map((part) => (part === "CmdOrCtrl" ? (mac ? "Cmd" : "Ctrl") : part));
    const key = parts.pop()!.toUpperCase();
    const plus = key === "=" && pressed === "+";
    return (
      (key === pressed || plus) &&
      event.metaKey === parts.includes("Cmd") &&
      event.ctrlKey === parts.includes("Ctrl") &&
      event.altKey === parts.includes("Alt") &&
      (plus || event.shiftKey === parts.includes("Shift"))
    );
  }
  const commands = Object.entries(commandList(mac)) as [Command, CommandInfo][];
  for (const pressed of [typed, placed]) {
    if (!pressed) continue;
    const found = commands.find(([, info]) => [info.accelerator, info.inBrowser].some((keys) => keys && matches(keys, pressed)));
    if (found) return found[0];
  }
  return null;
}

export function formatAccelerator(accelerator: string, mac: boolean) {
  const parts = accelerator.split(/\+(?!$)/).map((part) => (part === "CmdOrCtrl" ? (mac ? "Cmd" : "Ctrl") : part));
  const key = parts.pop()!;
  if (!mac) {
    const order = ["Ctrl", "Alt", "Shift"];
    return [...parts.sort((a, b) => order.indexOf(a) - order.indexOf(b)), key].join("+");
  }
  const modifiers = parts.sort((a, b) => macOrder.indexOf(a) - macOrder.indexOf(b)).map((part) => symbols[part]);
  return modifiers.join("") + (symbols[key] ?? key.toUpperCase());
}
