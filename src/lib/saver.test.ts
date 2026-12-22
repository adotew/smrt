import assert from "node:assert/strict";
import test from "node:test";
import { revisionOf } from "../../electron/revision.ts";
import { createSaver, hasUnsaved, Unreachable, type SaverOptions } from "./saver.ts";

/** A file on a server that can go offline, lose its answers or refuse, and an editor showing it. */
function setup(options: Partial<SaverOptions<string>> = {}) {
  const file = { disk: "one", online: true, losesAnswer: false, refuses: false, writes: [] as string[] };
  const editor = { text: "one", errors: [] as unknown[], asked: 0 };
  const saver = createSaver<string>({
    name: "Note",
    current: () => editor.text,
    async write(value, base) {
      await Promise.resolve();
      if (!file.online) throw new Unreachable("offline");
      if (file.refuses) throw new Error("gone");
      const onDisk = revisionOf(file.disk);
      if (base != null && onDisk !== base && onDisk !== revisionOf(value)) return "conflict";
      file.disk = value;
      file.writes.push(value);
      if (file.losesAnswer) {
        file.losesAnswer = false;
        throw new Unreachable("no answer");
      }
      return "saved";
    },
    read: async () => file.disk,
    show: (theirs) => (editor.text = theirs),
    onerror: (error) => editor.errors.push(error),
    delays: [5],
    ask: async () => {
      editor.asked++;
      return "mine";
    },
    ...options,
  });
  saver.loaded("one");
  const type = (text: string, delay = 0) => {
    editor.text = text;
    saver.save(delay);
  };
  return { file, editor, saver, type };
}

test("typing is saved once it pauses, and flushing saves it at once", async () => {
  const { file, saver, type } = setup();
  type("two", 10_000);
  type("three", 10_000);
  assert.ok(hasUnsaved());
  await saver.flush();
  assert.deepEqual(file.writes, ["three"]);
  assert.ok(!hasUnsaved());
});

test("saves wait for each other, skipping to the latest", async () => {
  const { file, saver, type } = setup();
  type("two");
  type("three");
  type("four");
  await saver.flush();
  assert.deepEqual(file.writes, ["two", "four"]);
});

test("a save that can't reach the server is tried until it does", async () => {
  const { file, editor, saver, type } = setup();
  file.online = false;
  type("two");
  await assert.rejects(saver.flush(), Unreachable);
  type("three");
  assert.ok(hasUnsaved());
  file.online = true;
  await saver.idle();
  assert.equal(file.disk, "three");
  assert.deepEqual(editor.errors, []);
  assert.equal(editor.asked, 0);
});

test("an answer that got lost isn't mistaken for someone else's change", async () => {
  const { file, editor, saver, type } = setup();
  file.losesAnswer = true;
  type("two");
  type("three");
  await saver.idle();
  assert.equal(file.disk, "three");
  assert.equal(editor.asked, 0);
});

test("a change made elsewhere is asked about, and keeping this version replaces it", async () => {
  const { file, editor, saver, type } = setup();
  file.disk = "theirs";
  type("mine");
  await saver.flush();
  assert.equal(editor.asked, 1);
  assert.equal(file.disk, "mine");
});

test("using the other version shows it and saves nothing", async () => {
  const { file, editor, saver, type } = setup({ ask: async () => "theirs" });
  file.disk = "theirs";
  type("mine");
  await saver.flush();
  assert.equal(editor.text, "theirs");
  assert.deepEqual(file.writes, []);
  type("theirs, edited");
  await saver.flush();
  assert.equal(file.disk, "theirs, edited");
});

test("a refused save is reported and counts as unsaved until one works or the editor closes", async () => {
  const { file, editor, saver, type } = setup();
  file.refuses = true;
  type("two");
  await saver.flush();
  assert.equal(editor.errors.length, 1);
  assert.ok(hasUnsaved());
  file.refuses = false;
  type("three");
  await saver.flush();
  assert.ok(!hasUnsaved());
  file.refuses = true;
  type("four");
  saver.close();
  await saver.idle();
  assert.equal(editor.errors.length, 2);
  assert.ok(!hasUnsaved());
});

test("edits made just before closing are still saved, even offline at first", async () => {
  const { file, saver, type } = setup();
  file.online = false;
  type("two", 10_000);
  saver.close();
  file.online = true;
  await saver.idle();
  assert.equal(file.disk, "two");
});
