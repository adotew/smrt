import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Folder } from "../../electron/library.ts";

interface LibraryState {
  library: Folder[];
  /** Recently opened files, newest first; may name files since moved or deleted. */
  recent: string[];
}

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem("recent") ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

const FILE_TYPES = ["md", "cards", "quiz", "html"] as const;

export const fileType = (path: string) =>
  FILE_TYPES.find((type) => path.toLowerCase().endsWith(`.${type}`)) ?? "pdf";

export function filesOf(folder: Folder) {
  return [...folder.pdfs, ...folder.markdown, ...folder.decks, ...folder.quizzes, ...folder.html];
}

export function allFiles(folders: Folder[], prefix = ""): { name: string; path: string; folder: string; folderPath: string }[] {
  return folders.flatMap((f) => {
    const label = prefix ? `${prefix}/${f.name}` : f.name;
    return [
      ...filesOf(f).map((file) => ({ ...file, folder: label, folderPath: f.path })),
      ...allFiles(f.folders, label),
    ];
  });
}

let state: LibraryState = { library: [], recent: readRecent() };
const listeners = new Set<() => void>();

/** The library tree and recent files, shared by the sidebar, Quick Open and the app. */
export const store = {
  get: () => state,
  set(patch: Partial<LibraryState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export const useLibrary = () => useSyncExternalStore(store.subscribe, store.get);

/** Whether PDFs are inverted in dark mode, as a class for app.css, kept up with the setting. Returns a function that stops. */
export function followInvertPDFs() {
  const apply = (invert: boolean) => document.documentElement.classList.toggle("invert-pdfs", invert);
  window.smrt.readInvertPDFs().then(apply);
  return window.smrt.on("invertPDFs", apply);
}

const changeListeners = new Set<(paths: string[]) => void>();

/** Tells open files that these files changed on disk, as the app's file watcher reports. */
export function announceChanges(paths: string[]) {
  for (const listener of changeListeners) listener(paths);
}

/**
 * Calls `onChange` when any of `files` changes on disk, such as when an agent edits it. The app's own saves are
 * reported too, so `onChange` should compare what's on disk with what it shows.
 */
export function useFileChange(files: string[], onChange: () => void) {
  const latest = useRef(onChange);
  latest.current = onChange;
  const key = files.join("\0");
  useEffect(() => {
    const listener = (paths: string[]) => {
      if (paths.some((changed) => files.includes(changed))) latest.current();
    };
    changeListeners.add(listener);
    return () => void changeListeners.delete(listener);
  }, [key]);
}
