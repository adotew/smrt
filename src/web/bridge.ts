import type { Folder } from "../../server/library.ts";
import type { Handlers } from "../../server/webServer.ts";
import { allFiles } from "../lib/library.ts";
import { Unreachable } from "../lib/saver.ts";

/** `window.smrt`: the server's handlers, called over HTTP, and what the browser does itself. */
export type SmrtApi = {
  [K in keyof Handlers]: (...args: Parameters<Handlers[K]>) => Promise<Awaited<ReturnType<Handlers[K]>>>;
} & {
  platform: "darwin" | "linux";
  /** Where app and library files load from: `${fileBase}app/page.css`, `${fileBase}library/<absolute path>`. */
  fileBase: string;
  readPDF(pdf: string): Promise<Uint8Array<ArrayBuffer>>;
  /** Asks for a PDF and imports it; null when none is chosen. */
  importPDF(folder: string): Promise<string | null>;
  /** Imports a PDF dropped from outside. */
  importDroppedPDF(file: File, folder: string): Promise<string>;
  readInvertPDFs(): Promise<boolean>;
  setInvertPDFs(invert: boolean): Promise<void>;
  /** Each returns a function that stops listening. */
  on(channel: "invertPDFs", listener: (value: boolean) => void): () => void;
  /** Library files that changed on disk, as absolute paths. */
  on(channel: "libraryChanged", listener: (value: string[]) => void): () => void;
};

async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, options).catch(() => null);
  // Without an answer of its own, a proxy such as Tailscale's answers for the server.
  if (!response || [502, 503, 504].includes(response.status)) {
    throw new Unreachable("Smrt’s server can’t be reached. Check your connection.");
  }
  return response;
}

async function post(url: string, type: string, body: BodyInit, options?: RequestInit) {
  const response = await request(url, { method: "POST", headers: { "content-type": type }, body, ...options });
  // An answer that breaks off is as good as none.
  const result: { value?: unknown; error?: string } = await response.json().catch(() => {
    if (response.ok) throw new Unreachable("The connection to Smrt’s server broke off.");
    return {};
  });
  if (!response.ok || result.error) throw new Error(result.error ?? `Smrt’s server refused this (${response.status}).`);
  return result.value;
}

/** Calls the handler of the same name in server/webServer.ts. */
function call(name: string, args: unknown[]) {
  const body = JSON.stringify(args);
  return post(`api/${name}`, "application/json", body, {
    // Lets a save finish after the page closes. Browsers allow this for 64 KB, and a character takes up to 3 bytes.
    keepalive: name.startsWith("save") && body.length < 20_000,
    // A phone that changes networks can otherwise wait for minutes.
    signal: AbortSignal.timeout(60_000),
  });
}

const fileBase = new URL("files/", location.href).href;
const urlOf = (file: string) => `${fileBase}library/${file.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`;

const importPDFFile = (file: File, folder: string) =>
  post(`api/importPDF?${new URLSearchParams({ folder, name: file.name })}`, "application/pdf", file) as Promise<string>;

function pickPDF() {
  return new Promise<File | null>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

type Listener = (value: never) => void;
const listeners: Record<string, Set<Listener>> = {};
const emit = (channel: string, value: unknown) => listeners[channel]?.forEach((listener) => listener(value as never));

/** Reports every file as changed, for when changes may have been missed. Open files compare contents, so most do nothing. */
async function reportAll() {
  const library = (await call("listLibrary", []).catch(() => null)) as Folder[] | null;
  if (!library) return;
  const sidecars = (pdf: string) => ["notes", "annotations"].map((kind) => pdf.replace(/\.pdf$/i, `.${kind}.json`));
  emit("libraryChanged", allFiles(library).flatMap(({ path }) => (/\.pdf$/i.test(path) ? [path, ...sidecars(path)] : [path])));
}

/** Follows the server's changes to the library, as server-sent events. */
function follow() {
  let missed = false;
  function connect() {
    const events = new EventSource("api/events");
    events.onopen = () => {
      if (missed) void reportAll();
      missed = false;
    };
    events.onmessage = (event) => emit("libraryChanged", JSON.parse(event.data));
    events.onerror = () => {
      missed = true;
      // Browsers reconnect by themselves, but give up when a proxy answers for a server that is down.
      if (events.readyState === EventSource.CLOSED) setTimeout(connect, 5000);
    };
  }
  connect();
  // Phones drop the connection in the background without saying so.
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reportAll());
}
let following = false;

const INVERT = "invertPDFs";
const readInvert = () => localStorage.getItem(INVERT) === "true";
// Other tabs of this browser share the setting.
window.addEventListener("storage", (event) => event.key === INVERT && emit(INVERT, readInvert()));

/** What isn't a plain call to the server. */
const base = {
  // iPads say they are Macs, which suits their keyboards.
  platform: /^Mac/.test(navigator.platform) ? "darwin" : "linux",
  fileBase,
  // JSON can't carry a PDF's bytes, so these go around `call`.
  async readPDF(pdf: string) {
    const response = await request(urlOf(pdf));
    if (!response.ok) throw new Error("This PDF couldn’t be loaded.");
    return new Uint8Array(await response.arrayBuffer());
  },
  importDroppedPDF: importPDFFile,
  async importPDF(folder: string) {
    const file = await pickPDF();
    return file && importPDFFile(file, folder);
  },
  // Each browser keeps its own settings.
  readInvertPDFs: async () => readInvert(),
  async setInvertPDFs(invert: boolean) {
    localStorage.setItem(INVERT, String(invert));
    emit(INVERT, invert);
  },
  on(channel: string, listener: Listener) {
    (listeners[channel] ??= new Set()).add(listener);
    if (channel === "libraryChanged" && !following) {
      following = true;
      follow();
    }
    return () => void listeners[channel].delete(listener);
  },
};

// Imported before anything that reads it.
window.smrt = new Proxy(base as unknown as SmrtApi, {
  get: (target, name: string) => (name in target ? target[name as keyof SmrtApi] : (...args: unknown[]) => call(name, args)),
});
