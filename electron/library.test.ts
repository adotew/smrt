import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { createLibrary, withPageStyle } from "./library.ts";
import type { Annotations } from "./library.ts";
import { annotationsRevision, notesRevision, revisionOf } from "./revision.ts";

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smrt-"));
  const trashed: string[] = [];
  const library = createLibrary(path.join(dir, "library"), {
    trash: async (file) => trashed.push(file),
    versionsPath: path.join(dir, "versions"),
  });
  const source = path.join(dir, "Paper.pdf");
  fs.writeFileSync(source, "%PDF-1.4\n%%EOF\n");
  return { dir, library, source, trashed };
}

test("folders persist and names are validated", () => {
  const { library } = setup();
  library.createFolder("  Math ");
  assert.deepEqual(library.listLibrary().map((f) => f.name), ["Math"]);
  assert.throws(() => library.createFolder("Math"), /already exists/);
  for (const name of ["", "..", "a/b", "a:b", "a\\b", "a?b", "a|b"]) {
    assert.throws(() => library.createFolder(name), /without any of these characters/);
  }
});

test("folders can be renamed and trashed", async () => {
  const { dir, library, source, trashed } = setup();
  const pdf = library.importPDF(source, library.createFolder("Math"));
  library.createFolder("Physics");
  const renamed = library.renameFolder(path.dirname(pdf), " Maths ");
  assert.ok(fs.existsSync(path.join(renamed, "Paper.pdf")));
  assert.equal(library.renameFolder(renamed, "maths"), path.join(path.dirname(renamed), "maths"));
  assert.throws(() => library.renameFolder(path.join(path.dirname(renamed), "maths"), "Physics"), /already exists/);
  assert.throws(() => library.renameFolder(path.join(path.dirname(renamed), "maths"), "a/b"), /without any/);
  assert.throws(() => library.renameFolder(path.join(path.dirname(renamed), "maths", "Paper.pdf"), "x"), /isn't a library folder/);
  await assert.rejects(library.trashFolder(dir), /outside the library/);
  await library.trashFolder(path.join(path.dirname(renamed), "Physics"));
  assert.deepEqual(trashed.map((f) => path.basename(f)), ["Physics"]);
});

test("importing refuses invalid PDFs and duplicates", () => {
  const { dir, library, source } = setup();
  const folder = library.createFolder("Math");
  const imported = library.importPDF(source, folder);
  assert.equal(fs.readFileSync(imported, "utf8"), fs.readFileSync(source, "utf8"));
  assert.throws(() => library.importPDF(source, folder), /already in this folder/);
  const fake = path.join(dir, "fake.pdf");
  fs.writeFileSync(fake, "not a pdf");
  assert.throws(() => library.importPDF(fake, folder), /could not be opened/);
  assert.throws(() => library.importPDF(source, dir), /outside the library/);
});

test("renaming and trashing keep notes with their PDF", async () => {
  const { library, source, trashed } = setup();
  const folder = library.createFolder("Math");
  const pdf = library.importPDF(source, folder);
  library.saveNotes(pdf, { 1: "first", 2: "" });
  const renamed = library.renameFile(pdf, "Lecture 1.pdf");
  assert.equal(path.basename(renamed), "Lecture 1.pdf");
  assert.deepEqual(library.readNotes(renamed), { 1: "first" });
  assert.equal(library.renameFile(renamed, "lecture 1"), path.join(folder, "lecture 1.pdf"));

  library.importPDF(source, folder);
  assert.throws(() => library.renameFile(path.join(folder, "Paper.pdf"), "lecture 1"), /already exists/);

  await library.trashFile(path.join(folder, "lecture 1.pdf"));
  assert.deepEqual(trashed.map((f) => path.basename(f)), ["lecture 1.pdf", "lecture 1.notes.json"]);
});

test("empty notes remove the file and reading positions round-trip", async () => {
  const { library, source } = setup();
  const pdf = library.importPDF(source, library.createFolder("Math"));
  library.saveNotes(pdf, { 1: "x" });
  library.saveNotes(pdf, { 1: "" });
  assert.equal(fs.existsSync(pdf.replace(/\.pdf$/, ".notes.json")), false);
  assert.equal(await library.readPosition(pdf), null);
  await library.savePosition(pdf, { page: 3, scale: 1.5 });
  assert.deepEqual(await library.readPosition(pdf), { page: 3, scale: 1.5 });
});

test("annotations round-trip, follow renames and vanish when empty", () => {
  const { library, source } = setup();
  const pdf = library.importPDF(source, library.createFolder("Math"));
  assert.deepEqual(library.readAnnotations(pdf), { highlights: [], pageNotes: [] });
  const annotations: Annotations = {
    highlights: [{ id: "a", page: 1, color: "yellow", rects: [[0.1, 0.2, 0.3, 0.02]] }],
    pageNotes: [{ id: "b", page: 1, x: 0.5, y: 0.5, text: "hi" }],
  };
  library.saveAnnotations(pdf, annotations);
  const renamed = library.renameFile(pdf, "Lecture");
  assert.deepEqual(library.readAnnotations(renamed), annotations);
  assert.throws(() => library.saveAnnotations(renamed, {} as never), /list of highlights/);
  library.saveAnnotations(renamed, { highlights: [], pageNotes: [] });
  assert.equal(fs.existsSync(renamed.replace(/\.pdf$/, ".annotations.json")), false);
});

test("PDF calls refuse other files instead of overwriting them", async () => {
  const { library } = setup();
  const md = library.createMarkdown(library.createFolder("Math"), "Essay");
  await library.saveMarkdown(md, "# Essay\n");
  assert.throws(() => library.saveNotes(md, {}), /isn't a PDF/);
  assert.throws(() => library.saveNotes(md, { 1: "x" }), /isn't a PDF/);
  assert.throws(() => library.saveAnnotations(md, { highlights: [] }), /isn't a PDF/);
  await assert.rejects(library.savePosition(md, { page: 0 }), /isn't a PDF/);
  await assert.rejects(library.editPage(md, { action: "delete", page: 1 }), /isn't a PDF/);
  assert.equal(fs.readFileSync(md, "utf8"), "# Essay\n");
});

test("saves refuse files that have gone instead of bringing them back", async () => {
  const { library, source } = setup();
  const folder = library.createFolder("Math");
  const md = library.createMarkdown(folder, "Essay");
  const deck = library.createDeck(folder, "Terms");
  const pdf = library.importPDF(source, folder);
  fs.rmSync(md);
  fs.rmSync(deck);
  library.renameFile(pdf, "Lecture");
  await assert.rejects(library.saveMarkdown(md, "x"), /moved or deleted/);
  await assert.rejects(library.saveDeck(deck, { cards: [] }), /moved or deleted/);
  assert.throws(() => library.saveNotes(pdf, { 1: "x" }), /moved or deleted/);
  assert.throws(() => library.saveAnnotations(pdf, { highlights: [] }), /moved or deleted/);
  await assert.rejects(library.savePosition(pdf, { page: 1 }), /moved or deleted/);
  assert.deepEqual(fs.readdirSync(folder), ["Lecture.pdf"]);
});

test("positions use a sidecar that follows the PDF", async () => {
  const { library, source, trashed } = setup();
  const pdf = library.importPDF(source, library.createFolder("Math"));
  assert.equal(await library.readPosition(pdf), null);
  await library.savePosition(pdf, { page: 2 });
  assert.ok(fs.existsSync(pdf.replace(/\.pdf$/, ".position.json")));
  assert.deepEqual(library.listLibrary()[0].pdfs.map((p) => p.name), ["Paper.pdf"]);

  const renamed = library.renameFile(pdf, "Lecture");
  assert.deepEqual(await library.readPosition(renamed), { page: 2 });
  await library.trashFile(renamed);
  assert.deepEqual(trashed.map((f) => path.basename(f)), ["Lecture.pdf", "Lecture.position.json"]);
});

test("page edits keep sidecars on their pages and trash the original", async () => {
  const { dir, library, trashed } = setup();
  const doc = await PDFDocument.create();
  for (const width of [100, 200, 300]) doc.addPage([width, 400]);
  const source = path.join(dir, "Three.pdf");
  fs.writeFileSync(source, await doc.save());
  const pdf = library.importPDF(source, library.createFolder("Math"));
  const pages = async () =>
    (await PDFDocument.load(fs.readFileSync(pdf))).getPages().map((p) => [p.getWidth(), p.getRotation().angle]);

  library.saveNotes(pdf, { 1: "one", 2: "two", 3: "three" });
  library.saveAnnotations(pdf, {
    highlights: [{ id: "h", page: 2, color: "yellow", rects: [[0.1, 0.2, 0.3, 0.05]] }],
    pageNotes: [{ id: "n", page: 3, x: 0.25, y: 0.5, text: "hi" }],
    pageImages: [{ id: "i", page: 3, x: 0.25, y: 0.5, w: 40, h: 20, src: "data:image/png;base64," }],
  });
  await library.savePosition(pdf, { page: 2, scale: 1.5 });

  await library.editPage(pdf, { action: "duplicate", page: 1 });
  assert.deepEqual(await pages(), [[100, 0], [100, 0], [200, 0], [300, 0]]);
  assert.deepEqual(library.readNotes(pdf), { 1: "one", 3: "two", 4: "three" });
  assert.equal(library.readAnnotations(pdf).highlights[0].page, 3);
  assert.deepEqual(await library.readPosition(pdf), { page: 3, scale: 1.5 });

  await library.editPage(pdf, { action: "insertBlank", page: 4 });
  assert.deepEqual(await pages(), [[100, 0], [100, 0], [200, 0], [300, 0], [300, 0]]);

  await library.editPage(pdf, { action: "rotate", page: 3, rotate: 90 });
  assert.deepEqual((await pages())[2], [200, 90]);
  assert.deepEqual(library.readAnnotations(pdf).highlights[0].rects, [[0.75, 0.1, 0.05, 0.3]]);
  await library.editPage(pdf, { action: "rotate", page: 4, rotate: -90 });
  assert.deepEqual((await pages())[3], [300, 270]);
  assert.deepEqual(library.readAnnotations(pdf).pageNotes?.[0], { id: "n", page: 4, x: 0.5, y: 0.75, text: "hi" });
  assert.deepEqual(library.readAnnotations(pdf).pageImages?.[0], {
    id: "i",
    page: 4,
    x: 0.5,
    y: 0.75,
    w: 40,
    h: 20,
    src: "data:image/png;base64,",
  });

  await library.editPage(pdf, { action: "delete", page: 3 });
  assert.deepEqual(await pages(), [[100, 0], [100, 0], [300, 270], [300, 0]]);
  assert.deepEqual(library.readNotes(pdf), { 1: "one", 3: "three" });
  assert.deepEqual(library.readAnnotations(pdf).highlights, []);
  assert.deepEqual(await library.readPosition(pdf), { page: 2, scale: 1.5 });

  assert.equal(trashed.length, 5);
  assert.ok(trashed.every((file) => file === pdf));
  assert.equal(fs.existsSync(pdf + ".tmp"), false);
  await assert.rejects(library.editPage(pdf, { action: "delete", page: 9 }), /doesn't exist/);
  await assert.rejects(library.editPage(pdf, { action: "rotate", page: 1, rotate: 45 } as never), /Unknown page edit/);
});

test("the last page can't be deleted", async () => {
  const { dir, library } = setup();
  const doc = await PDFDocument.create();
  doc.addPage();
  const source = path.join(dir, "One.pdf");
  fs.writeFileSync(source, await doc.save());
  const pdf = library.importPDF(source, library.createFolder("Math"));
  await assert.rejects(library.editPage(pdf, { action: "delete", page: 1 }), /at least one page/);
});

test("page edits keep versions that can be restored", async () => {
  const { dir, library } = setup();
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  const source = path.join(dir, "Two.pdf");
  fs.writeFileSync(source, await doc.save());
  const pdf = library.importPDF(source, library.createFolder("Math"));
  const count = async () => (await PDFDocument.load(fs.readFileSync(pdf))).getPageCount();

  const { before, after } = await library.editPage(pdf, { action: "delete", page: 1 });
  assert.equal(await count(), 1);
  await library.restoreVersion(pdf, before);
  assert.equal(await count(), 2);
  await library.restoreVersion(pdf, after);
  assert.equal(await count(), 1);
  for (const id of ["../Two.pdf", "a/b.pdf", "x.json", undefined]) {
    await assert.rejects(library.restoreVersion(pdf, id as string), /doesn't exist/);
  }
});

test("smrt-file URLs resolve only to files in the library", () => {
  const { library } = setup();
  const folder = library.createFolder("Web");
  const page = path.join(folder, "Page Ünï.html");
  fs.writeFileSync(page, "<p>hi</p>");
  const url = (file: string) => `smrt-file://library/${file.split(/[\\/]/).filter(Boolean).map(encodeURIComponent).join("/")}`;
  assert.equal(library.urlFile(url(page)), page);
  assert.deepEqual(library.listLibrary()[0].html.map((f) => f.name), ["Page Ünï.html"]);
  assert.throws(() => library.urlFile(url(path.join(folder, "../../outside.html"))), /outside the library/);
  assert.throws(() => library.urlFile(`${url(folder)}/..%2F..%2F..%2Foutside.html`), /outside the library/);
  assert.throws(() => library.urlFile("smrt-file://library/etc/passwd"), /outside the library/);
});

test("HTML pages get the app's stylesheet first in their head", () => {
  const link = '<link rel="stylesheet" href="smrt-file://app/page.css">';
  assert.equal(withPageStyle('<!doctype html><html><head lang="en"><style>p{}</style>'), `<!doctype html><html><head lang="en">${link}<style>p{}</style>`);
  assert.equal(withPageStyle("<!DOCTYPE html>\n<header>Hi</header>"), `<!DOCTYPE html>${link}\n<header>Hi</header>`);
  assert.equal(withPageStyle("<p>Bare</p>"), `${link}<p>Bare</p>`);
});

test("markdown files are created, saved, listed, renamed and trashed", async () => {
  const { library, source, trashed } = setup();
  const folder = library.createFolder("Math");
  const pdf = library.importPDF(source, folder);
  const file = library.createMarkdown(folder, "Ideas.md");
  assert.equal(path.basename(file), "Ideas.md");
  assert.throws(() => library.createMarkdown(folder, "Ideas"), /already exists/);
  await library.saveMarkdown(file, "# Ideas\n");
  assert.equal(await library.readMarkdown(file), "# Ideas\n");
  assert.throws(() => library.readMarkdown(pdf), /isn.t a markdown file/);
  assert.deepEqual(library.listLibrary()[0].markdown.map((f) => f.name), ["Ideas.md"]);

  const renamed = library.renameFile(file, "Plans");
  assert.equal(path.basename(renamed), "Plans.md");
  await library.trashFile(renamed);
  assert.deepEqual(trashed.map((f) => path.basename(f)), ["Plans.md"]);
});

test("decks are created, saved, listed, renamed and validated", async () => {
  const { library, source } = setup();
  const folder = library.createFolder("Math");
  const pdf = library.importPDF(source, folder);
  const deck = library.createDeck(folder, "Terms.cards");
  assert.equal(path.basename(deck), "Terms.cards");
  assert.throws(() => library.createDeck(folder, "Terms"), /already exists/);
  assert.deepEqual(library.readDeck(deck), { cards: [] });
  const cards = [{ id: "a", front: "Q", back: "A" }];
  await library.saveDeck(deck, { cards });
  assert.deepEqual(library.readDeck(deck), { cards });
  await assert.rejects(library.saveDeck(deck, {} as never), /list of cards/);
  assert.throws(() => library.readDeck(pdf), /isn.t a flashcard deck/);
  fs.writeFileSync(deck, "{}");
  assert.throws(() => library.readDeck(deck), /could not be read/);
  assert.deepEqual(library.listLibrary()[0].decks.map((f) => f.name), ["Terms.cards"]);
  assert.equal(path.basename(library.renameFile(deck, "Words")), "Words.cards");

  const quiz = path.join(folder, "Test.quiz");
  fs.writeFileSync(quiz, '{"questions": []}');
  assert.equal(await library.readQuiz(quiz), '{"questions": []}');
  assert.throws(() => library.readQuiz(pdf), /isn.t a quiz/);
  assert.deepEqual(library.listLibrary()[0].quizzes.map((f) => f.name), ["Test.quiz"]);
});

test("symlinks pointing outside the library are rejected", () => {
  const { dir, library } = setup();
  const folder = library.createFolder("Web");
  const outside = path.join(dir, "secret.html");
  fs.writeFileSync(outside, "<p>secret</p>");
  const link = path.join(folder, "escape.html");
  const dangling = path.join(folder, "dangling.md");
  fs.symlinkSync(outside, link);
  fs.symlinkSync(path.join(dir, "future.md"), dangling);

  assert.throws(() => library.inLibrary(link), /outside the library/);
  assert.throws(() => library.inLibrary(dangling), /outside the library/);
  const url = (file: string) => `smrt-file://library/${file.split(/[\\/]/).filter(Boolean).map(encodeURIComponent).join("/")}`;
  assert.throws(() => library.urlFile(url(link)), /outside the library/);
});

test("malformed cards inside a deck are refused and concurrent saves don't collide", async () => {
  const { library } = setup();
  const folder = library.createFolder("Math");
  const deck = library.createDeck(folder, "Bad.cards");
  for (const raw of ['{"cards": [null]}', '{"cards": [{"id": 1, "front": "a", "back": "b"}]}', '{"cards": [{"id": "a", "front": "Q"}]}']) {
    fs.writeFileSync(deck, raw);
    assert.throws(() => library.readDeck(deck), /could not be read/);
  }
  const md = library.createMarkdown(folder, "Notes.md");
  await Promise.all(Array.from({ length: 10 }, (_, i) => library.saveMarkdown(md, `version ${i}`)));
  assert.match(await library.readMarkdown(md), /^version \d$/);
  assert.deepEqual(
    fs.readdirSync(folder).filter((name) => name.includes(".tmp")),
    [],
  );
});

test("nested folders and moving files or folders", async () => {
  const { dir, library, source } = setup();
  const rootA = library.createFolder("Math");
  const rootB = library.createFolder("Physics");
  const sub = library.createFolder("Calculus", rootA);
  const pdf = library.importPDF(source, sub);
  library.saveNotes(pdf, { 1: "limits" });

  assert.deepEqual(
    library.listLibrary().map((f) => ({ name: f.name, sub: f.folders.map((s) => s.name) })),
    [
      { name: "Math", sub: ["Calculus"] },
      { name: "Physics", sub: [] },
    ],
  );

  // Move PDF with sidecars into another folder.
  const movedPdf = library.move(pdf, rootB);
  assert.equal(movedPdf, path.join(rootB, "Paper.pdf"));
  assert.deepEqual(library.readNotes(movedPdf), { 1: "limits" });
  assert.throws(() => library.move(movedPdf, null), /inside a folder/);

  // Rename nested folder stays inside its parent.
  const renamedSub = library.renameFolder(sub, "Analysis");
  assert.equal(renamedSub, path.join(rootA, "Analysis"));

  // Move subfolder into Physics, then back to root.
  const movedSub = library.move(renamedSub, rootB);
  assert.equal(movedSub, path.join(rootB, "Analysis"));
  assert.throws(() => library.move(rootB, movedSub), /into itself/);
  assert.throws(() => library.move(rootB, rootB), /into itself/);
  assert.throws(() => library.move(movedPdf, dir), /outside the library/);

  const backAtRoot = library.move(movedSub, null);
  assert.equal(path.dirname(backAtRoot), path.dirname(rootA));
  assert.deepEqual(library.listLibrary().map((f) => f.name), ["Analysis", "Math", "Physics"]);
});

test("saves refuse to replace changes made since the edit started", async () => {
  const { library, source } = setup();
  const folder = library.createFolder("Math");
  const md = library.createMarkdown(folder, "Note");
  const deck = library.createDeck(folder, "Deck");
  const pdf = library.importPDF(source, folder);
  const card = (front: string) => ({ id: "1", front, back: "" });
  const annotations = (color: string): Annotations => ({ highlights: [{ id: "h", page: 1, color, rects: [] }], pageNotes: [] });

  const kinds = [
    { save: (v: string, base?: string) => library.saveMarkdown(md, v, base), read: () => library.readMarkdown(md), start: revisionOf(""), rev: revisionOf },
    {
      save: (v: string, base?: string) => library.saveDeck(deck, { cards: [card(v)] }, base),
      read: () => library.readDeck(deck).cards[0].front,
      start: revisionOf([]),
      rev: (v: string) => revisionOf([card(v)]),
    },
    {
      save: (v: string, base?: string) => library.saveNotes(pdf, { 1: v, 2: "" }, base),
      read: () => library.readNotes(pdf)[1],
      start: notesRevision({}),
      rev: (v: string) => notesRevision({ 1: v }),
    },
    {
      save: (v: string, base?: string) => library.saveAnnotations(pdf, annotations(v), base),
      read: () => library.readAnnotations(pdf).highlights[0].color,
      start: annotationsRevision({ highlights: [] }),
      rev: (v: string) => annotationsRevision(annotations(v)),
    },
  ];
  for (const { save, read, start, rev } of kinds) {
    assert.equal(await save("a", start), "saved");
    assert.equal(await save("b", start), "conflict");
    assert.equal(await read(), "a");
    // The same save again, as after an answer that got lost.
    assert.equal(await save("a", start), "saved");
    assert.equal(await save("b", rev("a")), "saved");
    // Agents save without a base.
    assert.equal(await save("c"), "saved");
    assert.equal(await read(), "c");
  }
});
