import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { backupState } from "./backup.ts";
import { createLibrary, withPageStyle, type Library } from "../library/library.ts";
import { createTrash } from "../library/trash.ts";
import { watchLibrary } from "../library/watch.ts";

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

const compress = promisify(gzip);
const compressible = /\.(js|mjs|css|svg|ttf)$/;

const acceptsGzip = (header = "") =>
  header.split(",").some((coding) => /^\s*gzip\s*(;|$)/i.test(coding) && !/;\s*q=0(\.0*)?\s*$/i.test(coding));

const sandbox = { "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals" };

type Request = http.IncomingMessage;
type Response = http.ServerResponse;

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
  backupPath: string;
  webPath: string;
  pdfjsPath: string;
  pageStyle: string;
  visualShell: string;
  monoFont: Uint8Array;
  hosts: string[];
}

function createHandlers(library: Library, backupPath: string) {
  const { inLibrary: _inLibrary, importPDF: _importPDF, ...exposed } = library;
  return { ...exposed, readBackup: () => backupState(backupPath) };
}

export type Handlers = ReturnType<typeof createHandlers>;

export function createWebServer(options: WebServerOptions) {
  const { libraryPath, versionsPath, webPath, pdfjsPath, hosts } = options;
  const library = createLibrary(libraryPath, { trash: createTrash(libraryPath, options.trashPath), versionsPath });
  const handlers = createHandlers(library, options.backupPath);

  let changing: Promise<unknown> = Promise.resolve();
  function inTurn<T>(change: () => T | Promise<T>): Promise<T> {
    const result = changing.then(change);
    changing = result.catch(() => {});
    return result;
  }

  async function invoke(name: string, request: Request) {
    const chunks: Buffer[] = [];
    for await (const chunk of limited(request, 50 * MB)) chunks.push(chunk);
    const args: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!Array.isArray(args)) throw new Error("Arguments must be a list.");
    const handler = handlers[name as keyof typeof handlers] as (...args: unknown[]) => unknown;
    return /^(list|read)/.test(name) ? handler(...args) : inTurn(() => handler(...args));
  }

  async function importPDF(request: Request, query: URLSearchParams) {
    const name = query.get("name") ?? "";
    if (!name || /[\\/\0]/.test(name)) throw new Error("That PDF's name can't be used.");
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
    const type = name === "importPDF" ? "application/pdf" : "application/json";
    if (request.headers["content-type"]?.split(";")[0] !== type) return send(response, 415, "");
    if (name !== "importPDF" && !Object.hasOwn(handlers, name)) {
      return sendJSON(response, 404, { error: "Smrt’s server doesn’t know how to do that." });
    }
    try {
      const value = await (name === "importPDF" ? importPDF(request, query) : invoke(name, request));
      sendJSON(response, 200, { value: value ?? null });
    } catch (error) {
      if (!request.complete) response.setHeader("connection", "close");
      sendJSON(response, error instanceof Refused ? error.status : 400, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  const listeners = new Set<Response>();
  const unwatch = watchLibrary(libraryPath, (paths) => {
    for (const listener of listeners) listener.write(`data: ${JSON.stringify(paths)}\n\n`);
  });
  const heartbeat = setInterval(() => {
    for (const listener of listeners) listener.write(": still here\n\n");
  }, 30_000).unref();

  function events(request: Request, response: Response) {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    response.write(": connected\n\n");
    listeners.add(response);
    request.on("close", () => listeners.delete(response));
  }

  async function file(name: string, request: Request, response: Response) {
    if (name === "app/page.css") return send(response, 200, options.pageStyle, { "content-type": "text/css" });
    if (name === "app/visual.html") return send(response, 200, options.visualShell, { "content-type": types[".html"], ...sandbox });
    if (name === "app/jetbrains-mono.ttf") {
      return send(response, 200, options.monoFont, { "content-type": "font/ttf", "access-control-allow-origin": "*" });
    }
    if (!name.startsWith("library/")) return send(response, 404, "");
    let target: string;
    try {
      target = library.inLibrary("/" + decodeURIComponent(name.slice("library/".length)));
    } catch {
      return send(response, 404, "");
    }
    if (/\.html$/i.test(target)) {
      const html = withPageStyle(await fs.promises.readFile(target, "utf8"));
      return send(response, 200, html, { "content-type": types[".html"], ...sandbox });
    }
    const { ino, size, mtimeMs } = await fs.promises.stat(target);
    const headers = { etag: `"${ino}-${size}-${mtimeMs}"`, ...sandbox };
    if (request.headers["if-none-match"] === headers.etag) return send(response, 304, "", headers);
    send(response, 200, await fs.promises.readFile(target), { "content-type": typeOf(target), ...headers });
  }

  async function fileIn(folder: string, name: string, response: Response, headers: http.OutgoingHttpHeaders = {}) {
    const target = path.join(folder, name);
    if (!target.startsWith(folder + path.sep)) return send(response, 404, "");
    send(response, 200, await fs.promises.readFile(target), { "content-type": typeOf(target), ...headers });
  }

  const compressed = new Map<string, Promise<Buffer>>();
  async function asset(name: string, request: Request, response: Response) {
    const headers = { "cache-control": "public, max-age=31536000, immutable" };
    const target = path.join(webPath, name);
    if (!compressible.test(name) || !target.startsWith(path.join(webPath, "assets") + path.sep)) return fileIn(webPath, name, response, headers);
    if (!acceptsGzip(request.headers["accept-encoding"])) return fileIn(webPath, name, response, { ...headers, vary: "accept-encoding" });
    const file = await fs.promises.readFile(target);
    let body = compressed.get(target);
    if (!body) {
      body = compress(file);
      compressed.set(target, body);
      body.catch(() => compressed.delete(target));
    }
    send(response, 200, await body, { "content-type": typeOf(target), "content-encoding": "gzip", vary: "accept-encoding", ...headers });
  }

  const server = http.createServer(async (request, response) => {
    try {
      if (!knownHost(request.headers.host, hosts)) {
        return send(response, 421, "Smrt doesn't know this address. Add its name to SMRT_HOST on the server.");
      }
      const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
      const pdfjs = /^\/node_modules\/pdfjs-dist\/((?:cmaps|standard_fonts|wasm)\/[\w.-]+)$/.exec(pathname);
      if (pathname === "/api/events") events(request, response);
      else if (pathname.startsWith("/api/")) await call(pathname.slice("/api/".length), request, searchParams, response);
      else if (pathname.startsWith("/files/")) await file(pathname.slice("/files/".length), request, response);
      else if (pdfjs) await fileIn(pdfjsPath, pdfjs[1], response, { "cache-control": "public, max-age=86400" });
      else if (pathname.startsWith("/assets/")) await asset(decodeURIComponent(pathname), request, response);
      else await fileIn(webPath, pathname === "/" ? "index.html" : decodeURIComponent(pathname), response);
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
