/** A command's name and shortcut, in Electron's accelerator syntax. */
export interface CommandInfo {
  label: string;
  accelerator?: string;
  /** Another shortcut for the web app, as browsers keep the usual one for their own tabs and windows. */
  inBrowser?: string;
}

/**
 * Every command the menus and the command palette offer. main.ts builds the menus from these and the palette lists them,
 * so a label or shortcut changes in one place.
 */
export function commandList(mac: boolean) {
  // Preview's annotation shortcuts; Control+Command doesn't exist elsewhere.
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
// macOS lists modifiers in this order whatever order they're written in.
const macOrder = ["Ctrl", "Alt", "Shift", "Cmd"];

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

const punctuation: Record<string, string> = { BracketLeft: "[", BracketRight: "]", Backslash: "\\", Comma: ",", Equal: "=", Minus: "-" };

/** The command a key press runs in the web app, which has no menu bar to handle shortcuts. */
export function commandFor(event: Keys, mac: boolean): Command | null {
  const typed = event.key.replace(/^Arrow/, "").toUpperCase();
  // Option turns letters into symbols, and other layouts keep brackets elsewhere, so the key's place counts too. A
  // letter's place doesn't when it typed a letter: Z and Y swap places in Germany.
  const placed = /^[A-Z]$/.test(typed) ? null : (punctuation[event.code] ?? /^(?:Key|Digit)(\w)$/.exec(event.code)?.[1] ?? null);
  function matches(accelerator: string, pressed: string | null) {
    const parts = accelerator.split(/\+(?!$)/).map((part) => (part === "CmdOrCtrl" ? (mac ? "Cmd" : "Ctrl") : part));
    const key = parts.pop()!.toUpperCase();
    // Zoom In is ⌘+ to most people, with or without Shift, depending on the layout.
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

/** Writes an accelerator as the menus show it: "⇧⌘P" on macOS, "Ctrl+Shift+P" elsewhere. */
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
