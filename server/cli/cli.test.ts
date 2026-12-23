import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { before, type TestContext } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { buildServer } from "../../scripts/build.ts";

const cli = path.resolve(import.meta.dirname, "../../build/cli.cjs");
const lock = path.resolve(import.meta.dirname, "lock.ts");

before(buildServer);

async function setup(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smrt-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const biology = path.join(dir, "Library", "Biology");
  fs.mkdirSync(biology, { recursive: true });
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= 32; page++) doc.addPage([400, 300]).drawText(`Cells, part ${page}.`, { x: 40, y: 250, size: 14, font });
  fs.writeFileSync(path.join(biology, "Cells.pdf"), await doc.save());

  async function smrt(args: string[], stdin = "", env: Record<string, string> = {}) {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], {
      env: { ...process.env, SMRT_AUTHOR: "", ...env, SMRT_USER_DATA: dir },
    });
    let [out, err] = ["", ""];
    child.stdout.setEncoding("utf8").on("data", (data) => (out += data));
    child.stderr.setEncoding("utf8").on("data", (data) => (err += data));
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
    const [code] = await once(child, "close");
    return { code, out, err };
  }
  async function ok(args: string[], stdin?: string, env?: Record<string, string>) {
    const { code, out, err } = await smrt(args, stdin, env);
    assert.deepEqual([code, err], [0, ""], args.join(" "));
    return out;
  }
  async function fails(expected: RegExp, args: string[], stdin?: string) {
    const { code, out, err } = await smrt(args, stdin);
    assert.deepEqual([code, out], [1, ""], args.join(" "));
    assert.match(err, expected);
  }
  return { dir, ok, fails, file: (name: string) => path.join(biology, name) };
}

test("the overview, each command's help and the guide are printed", async (t) => {
  const { ok, fails } = await setup(t);
  const overview = await ok([]);
  assert.equal(await ok(["help"]), overview);
  const names = [...overview.matchAll(/^ {2}([a-z-]+) {2,}/gm)].map((match) => match[1]);
  assert.equal(names.length, 17);
  for (const name of names.slice(0, -2)) {
    assert.match(await ok(["help", name]), new RegExp(`^Usage: smrt ${name}`));
    assert.equal(await ok([name, "--help"]), await ok(["help", name]));
  }
  assert.match(await ok(["guide"]), /^# Writing HTML pages/);
  await fails(/no command “toString”/, ["toString"]);
});

test("files are written, read, edited and searched", async (t) => {
  const { ok, fails, file } = await setup(t);
  await ok(["write", "Biology/Summary.md", "-m", "Summarise"], "# Cells\n\nDraft.\n");
  await fails(/--overwrite/, ["write", "Biology/Summary.md", "-m", "Again"], "x");
  await ok(["edit", "Biology/Summary.md", "--old", "Draft.", "--new", "Final.", "-m", "Edit"]);
  await ok(["edit", "Biology/Summary.md", "-m", "Edit"], '[{"old": "Final.", "new": "Done."}, {"old": "", "new": "More."}]');
  await ok(["write", "Biology/Summary.md", "--append", "-m", "Add"], "Last.\n");
  assert.equal(await ok(["read", "Biology/Summary.md"]), "# Cells\n\nDone.\nMore.\nLast.\n");
  assert.match(await ok(["search", "last", "--no-pdfs"]), /^Biology\/Summary\.md: /);
  assert.match(await ok(["list"]), /Biology\/Cells\.pdf/);
  await ok(["write", "Biology/Summary.md", "--overwrite", "-m", "Replace"], "New.\n");
  assert.equal(fs.readFileSync(file("Summary.md"), "utf8"), "New.\n");
});

test("PDFs are read by range, highlighted and given notes", async (t) => {
  const { ok, fails } = await setup(t);
  assert.match(await ok(["read", "Biology/Cells.pdf"]), /pages 1–30 of 32[^]*--pages 31- to read on/);
  assert.match(await ok(["read", "Biology/Cells.pdf", "--pages", "31-"]), /pages 31–32 of 32/);
  assert.match(await ok(["read", "Biology/Cells.pdf", "--pages", "4"]), /pages 4–4 of 32/);
  for (const pages of ["0", "5-3", "x"]) await fails(/--pages takes/, ["read", "Biology/Cells.pdf", "--pages", pages]);
  await ok(["highlight", "Biology/Cells.pdf", "2", "part 2", "--color", "green", "-m", "Highlight"]);
  await ok(["add-note", "Biology/Cells.pdf", "3", "-m", "Note"], "Remember.\n");
  assert.match(await ok(["annotations", "Biology/Cells.pdf"]), /Page 3: Remember\.[^]*Page 2 \(green\): part 2/);
  await fails(/whole number/, ["highlight", "Biology/Cells.pdf", "two", "part 2", "-m", "x"]);
});

test("decks, quizzes and edits are checked", async (t) => {
  const { ok, fails, file } = await setup(t);
  const write = (name: string, ...options: string[]) => ["write", `Biology/${name}`, "-m", "Write", ...options];
  await ok(write("Cells.cards"), '[{"front": "Unit?", "back": "Cell."}]');
  await ok(write("Cells.cards", "--append"), '[{"front": "Energy?", "back": "ATP."}]');
  const read = JSON.parse(await ok(["read", "Biology/Cells.cards"]));
  await ok(write("Cells.cards", "--overwrite"), JSON.stringify(read));
  assert.deepEqual(JSON.parse(fs.readFileSync(file("Cells.cards"), "utf8")), read);
  for (const cards of ["[]", "{}", "null", "[null]", '[{"front": "x"}]', '[{"front": "x", "back": 1}]']) {
    await fails(/JSON list of cards/, write("Bad.cards"), cards);
  }
  await fails(/couldn't be read/, write("Bad.cards"), "[");
  await ok(write("Cells.quiz"), '{"questions": [{"type": "truefalse", "prompt": "Alive?", "answer": true}]}');
  await fails(/isn't valid/, write("Bad.quiz"), '{"questions": [{"type": "truefalse", "prompt": "Alive?"}]}');
  await fails(/only for markdown files and decks/, write("Cells.quiz", "--append"), "{}");
  await ok(write("Notes.md"), "Text.\n");
  await fails(/Edits are a JSON list/, ["edit", "Biology/Notes.md", "-m", "x"], '[{"old_text": "Text.", "new_text": ""}]');
  await fails(/both --old and --new/, ["edit", "Biology/Notes.md", "--old", "Text.", "-m", "x"]);
});

test("empty stdin, missing messages and stray arguments are refused", async (t) => {
  const { ok, fails, file } = await setup(t);
  await ok(["write", "Biology/Notes.md", "-m", "Write"], "Text.\n");
  for (const stdin of ["", "\n"]) await fails(/stdin/, ["write", "Biology/Notes.md", "--overwrite", "-m", "Empty"], stdin);
  await fails(/with -m/, ["write", "Biology/Notes.md", "--overwrite"], "x");
  await fails(/quotes/, ["delete", "Biology/My", "Notes.md", "-m", "x"]);
  await fails(/--force/, ["delete", "Biology/Notes.md", "--force", "-m", "x"]);
  assert.equal(fs.readFileSync(file("Notes.md"), "utf8"), "Text.\n");
});

test("changes are recorded under their author and can be shown and reverted", async (t) => {
  const { ok, fails, file } = await setup(t);
  await ok(["mkdir", "Archive", "-m", "Make an archive"], "", { SMRT_AUTHOR: "Codex" });
  await ok(["move", "Biology", "Archive", "-m", "Archive it", "--author", "Claude <x>\nCode"], "", { SMRT_AUTHOR: "Codex" });
  await ok(["move", "Archive/Biology", "/", "-m", "Move it back"]);
  await ok(["rename", "Biology/Cells.pdf", "Life", "-m", "Rename"]);
  await fails(/can't be deleted/, ["delete", "Biology", "-m", "Delete"]);
  const log = await ok(["log", "--limit", "4"]);
  assert.match(log, /Agent: Rename\n.*Agent: Move it back\n.*Claude x Code: Archive it\n.*Codex: Make an archive\n$/);
  const id = log.slice(0, 7);
  assert.match(await ok(["show", id]), /Biology\/Cells\.pdf → Biology\/Life\.pdf/);
  await ok(["revert", id]);
  assert.ok(fs.existsSync(file("Cells.pdf")));
  await ok(["delete", "Archive", "-m", "Delete"]);
});

test("parallel changes are all kept and recorded one by one", async (t) => {
  const { ok, file } = await setup(t);
  const numbers = Array.from({ length: 24 }, (_, i) => `${i + 1}`);
  await Promise.all(
    numbers.flatMap((n) => [
      ok(["write", "Biology/Log.md", "--append", "-m", `Line ${n}`], `line ${n}\n`),
      ok(["add-note", "Biology/Cells.pdf", "1", "-m", `Note ${n}`], `note ${n}`),
    ]),
  );
  const sorted = (text: string, separator: string) => text.trim().split(separator).map((line) => line.split(" ")[1]).sort((a, b) => +a - +b);
  assert.deepEqual(sorted(fs.readFileSync(file("Log.md"), "utf8"), "\n"), numbers);
  assert.deepEqual(sorted(JSON.parse(fs.readFileSync(file("Cells.notes.json"), "utf8"))["1"], "\n\n"), numbers);
  const log = (await ok(["log", "--limit", "100"])).trim().split("\n");
  assert.equal(log.filter((line) => /Agent: (Line|Note) \d+$/.test(line)).length, 48);
  assert.equal(log.length, 49);
});

test("the lock is waited for, and is free again after a crash", async (t) => {
  const { dir, ok, file } = await setup(t);
  const holder = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { withLock } from ${JSON.stringify(lock)};
       await withLock(${JSON.stringify(path.join(dir, "History.lock"))}, () => { console.log("held"); return new Promise(() => setInterval(() => {}, 1000)); });`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  await once(holder.stdout, "data");
  let done = false;
  const write = ok(["write", "Biology/Waiting.md", "-m", "Wait"], "x").then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(done, false);
  assert.ok(!fs.existsSync(file("Waiting.md")));
  holder.kill("SIGKILL");
  await write;
  assert.ok(fs.existsSync(file("Waiting.md")));
});

test("a reader that stops early causes no error", async (t) => {
  const { dir, file } = await setup(t);
  fs.writeFileSync(file("Long.md"), "A line of text.\n".repeat(200_000));
  const child = spawn(process.execPath, [cli, "read", "Biology/Long.md"], { env: { ...process.env, SMRT_USER_DATA: dir } });
  let err = "";
  child.stderr.on("data", (data) => (err += data));
  await once(child.stdout, "data");
  child.stdout.destroy();
  const [code] = await once(child, "close");
  assert.deepEqual([code, err], [0, ""]);
});
