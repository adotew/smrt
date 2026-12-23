import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createHistory, tracked } from "./history.ts";

function setup(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smrt-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const library = path.join(dir, "Library");
  fs.mkdirSync(path.join(library, "Biology"), { recursive: true });
  fs.writeFileSync(path.join(library, "Biology", "Cells.pdf"), "%PDF-1.4 cells");
  fs.writeFileSync(path.join(library, "Biology", "Cells.notes.json"), '{"1":"Mitochondria"}');
  fs.writeFileSync(path.join(library, "Biology", "Cells.position.json"), '{"page":3}');
  fs.writeFileSync(path.join(library, "Biology", "Summary.md"), "# Cells\n");
  const history = createHistory(library, path.join(dir, "History.git"));
  const file = (...parts: string[]) => path.join(fs.realpathSync(library), ...parts);
  return { history, file };
}

test("only text files and the manifest are tracked", () => {
  assert.ok(tracked("Biology/Summary.md"));
  assert.ok(tracked("Biology/Cells.notes.json"));
  assert.ok(tracked(".manifest"));
  assert.ok(!tracked("Biology/Cells.pdf"));
  assert.ok(!tracked("Biology/Cells.position.json"));
  assert.ok(!tracked("Biology/.DS_Store"));
  assert.ok(!tracked("Biology/Summary.md.1234.tmp"));
});

test("changes are recorded with the person's edits committed first", async (t) => {
  const { history, file } = setup(t);
  await history.snapshot();
  fs.writeFileSync(file("Biology", "Summary.md"), "# Cells\n\nEdited by hand.\n");
  const { result, commit } = await history.record("Add a glossary", "Claude", () => {
    fs.writeFileSync(file("Biology", "Glossary.md"), "Cell: the unit of life.\n");
    return 42;
  });
  assert.equal(result, 42);
  assert.ok(commit);
  const log = await history.log();
  assert.deepEqual(log.map((e) => [e.message, e.author]), [
    ["Add a glossary", "Claude"],
    ["Edits in Smrt", "Smrt"],
    ["Edits in Smrt", "Smrt"],
  ]);
  const { files } = await history.show(log[0].oid);
  assert.deepEqual(files, [{ path: "Biology/Glossary.md", status: "added", after: "Cell: the unit of life.\n" }]);
});

test("a change that alters nothing makes no commit", async (t) => {
  const { history } = setup(t);
  await history.snapshot();
  const { commit } = await history.record("Nothing", "Claude", () => {});
  assert.equal(commit, null);
  assert.equal((await history.log()).length, 1);
});

test("reverting undoes text edits, new files and new folders", async (t) => {
  const { history, file } = setup(t);
  await history.snapshot();
  const { commit } = await history.record("Rewrite the summary", "Claude", () => {
    fs.writeFileSync(file("Biology", "Summary.md"), "Replaced.\n");
    fs.mkdirSync(file("Biology", "Extra"));
    fs.writeFileSync(file("Biology", "Extra", "New.md"), "New.\n");
    fs.mkdirSync(file("Empty"));
  });
  const { skipped } = await history.revert(commit!.slice(0, 7), "Claude");
  assert.deepEqual(skipped, []);
  assert.equal(fs.readFileSync(file("Biology", "Summary.md"), "utf8"), "# Cells\n");
  assert.ok(!fs.existsSync(file("Biology", "Extra")));
  assert.ok(!fs.existsSync(file("Empty")));
  assert.equal((await history.log())[0].message, "Revert “Rewrite the summary”");
});

test("reverting moves a renamed PDF back with its sidecars", async (t) => {
  const { history, file } = setup(t);
  await history.snapshot();
  const { commit } = await history.record("File under Cells", "Claude", () => {
    fs.mkdirSync(file("Cells"));
    for (const name of ["Cells.pdf", "Cells.notes.json", "Cells.position.json"]) {
      fs.renameSync(file("Biology", name), file("Cells", name.replace("Cells", "Intro")));
    }
  });
  const changes = await history.show(commit!);
  assert.deepEqual(changes.pdfs, [{ from: "Biology/Cells.pdf", to: "Cells/Intro.pdf" }]);
  await history.revert(commit!, "Claude");
  assert.equal(fs.readFileSync(file("Biology", "Cells.pdf"), "utf8"), "%PDF-1.4 cells");
  assert.equal(fs.readFileSync(file("Biology", "Cells.notes.json"), "utf8"), '{"1":"Mitochondria"}');
  assert.equal(fs.readFileSync(file("Biology", "Cells.position.json"), "utf8"), '{"page":3}');
  assert.ok(!fs.existsSync(file("Cells")));
});

test("reverting refuses when a file has changed since", async (t) => {
  const { history, file } = setup(t);
  await history.snapshot();
  const { commit } = await history.record("Rewrite the summary", "Claude", () => {
    fs.writeFileSync(file("Biology", "Summary.md"), "Replaced.\n");
  });
  fs.writeFileSync(file("Biology", "Summary.md"), "Edited again by hand.\n");
  await assert.rejects(history.revert(commit!, "Claude"), /Biology\/Summary\.md/);
  assert.equal(fs.readFileSync(file("Biology", "Summary.md"), "utf8"), "Edited again by hand.\n");
});

test("the first entry can't be reverted and unknown ones are reported", async (t) => {
  const { history } = setup(t);
  const first = await history.snapshot();
  await assert.rejects(history.revert(first!, "Claude"), /can't be undone/);
  await assert.rejects(history.revert("abcdef0", "Claude"), /no change/);
});

test("PDFs are hashed again only when they change, even by another process", async (t) => {
  const { history, file } = setup(t);
  const manifest = () => fs.readFileSync(file(".manifest"), "utf8");
  const hashes = path.join(path.dirname(file()), "History.git", "pdf-hashes.json");
  await history.snapshot();
  const original = manifest();
  const known = JSON.parse(fs.readFileSync(hashes, "utf8"));
  known["Biology/Cells.pdf"].hash = "abc123";
  fs.writeFileSync(hashes, JSON.stringify(known));
  await history.snapshot();
  assert.match(manifest(), /^pdf abc123 Biology\/Cells\.pdf$/m);
  fs.writeFileSync(hashes, "{");
  await history.snapshot();
  assert.equal(manifest(), original);
  fs.writeFileSync(file("Biology", "Cells.pdf"), "%PDF-1.4 other cells");
  await history.snapshot();
  assert.notEqual(manifest(), original);
});
