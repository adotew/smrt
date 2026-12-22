import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { BackupState } from "./backup.ts";
import type { Command, Handlers } from "./main.ts";

/** `window.smrt`: each handler in main.ts, invoked over IPC. */
export type SmrtApi = {
  [K in Exclude<keyof Handlers, "importPDFFile">]: (...args: Parameters<Handlers[K]>) => Promise<Awaited<ReturnType<Handlers[K]>>>;
} & {
  platform: NodeJS.Platform;
  /** Whether this is the Electron app, with a menu bar and windows, rather than the web app. */
  desktop: boolean;
  /** Where app and library files load from: `${fileBase}app/page.css`, `${fileBase}library/<absolute path>`. */
  fileBase: string;
  /** Imports a PDF dropped from outside, so the renderer can only name files the person actually dropped. */
  importDroppedPDF(file: File, folder: string): Promise<string>;
  /** How the web app's server is doing with its backups; the desktop app has no server. */
  readBackup?(): Promise<BackupState | null>;
  /** Each returns a function that stops listening. */
  on(channel: "fullscreen" | "invertPDFs", listener: (value: boolean) => void): () => void;
  on(channel: "command", listener: (value: Command) => void): () => void;
  /** Library files that changed on disk, as absolute paths. */
  on(channel: "libraryChanged", listener: (value: string[]) => void): () => void;
};

// A record, so leaving out or misspelling a handler is a type error.
const channels: Record<Exclude<keyof Handlers, "importPDFFile">, true> = {
  listLibrary: true,
  createFolder: true,
  renameFolder: true,
  trashFolder: true,
  move: true,
  importPDF: true,
  renameFile: true,
  trashFile: true,
  createMarkdown: true,
  readMarkdown: true,
  saveMarkdown: true,
  createDeck: true,
  readDeck: true,
  saveDeck: true,
  readQuiz: true,
  readPDF: true,
  readNotes: true,
  saveNotes: true,
  readAnnotations: true,
  saveAnnotations: true,
  readPosition: true,
  savePosition: true,
  editPage: true,
  restoreVersion: true,
  openSettings: true,
  readTheme: true,
  setTheme: true,
  readInvertPDFs: true,
  setInvertPDFs: true,
};

contextBridge.exposeInMainWorld("smrt", {
  platform: process.platform,
  desktop: true,
  // Served by the smrt-file protocol in main.ts.
  fileBase: "smrt-file://",
  importDroppedPDF: (file: File, folder: string) => ipcRenderer.invoke("importPDFFile", webUtils.getPathForFile(file), folder),
  ...Object.fromEntries(
    Object.keys(channels).map((channel) => [channel, (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)]),
  ),
  on: (channel: string, listener: (value: unknown) => void) => {
    const handler = (_event: unknown, value: unknown) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => void ipcRenderer.off(channel, handler);
  },
});
