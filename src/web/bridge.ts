import type { SmrtApi } from "../../electron/preload.ts";

/** Calls the handler of the same name in electron/server.ts, which offers only those the web app needs. */
async function call(name: string, args: unknown[]) {
  const response = await fetch(`api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const result: { value?: unknown; error?: string } = await response.json().catch(() => ({}));
  if (!response.ok || result.error) throw new Error(result.error ?? `Smrt's server couldn't be reached (${response.status}).`);
  return result.value;
}

const base: Pick<SmrtApi, "platform" | "fileBase" | "on"> = {
  // Nothing on the web draws a Mac window's title bar.
  platform: "linux",
  fileBase: new URL("files/", location.href).href,
  // web/Web.tsx follows the server's events itself.
  on: () => {},
};

// `window.smrt` on the web: the same calls as in the app, made over HTTP. Imported before anything that reads it.
// Only the calls the server offers work; the others reject, and the views report it.
window.smrt = new Proxy(base as SmrtApi, {
  get: (target, name: string) => (name in target ? target[name as keyof SmrtApi] : (...args: unknown[]) => call(name, args)),
});
