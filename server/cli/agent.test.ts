import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createAgent } from "./agent.ts";

async function setup(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smrt-agent-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const library = path.join(dir, "Library");
  fs.mkdirSync(path.join(library, "Biology"), { recursive: true });
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of ["Cells are the unit of life.", "Mitochondria make energy."]) {
    doc.addPage([400, 300]).drawText(text, { x: 40, y: 250, size: 14, font });
  }
  fs.writeFileSync(path.join(library, "Biology", "Cells.pdf"), await doc.save());
  const agent = createAgent(library, path.join(dir, "History.git"));
  return { agent, file: (...parts: string[]) => path.join(fs.realpathSync(library), ...parts) };
}

test("PDFs are read page by page", async (t) => {
  const { agent } = await setup(t);
  const text = await agent.readPDF("Biology/Cells.pdf", 2);
  assert.match(text, /pages 2–2 of 2/);
  assert.match(text, /--- Page 2 ---\nMitochondria make energy\./);
  assert.match(await agent.search("mitochondria"), /Biology\/Cells\.pdf, page 2/);
});

test("highlights and notes are added beside the PDF, which stays as it was", async (t) => {
  const { agent, file } = await setup(t);
  const before = fs.readFileSync(file("Biology", "Cells.pdf"));
  await agent.addHighlight("Claude", "Biology/Cells.pdf", 1, "unit of  life", "green", "Highlight the definition");
  await agent.addNote("Claude", "Biology/Cells.pdf", 2, "Powerhouse.", "Note on energy");
  await assert.rejects(agent.addHighlight("Claude", "Biology/Cells.pdf", 1, "not there", "green", "x"), /isn't on page 1/);
  const annotations = await agent.readAnnotations("Biology/Cells.pdf");
  assert.match(annotations, /Page 2: Powerhouse\./);
  assert.match(annotations, /Page 1 \(green\): unit of life/);
  assert.deepEqual(fs.readFileSync(file("Biology", "Cells.pdf")), before);
});

test("markdown is written and edited, and changes need a message", async (t) => {
  const { agent, file } = await setup(t);
  await assert.rejects(agent.writeMarkdown("Claude", "Biology/Summary.md", "# Cells\n", "create", " "), /-m/);
  await agent.writeMarkdown("Claude", "Biology/Summary.md", "# Cells\n\nDraft.\n", "create", "Summarise cells");
  await assert.rejects(agent.writeMarkdown("Claude", "Biology/Summary.md", "x", "create", "Again"), /already exists/);
  await agent.editMarkdown("Claude", "Biology/Summary.md", [{ old: "Draft.", new: "Final." }, { old: "", new: "More." }], "Edit");
  assert.equal(fs.readFileSync(file("Biology", "Summary.md"), "utf8"), "# Cells\n\nFinal.\nMore.");
  await assert.rejects(agent.writeMarkdown("Claude", "Nowhere/Summary.md", "x", "create", "Write"), /doesn't exist/);
  await assert.rejects(agent.writeMarkdown("Claude", "../Outside.md", "x", "create", "Write"), /outside the library/);
  assert.match(await agent.historyLog(), /Claude: Edit\n.*Claude: Summarise cells/);
});

test("decks keep study progress and quizzes are checked", async (t) => {
  const { agent, file } = await setup(t);
  await agent.writeDeck("Claude", "Biology/Cells.cards", [{ front: "Unit of life?", back: "The cell." }], "create", "Cards");
  const deck = JSON.parse(fs.readFileSync(file("Biology", "Cells.cards"), "utf8"));
  deck.cards[0].review = { due: "2030-01-01T00:00:00.000Z", interval: 3, ease: 2.5 };
  fs.writeFileSync(file("Biology", "Cells.cards"), JSON.stringify(deck));
  await agent.writeDeck("Claude", "Biology/Cells.cards", [{ front: "Unit of life?", back: "The cell!" }, { front: "Energy?", back: "ATP." }], "replace", "More cards");
  const replaced = JSON.parse(fs.readFileSync(file("Biology", "Cells.cards"), "utf8"));
  assert.equal(replaced.cards.length, 2);
  assert.deepEqual(replaced.cards[0].review, deck.cards[0].review);
  await agent.writeDeck("Claude", "Biology/Cells.cards", [{ front: "Energy?", back: "ATP." }, { front: "Energy?", back: "ATP!" }], "append", "Again");
  const ids = JSON.parse(fs.readFileSync(file("Biology", "Cells.cards"), "utf8")).cards.map((card: { id: string }) => card.id);
  assert.equal(new Set(ids).size, 4);
  await assert.rejects(agent.writeQuiz("Claude", "Biology/Cells.quiz", { questions: [{ type: "choice", prompt: "?", choices: ["a"], answer: 0 }] }, "Quiz"), /isn't valid/);
  await agent.writeQuiz("Claude", "Biology/Cells.quiz", { questions: [{ type: "truefalse", prompt: "Cells live?", answer: true }] }, "Quiz");
  assert.ok(fs.existsSync(file("Biology", "Cells.quiz")));
});

test("PDFs can be renamed and moved but not deleted, and a move can be reverted", async (t) => {
  const { agent, file } = await setup(t);
  await agent.createFolder("Claude", "Archive", "Make an archive");
  await agent.rename("Claude", "Biology/Cells.pdf", "Cell Biology", "Rename");
  const moved = await agent.move("Claude", "Biology/Cell Biology.pdf", "Archive", "Archive it");
  await assert.rejects(agent.trash("Claude", "Archive/Cell Biology.pdf", "Delete"), /can't be deleted/);
  await assert.rejects(agent.trash("Claude", "Archive", "Delete"), /can't be deleted/);
  await agent.historyRevert("Claude", /as (\w+)\./.exec(moved)![1]);
  assert.ok(fs.existsSync(file("Biology", "Cell Biology.pdf")));
});

test("hidden files are out of reach, and a hidden PDF still keeps its folder from being deleted", async (t) => {
  const { agent, file } = await setup(t);
  await assert.rejects(agent.rename("Claude", "Biology/Cells.pdf", ".Cells", "Hide"), /can't start with/);
  await assert.rejects(agent.createFolder("Claude", "Biology/.Hidden", "Hide"), /can't start with/);
  await assert.rejects(agent.move("Claude", "Biology/Cells.pdf", ".Hidden", "Hide"), /can't start with/);
  await assert.rejects(agent.writeMarkdown("Claude", "Biology/.Notes.md", "x", "create", "Hide"), /can't start with/);
  fs.renameSync(file("Biology", "Cells.pdf"), file("Biology", ".Cells.pdf"));
  await assert.rejects(agent.trash("Claude", "Biology", "Delete"), /can't be deleted/);
  assert.ok(fs.existsSync(file("Biology", ".Cells.pdf")));
});
