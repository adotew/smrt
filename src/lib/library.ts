import { useSyncExternalStore } from "react";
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
