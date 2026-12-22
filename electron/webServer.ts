// The web app's server: serves the web app (web.html, built into dist-web/), the library's files, and the calls
// `window.smrt` makes in the desktop app (src/web/bridge.ts). server.ts runs it; tests make their own.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { backupState } from "./backup.ts";
import { createLibrary, withPageStyle } from "./library.ts";
import type { Handlers } from "./main.ts";
import { createTrash } from "./trash.ts";
import { watchLibrary } from "./watch.ts";

const MB = 1024 * 1024;

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};
const typeOf = (file: string) => types[path.extname(file).toLowerCase()] ?? "application/octet-stream";

/**
 * Pages in the library and visuals run on this origin, so this header sandboxes them as their frames do, even when
 * opened on their own. Their origin is then opaque, and the API refuses them below.
 */
const sandbox = { "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals" };

type Request = http.IncomingMessage;
type Response = http.ServerResponse;

/** An error with the HTTP status it's answered with. */
class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function send(response: Response, status: number, body: string | Uint8Array, headers: http.OutgoingHttpHeaders = {}) {
  response.writeHead(status, { "cache-control": "no-cache", ...headers });
  response.end(body);
}

const sendJSON = (response: Response, status: number, value: unknown) =>
  send(response, status, JSON.stringify(value), { "content-type": "application/json" });

/**
 * Whether the `Host` header names this server. A malicious website can point its own domain at 127.0.0.1 and so reach
 * the server as its own origin (DNS rebinding), but the header then holds that domain. It can't do so with an address,
 * or with a name under ts.net, which Tailscale assigns. Other names have to be listed in `hosts`.
 */
export function knownHost(header: string | undefined, hosts: string[]) {
  let name: string;
  try {
    name = new URL(`http://${header}`).hostname;
  } catch {
    return false;
  }
  if (net.isIP(name.replace(/^\[|\]$/g, ""))) return true;
  return name === "localhost" || name.endsWith(".ts.net") || hosts.some((host) => host.toLowerCase() === name);
}

/** The chunks of a request's body, up to `limit` bytes. */
async function* limited(request: Request, limit: number) {
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Refused(413, "That is too large.");
    yield chunk;
  }
}

export interface WebServerOptions {
  libraryPath: string;
  versionsPath: string;
  trashPath: string;
  /** The settings of scripts/backup.sh, where it notes when a backup last worked. */
  backupPath: string;
  /** The built web app, dist-web/. */
  webPath: string;
  /** The pdfjs-dist package, whose fonts and decoders pdf.js loads as it needs them. */
  pdfjsPath: string;
  pageStyle: string;
  visualShell: string;
  monoFont: Uint8Array;
  /** Names the server may be reached by, besides localhost, addresses and Tailscale's names. */
  hosts: string[];
}

export function createWebServer(options: WebServerOptions) {
  const { libraryPath, versionsPath, webPath, pdfjsPath, hosts } = options;
  const library = createLibrary(libraryPath, { trash: createTrash(libraryPath, options.trashPath), versionsPath });

  // PDFs are read from /files/ and imported by `importPDF` below, as JSON can't carry their bytes.
  const { inLibrary, urlFile: _urlFile, importPDF: _importPDF, readPDF: _readPDF, ...exposed } = library;
  /** The calls the web app makes, as main.ts's handlers name them; anything else is refused. */
  const handlers = { ...(exposed satisfies Partial<Handlers>), readBackup: () => backupState(options.backupPath) };

  /**
   * Changes run one after another, as two devices editing the same PDF's pages at once would mix up its files. Reads
   * don't wait.
   */
  let changing: Promise<unknown> = Promise.resolve();
  function inTurn<T>(change: () => T | Promise<T>): Promise<T> {
    const result = changing.then(change);
    changing = result.catch(() => {});
    return result;
  }

  async function invoke(name: string, request: Request) {
    const chunks: Buffer[] = [];
    // Decks and annotations carry images as data URLs, so they can be large, but not this large.
    for await (const chunk of limited(request, 50 * MB)) chunks.push(chunk);
    const args: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(args)) throw new Error("Arguments must be a list.");
    const handler = handlers[name as keyof typeof handlers] as (...args: unknown[]) => unknown;
    return /^(list|read)/.test(name) ? handler(...args) : inTurn(() => handler(...args));
  }

  /** Imports the PDF in the request's body into the folder `folder`, under the name `name`. */
  async function importPDF(request: Request, query: URLSearchParams) {
    const name = query.get("name") ?? "";
    if (!name || /[\\/\0]/.test(name)) throw new Error("That PDF's name can't be used.");
    // The library copies it from here, so an upload that breaks off never shows up in the library.
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "smrt-import-"));
    try {
      const source = path.join(dir, name);
      await fs.promises.writeFile(source, limited(request, 500 * MB));
      return await inTurn(() => library.importPDF(source, query.get("folder") ?? ""));
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }

  async function call(name: string, request: Request, query: URLSearchParams, response: Response) {
    const site = request.headers["sec-fetch-site"];
    if (request.method !== "POST" || (site && site !== "same-origin")) return send(response, 403, "");
    // Browsers ask before sending these types to another site, and this server never agrees.
    const type = name === "importPDF" ? "application/pdf" : "application/json";
    if (request.headers["content-type"]?.split(";")[0] !== type) return send(response, 415, "");
    if (name !== "importPDF" && !Object.hasOwn(handlers, name)) {
      return sendJSON(response, 404, { error: "That can only be done in the Smrt app." });
    }
    try {
      const value = await (name === "importPDF" ? importPDF(request, query) : invoke(name, request));
      sendJSON(response, 200, { value: value ?? null });
    } catch (error) {
      // The rest of a refused upload is never read, so the connection can't be used again.
      if (!request.complete) response.setHeader("connection", "close");
      sendJSON(response, error instanceof Refused ? error.status : 400, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  const listeners = new Set<Response>();
  const unwatch = watchLibrary(libraryPath, (paths) => {
    for (const listener of listeners) listener.write(`data: ${JSON.stringify(paths)}\n\n`);
  });
  // Proxies close streams that stay quiet.
  const heartbeat = setInterval(() => {
    for (const listener of listeners) listener.write(": still here\n\n");
  }, 30_000).unref();

  /** Library files that changed on disk, as main.ts sends them to the app, as server-sent events. */
  function events(request: Request, response: Response) {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    response.write(": connected\n\n");
    listeners.add(response);
    request.on("close", () => listeners.delete(response));
  }

  /** What the smrt-file protocol serves in main.ts: `app/` for the app's own files, `library/<absolute path>` for the library's. */
  async function file(name: string, request: Request, response: Response) {
    if (name === "app/page.css") return send(response, 200, options.pageStyle, { "content-type": "text/css" });
    if (name === "app/visual.html") return send(response, 200, options.visualShell, { "content-type": types[".html"], ...sandbox });
    if (name === "app/jetbrains-mono.ttf") return send(response, 200, options.monoFont, { "content-type": "font/ttf" });
    if (!name.startsWith("library/")) return send(response, 404, "");
    let target: string;
    try {
      target = inLibrary("/" + decodeURIComponent(name.slice("library/".length)));
    } catch {
      return send(response, 404, "");
    }
    if (/\.html$/i.test(target)) {
      // shortcut: assumes UTF-8, as nearly all generated pages are; sniff the charset if others turn up.
      const html = withPageStyle(await fs.promises.readFile(target, "utf8"), "/files/app/page.css");
      return send(response, 200, html, { "content-type": types[".html"], ...sandbox });
    }
    // Browsers keep the file and ask whether it changed, so a PDF is only downloaded again after an edit.
    const { ino, size, mtimeMs } = await fs.promises.stat(target);
    const headers = { etag: `"${ino}-${size}-${mtimeMs}"`, ...sandbox };
    if (request.headers["if-none-match"] === headers.etag) return send(response, 304, "", headers);
    send(response, 200, await fs.promises.readFile(target), { "content-type": typeOf(target), ...headers });
  }

  /** Sends `name` from inside `folder`. */
  async function fileIn(folder: string, name: string, response: Response, headers: http.OutgoingHttpHeaders = {}) {
    const target = path.join(folder, name);
    if (!target.startsWith(folder + path.sep)) return send(response, 404, "");
    send(response, 200, await fs.promises.readFile(target), { "content-type": typeOf(target), ...headers });
  }

  const server = http.createServer(async (request, response) => {
    try {
      if (!knownHost(request.headers.host, hosts)) {
        return send(response, 421, "Smrt doesn't know this address. Add its name to SMRT_HOST on the server.");
      }
      const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
      // Where src/lib/pdf.ts looks for them, as in the desktop app.
      const pdfjs = /^\/node_modules\/pdfjs-dist\/((?:cmaps|standard_fonts|wasm)\/[\w.-]+)$/.exec(pathname);
      if (pathname === "/api/events") events(request, response);
      else if (pathname.startsWith("/api/")) await call(pathname.slice("/api/".length), request, searchParams, response);
      else if (pathname.startsWith("/files/")) await file(pathname.slice("/files/".length), request, response);
      else if (pdfjs) await fileIn(pdfjsPath, pdfjs[1], response, { "cache-control": "public, max-age=86400" });
      else {
        // The built app's hashed assets never change, so browsers may keep them.
        const immutable = pathname.startsWith("/assets/") && { "cache-control": "public, max-age=31536000, immutable" };
        await fileIn(webPath, pathname === "/" ? "web.html" : decodeURIComponent(pathname), response, immutable || {});
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!response.headersSent) send(response, code === "ENOENT" || code === "EISDIR" ? 404 : 500, "");
      if (code !== "ENOENT") console.error(error);
    }
  });
  server.on("close", () => {
    unwatch();
    clearInterval(heartbeat);
  });

  return { server, library };
}
