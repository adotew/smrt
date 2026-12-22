import type { SmrtApi } from "../../electron/preload.ts";
import { Unreachable } from "../lib/saver.ts";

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

/** Calls the handler of the same name in electron/webServer.ts. */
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

const base: Pick<SmrtApi, "platform" | "fileBase" | "on" | "importDroppedPDF"> & { readPDF(pdf: string): Promise<Uint8Array> } = {
  // Nothing on the web draws a Mac window's title bar.
  platform: "linux",
  fileBase,
  // JSON can't carry a PDF's bytes, so these two go around `call`.
  async readPDF(pdf) {
    const response = await request(`${fileBase}library/${pdf.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`);
    if (!response.ok) throw new Error("This PDF couldn't be loaded.");
    return new Uint8Array(await response.arrayBuffer());
  },
  importDroppedPDF: (file, folder) =>
    post(`api/importPDF?${new URLSearchParams({ folder, name: file.name })}`, "application/pdf", file) as Promise<string>,
  // web/Web.tsx follows the server's events itself.
  on: () => {},
};

// `window.smrt` on the web: the same calls as in the app, made over HTTP. Imported before anything that reads it.
// Only the calls the server offers work; the others reject, and the views report it.
window.smrt = new Proxy(base as unknown as SmrtApi, {
  get: (target, name: string) => (name in target ? target[name as keyof SmrtApi] : (...args: unknown[]) => call(name, args)),
});
