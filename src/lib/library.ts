import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Folder } from "../../server/library/library.ts";

interface LibraryState {
  library: Folder[];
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

export function followInvertPDFs() {
  const apply = (invert: boolean) => document.documentElement.classList.toggle("invert-pdfs", invert);
  window.smrt.readInvertPDFs().then(apply);
  return window.smrt.on("invertPDFs", apply);
}

const changeListeners = new Set<(paths: string[]) => void>();

export function announceChanges(paths: string[]) {
  for (const listener of changeListeners) listener(paths);
}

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
