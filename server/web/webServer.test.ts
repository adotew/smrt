import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { PDFDocument } from "pdf-lib";
import { createWebServer, knownHost } from "./webServer.ts";

const json = { "content-type": "application/json" };

async function setup(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "smrt-web-")));
  const libraryPath = path.join(dir, "Library");
  const webPath = path.join(dir, "dist");
  fs.mkdirSync(webPath);
  fs.writeFileSync(path.join(webPath, "index.html"), "the app");
  fs.writeFileSync(path.join(dir, "secret.txt"), "secret");
  const { server } = createWebServer({
    libraryPath,
    versionsPath: path.join(dir, "Versions"),
    trashPath: path.join(dir, "Trash"),
    backupPath: path.join(dir, "backup"),
    webPath,
    pdfjsPath: path.resolve(import.meta.dirname, "../../node_modules/pdfjs-dist"),
    pageStyle: "",
    visualShell: "",
    monoFont: new Uint8Array(),
    hosts: [],
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}/`;
  async function call(name: string, ...args: unknown[]) {
    const response = await fetch(`${base}api/${name}`, { method: "POST", headers: json, body: JSON.stringify(args) });
    const { value, error } = await response.json();
    if (error) throw new Error(error);
    return value;
  }
  async function upload(folder: string, name: string, body: string | Uint8Array<ArrayBuffer>) {
    const query = new URLSearchParams({ folder, name });
    const response = await fetch(`${base}api/importPDF?${query}`, { method: "POST", headers: { "content-type": "application/pdf" }, body });
    const { value, error } = await response.json();
    if (error) throw new Error(error);
    return value as string;
  }
  const raw = (target: string, headers: http.OutgoingHttpHeaders = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: target, headers }, (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () => resolve({ status: response.statusCode!, body }));
        })
        .on("error", reject);
    });
  return { dir, base, call, upload, raw };
}

async function pdf(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  return new Uint8Array(await doc.save());
}

const urlOf = (base: string, file: string) => `${base}files/library/${file.split("/").filter(Boolean).map(encodeURIComponent).join("/")}`;

test("files can be made, edited, renamed, moved and deleted", async (t) => {
  const { dir, call } = await setup(t);
  const math = await call("createFolder", "Math", null);
  const physics = await call("createFolder", "Physics", null);
  const note = await call("createMarkdown", math, "Übung 1");
  await call("saveMarkdown", note, "# Hi");
  const moved = await call("move", await call("renameFile", note, "Übung 2"), physics);
  assert.equal(await call("readMarkdown", moved), "# Hi");
  await call("trashFile", moved);
  await assert.rejects(call("readMarkdown", moved));
  const [when] = fs.readdirSync(path.join(dir, "Trash"));
  assert.equal(fs.readFileSync(path.join(dir, "Trash", when, "Physics", "Übung 2.md"), "utf8"), "# Hi");
});

test("a PDF can be uploaded, read, edited and restored", async (t) => {
  const { base, call, upload } = await setup(t);
  const folder = await call("createFolder", "Math", null);
  const bytes = await pdf(2);
  const file = await upload(folder, "Paper – 1.pdf", bytes);
  const pages = async () => {
    const response = await fetch(urlOf(base, file));
    assert.equal(response.headers.get("content-type"), "application/pdf");
    return (await PDFDocument.load(await response.arrayBuffer())).getPageCount();
  };
  assert.equal(await pages(), 2);
  await call("saveNotes", file, { 2: "second" });
  const versions = await call("editPage", file, { action: "insertBlank", page: 1 });
  assert.equal(await pages(), 3);
  assert.deepEqual(await call("readNotes", file), { 3: "second" });
  await call("restoreVersion", file, versions.before);
  assert.equal(await pages(), 2);
  await assert.rejects(upload(folder, "Paper – 1.pdf", bytes), /already in this folder/);
});

test("page edits from two devices at once all land", async (t) => {
  const { base, call, upload } = await setup(t);
  const file = await upload(await call("createFolder", "Math", null), "Paper.pdf", await pdf(1));
  await Promise.all(Array.from({ length: 5 }, () => call("editPage", file, { action: "duplicate", page: 1 })));
  const doc = await PDFDocument.load(await (await fetch(urlOf(base, file))).arrayBuffer());
  assert.equal(doc.getPageCount(), 6);
});

test("uploads must be PDFs inside the library", async (t) => {
  const { dir, call, upload } = await setup(t);
  const folder = await call("createFolder", "Math", null);
  await assert.rejects(upload(folder, "fake.pdf", "not a pdf"), /could not be opened/);
  await assert.rejects(upload(folder, "../escape.pdf", await pdf(1)), /name can't be used/);
  await assert.rejects(upload(dir, "Paper.pdf", await pdf(1)), /outside the library/);
  assert.deepEqual(fs.readdirSync(folder), []);
});

test("unchanged files aren't sent again", async (t) => {
  const { base, call, upload } = await setup(t);
  const file = await upload(await call("createFolder", "Math", null), "Paper.pdf", await pdf(1));
  const etag = (await fetch(urlOf(base, file))).headers.get("etag")!;
  assert.equal((await fetch(urlOf(base, file), { headers: { "if-none-match": etag } })).status, 304);
  await call("editPage", file, { action: "duplicate", page: 1 });
  assert.equal((await fetch(urlOf(base, file), { headers: { "if-none-match": etag } })).status, 200);
});

test("the app's files are compressed for browsers that accept it", async (t) => {
  const { dir, base, call } = await setup(t);
  const script = "console.log('Smrt');\n".repeat(200);
  fs.mkdirSync(path.join(dir, "dist", "assets"));
  fs.writeFileSync(path.join(dir, "dist", "assets", "app.js"), script);
  fs.writeFileSync(path.join(dir, "dist", "assets", "image.png"), script);
  const get = (target: string, encoding: string) => fetch(`${base}${target}`, { headers: { "accept-encoding": encoding } });
  for (const [encoding, expected] of [
    ["gzip, deflate, br", "gzip"],
    ["gzip;q=0.5", "gzip"],
    ["gzip, deflate, br", "gzip"],
    ["identity", null],
    ["br, gzip;q=0", null],
  ] as const) {
    const response = await get("assets/app.js", encoding);
    assert.equal(response.headers.get("content-encoding"), expected, encoding);
    assert.equal(response.headers.get("vary"), "accept-encoding");
    assert.equal(response.headers.get("content-type"), "text/javascript");
    assert.match(response.headers.get("cache-control")!, /immutable/);
    assert.equal(await response.text(), script);
  }
  assert.equal((await get("assets/image.png", "gzip")).headers.get("content-encoding"), null);
  assert.equal((await get("", "gzip")).headers.get("content-encoding"), null);
  const note = await call("createMarkdown", await call("createFolder", "Math", null), "Note");
  assert.equal((await get(urlOf("", note), "gzip")).headers.get("content-encoding"), null);
  assert.equal((await get("assets/later.js", "gzip")).status, 404);
  fs.writeFileSync(path.join(dir, "dist", "assets", "later.js"), script);
  assert.equal(await (await get("assets/later.js", "gzip")).text(), script);
});

test("nothing outside the library and the app is served", async (t) => {
  const { dir, raw } = await setup(t);
  assert.deepEqual(await raw("/"), { status: 200, body: "the app" });
  const secret = path.join(dir, "secret.txt");
  for (const target of [
    "/../secret.txt",
    "/%2e%2e%2fsecret.txt",
    "/assets/..%2f..%2fsecret.txt",
    `/files/library${secret}`,
    `/files/library${dir}/Library/..%2fsecret.txt`,
    "/node_modules/pdfjs-dist/package.json",
    "/node_modules/pdfjs-dist/cmaps/..%2fpackage.json",
  ]) {
    assert.equal((await raw(target)).status, 404, target);
  }
  assert.equal((await raw("/node_modules/pdfjs-dist/standard_fonts/FoxitFixed.pfb")).status, 200);
});

test("other websites can't reach the library", async (t) => {
  const { base, raw } = await setup(t);
  assert.equal((await raw("/", { host: "evil.example" })).status, 421);
  const list = (headers: Record<string, string>) => fetch(`${base}api/listLibrary`, { method: "POST", headers, body: "[]" });
  assert.equal((await list(json)).status, 200);
  assert.equal((await list({ ...json, "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await list({ "content-type": "text/plain" })).status, 415);
  assert.equal((await fetch(`${base}api/listLibrary`)).status, 403);
  for (const name of ["inLibrary", "constructor", "readPDF"]) {
    assert.equal((await fetch(`${base}api/${name}`, { method: "POST", headers: json, body: "[]" })).status, 404, name);
  }
});

test("sandboxed pages can load the app's font, but not read the library", async (t) => {
  const { base, call } = await setup(t);
  const note = await call("createMarkdown", await call("createFolder", "Math", null), "Note");
  const allowed = async (url: string) => {
    const response = await fetch(url, { headers: { origin: "null" } });
    assert.equal(response.status, 200, url);
    return response.headers.get("access-control-allow-origin");
  };
  assert.equal(await allowed(`${base}files/app/jetbrains-mono.ttf`), "*");
  assert.equal(await allowed(urlOf(base, note)), null);
});

test("hosts are localhost, addresses, Tailscale's names and those listed", () => {
  for (const host of ["localhost:4310", "127.0.0.1:4310", "[::1]:4310", "192.168.1.5:5174", "home.tail1234.ts.net:8444", "Box.local"]) {
    assert.ok(knownHost(host, ["box.local"]), host);
  }
  for (const host of [undefined, "", "evil.example", "ts.net.evil.example", "evilts.net", "localhost.evil.example", "127.0.0.1.evil.example"]) {
    assert.ok(!knownHost(host, ["box.local"]), String(host));
  }
});

test("backups are reported overdue after two nights without one", async (t) => {
  const { dir, call } = await setup(t);
  assert.equal(await call("readBackup"), null);
  const backup = path.join(dir, "backup");
  fs.mkdirSync(backup);
  fs.writeFileSync(path.join(backup, "env"), "");
  assert.deepEqual(await call("readBackup"), { last: null, overdue: true });
  const worked = async (hoursAgo: number) => {
    const last = new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString().replace(/\.\d+Z/, "Z");
    fs.writeFileSync(path.join(backup, "last-success"), `${last}\n`);
    return call("readBackup");
  };
  assert.equal((await worked(26)).overdue, false);
  assert.equal((await worked(51)).overdue, true);
});
