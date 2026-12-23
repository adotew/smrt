import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { clearVersions, createTrash, emptyTrash } from "./trash.ts";

const DAY = 24 * 60 * 60 * 1000;

function setup(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "smrt-trash-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const library = path.join(dir, "Library");
  const trashPath = path.join(dir, "Trash");
  fs.mkdirSync(path.join(library, "Math"), { recursive: true });
  const write = (text: string) => {
    const file = path.join(library, "Math", "a.md");
    fs.writeFileSync(file, text);
    return file;
  };
  return { dir, library, trashPath, write, trash: createTrash(library, trashPath) };
}

test("deleted files keep their place in the library, and never replace each other", async (t) => {
  const { library, trashPath, write, trash } = setup(t);
  await trash(write("one"));
  await trash(write("two"));
  assert.deepEqual(fs.readdirSync(path.join(library, "Math")), []);
  const kept = fs.readdirSync(trashPath).map((when) => fs.readFileSync(path.join(trashPath, when, "Math", "a.md"), "utf8"));
  assert.deepEqual(kept.sort(), ["one", "two"]);
});

test("only the library's files can be trashed, and not the library itself", async (t) => {
  const { dir, library, trash } = setup(t);
  const outside = path.join(dir, "outside.md");
  fs.writeFileSync(outside, "");
  await assert.rejects(trash(outside), /outside the library/);
  await assert.rejects(trash(library), /outside the library/);
  assert.ok(fs.existsSync(outside));
});

test("the trash is emptied by age, leaving anything else in it alone", async (t) => {
  const { trashPath, write, trash } = setup(t);
  await trash(write("one"));
  fs.mkdirSync(path.join(trashPath, "Mine"));
  await emptyTrash(trashPath, 30, Date.now() + 29 * DAY);
  assert.equal(fs.readdirSync(trashPath).length, 2);
  await emptyTrash(trashPath, 30, Date.now() + 31 * DAY);
  assert.deepEqual(fs.readdirSync(trashPath), ["Mine"]);
  await emptyTrash(path.join(trashPath, "missing"), 30);
});

test("undo versions are cleared by age", async (t) => {
  const { dir } = setup(t);
  const versions = path.join(dir, "Versions");
  fs.mkdirSync(versions);
  fs.writeFileSync(path.join(versions, "a-1.pdf"), "");
  fs.writeFileSync(path.join(versions, "notes.txt"), "");
  await clearVersions(versions, 7, Date.now() + 6 * DAY);
  assert.equal(fs.readdirSync(versions).length, 2);
  await clearVersions(versions, 7, Date.now() + 8 * DAY);
  assert.deepEqual(fs.readdirSync(versions), ["notes.txt"]);
});
