import type { SmrtApi } from "../../electron/preload.ts";

async function post(url: string, type: string, body: BodyInit) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": type }, body });
  const result: { value?: unknown; error?: string } = await response.json().catch(() => ({}));
  if (!response.ok || result.error) throw new Error(result.error ?? `Smrt's server couldn't be reached (${response.status}).`);
  return result.value;
}

/** Calls the handler of the same name in electron/webServer.ts. */
const call = (name: string, args: unknown[]) => post(`api/${name}`, "application/json", JSON.stringify(args));

const fileBase = new URL("files/", location.href).href;

const base: Pick<SmrtApi, "platform" | "fileBase" | "on" | "importDroppedPDF"> & { readPDF(pdf: string): Promise<Uint8Array> } = {
  // Nothing on the web draws a Mac window's title bar.
  platform: "linux",
  fileBase,
  // JSON can't carry a PDF's bytes, so these two go around `call`.
  async readPDF(pdf) {
    const response = await fetch(`${fileBase}library/${pdf.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`);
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
