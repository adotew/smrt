// The web app's server: serves the phone app (web.html, built into dist-web/) and the library calls it makes, so decks,
// quizzes and notes can be studied from a phone. Like mcp.ts it runs with Node, without Electron, and both default to
// the same library. Anyone who can reach it can read the library and study its decks, so it listens on localhost only;
// publish it on a private network, such as with `tailscale serve`.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import monoFont from "../src/styles/fonts/jetbrains-mono-variable.ttf";
import { createLibrary, withPageStyle } from "./library.ts";
import type { Handlers } from "./main.ts";
import pageStyle from "./page.css";
import { userData } from "./userData.ts";
import visualShell from "./visual.html";
import { watchLibrary } from "./watch.ts";

const port = Number(process.env.PORT ?? 4310);
const libraryPath = path.join(userData(), "Library");
const webPath = path.join(__dirname, "../dist-web");

const library = createLibrary(libraryPath, {
  trash: () => Promise.reject(new Error("Files can't be deleted on the web.")),
  versionsPath: path.join(userData(), "Versions"),
});

/** The calls the web app makes, as main.ts's handlers name them; anything else is refused. */
const handlers = {
  listLibrary: library.listLibrary,
  readMarkdown: library.readMarkdown,
  readDeck: library.readDeck,
  saveDeck: library.saveDeck,
  readQuiz: library.readQuiz,
} satisfies Partial<Handlers>;

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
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
const sandbox = { "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-modals" };

type Response = http.ServerResponse;

function send(response: Response, status: number, body: string | Uint8Array, headers: http.OutgoingHttpHeaders = {}) {
  response.writeHead(status, { "cache-control": "no-cache", ...headers });
  response.end(body);
}

async function readBody(request: http.IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    // Decks carry images as data URLs, so they can be large, but not this large.
    if (size > 50 * 1024 * 1024) throw new Error("That request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function call(name: string, request: http.IncomingMessage, response: Response) {
  const site = request.headers["sec-fetch-site"];
  if (request.method !== "POST" || (site && site !== "same-origin")) return send(response, 403, "");
  const json = { "content-type": "application/json" };
  if (!Object.hasOwn(handlers, name)) return send(response, 404, JSON.stringify({ error: "That can only be done in the Smrt app." }), json);
  try {
    const args: unknown = JSON.parse(await readBody(request));
    if (!Array.isArray(args)) throw new Error("Arguments must be a list.");
    const handler = handlers[name as keyof typeof handlers] as (...args: unknown[]) => unknown;
    send(response, 200, JSON.stringify({ value: (await handler(...args)) ?? null }), json);
  } catch (error) {
    send(response, 400, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }), json);
  }
}

const listeners = new Set<Response>();
watchLibrary(libraryPath, (paths) => {
  for (const listener of listeners) listener.write(`data: ${JSON.stringify(paths)}\n\n`);
});
// Proxies close streams that stay quiet.
setInterval(() => {
  for (const listener of listeners) listener.write(": still here\n\n");
}, 30_000).unref();

/** Library files that changed on disk, as main.ts sends them to the app, as server-sent events. */
function events(request: http.IncomingMessage, response: Response) {
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  response.write(": connected\n\n");
  listeners.add(response);
  request.on("close", () => listeners.delete(response));
}

/** What the smrt-file protocol serves in main.ts: `app/` for the app's own files, `library/<absolute path>` for the library's. */
async function file(name: string, response: Response) {
  if (name === "app/page.css") return send(response, 200, pageStyle, { "content-type": "text/css" });
  if (name === "app/visual.html") return send(response, 200, visualShell, { "content-type": types[".html"], ...sandbox });
  if (name === "app/jetbrains-mono.ttf") return send(response, 200, monoFont, { "content-type": "font/ttf" });
  if (!name.startsWith("library/")) return send(response, 404, "");
  let target: string;
  try {
    target = library.inLibrary("/" + decodeURIComponent(name.slice("library/".length)));
  } catch {
    return send(response, 404, "");
  }
  // shortcut: assumes UTF-8, as nearly all generated pages are; sniff the charset if others turn up.
  const body = /\.html$/i.test(target)
    ? withPageStyle(await fs.promises.readFile(target, "utf8"), "/files/app/page.css")
    : await fs.promises.readFile(target);
  send(response, 200, body, { "content-type": typeOf(target), ...sandbox });
}

/** The built web app; its hashed assets never change, so browsers may keep them. */
async function app(pathname: string, response: Response) {
  const target = path.join(webPath, pathname === "/" ? "web.html" : pathname);
  if (!target.startsWith(webPath + path.sep)) return send(response, 404, "");
  const body = await fs.promises.readFile(target);
  send(response, 200, body, {
    "content-type": typeOf(target),
    ...(pathname.startsWith("/assets/") && { "cache-control": "public, max-age=31536000, immutable" }),
  });
}

http
  .createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url ?? "/", "http://localhost");
      if (pathname === "/api/events") events(request, response);
      else if (pathname.startsWith("/api/")) await call(pathname.slice("/api/".length), request, response);
      else if (pathname.startsWith("/files/")) await file(pathname.slice("/files/".length), response);
      else await app(decodeURIComponent(pathname), response);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!response.headersSent) send(response, code === "ENOENT" || code === "EISDIR" ? 404 : 500, "");
      if (code !== "ENOENT") console.error(error);
    }
  })
  .listen(port, "127.0.0.1", () => console.log(`Smrt's web app is at http://127.0.0.1:${port}, for the library in ${libraryPath}`));
