import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, degrees } from "pdf-lib";
import { annotationsRevision, notesRevision, revisionOf } from "./revision.ts";

/** A rect as fractions of its page. */
export type Rect = [x: number, y: number, width: number, height: number];
/** 1-based page numbers throughout. */
export interface Highlight {
  id: string;
  page: number;
  color: string;
  rects: Rect[];
}
/** `x` and `y` are fractions of the page; `w` and `h` are CSS pixels at scale 1. */
export interface PageNote {
  id: string;
  page: number;
  x: number;
  y: number;
  w?: number;
  h?: number;
  text: string;
  /** Font size at scale 1; missing means 14. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** A CSS colour; missing means black. */
  color?: string;
}
/** Placed like a page note; `src` is a data URL so the image travels with the annotations file. */
export interface PageImage {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
}
export interface Annotations {
  highlights: Highlight[];
  /** Missing in files from before page notes. */
  pageNotes?: PageNote[];
  /** Missing in files from before page images. */
  pageImages?: PageImage[];
}
/** Notes keyed by 1-based page number. */
export type Notes = Record<string, string>;
/** `page` is 0-based; a missing scale means fit to width. */
export interface Position {
  page: number;
  scale?: number;
}
export type PageEdit =
  | { action: "insertBlank" | "duplicate" | "delete"; page: number }
  | { action: "rotate"; page: number; rotate: 90 | -90 };
/** Version ids for `restoreVersion`. */
export interface Versions {
  before: string;
  after: string;
}
export interface Card {
  id: string;
  front: string;
  back: string;
  /** Missing until the card is first rated in study mode. */
  review?: Review;
}
export interface Review {
  /** ISO time the card is next due. */
  due: string;
  /** Days between the last rating and `due`. */
  interval: number;
  ease: number;
}
export interface Deck {
  cards: Card[];
}
export interface Folder {
  name: string;
  path: string;
  folders: Folder[];
  pdfs: { name: string; path: string }[];
  markdown: { name: string; path: string }[];
  decks: { name: string; path: string }[];
  quizzes: { name: string; path: string }[];
  html: { name: string; path: string }[];
}

/** "conflict" means nothing was saved, because the file has changed since the edit started. */
export type SaveResult = "saved" | "conflict";

/**
 * Puts the app's page stylesheet first in an HTML page's head, so the page's own styles come after and win. The web
 * server (webServer.ts) serves the stylesheet at its own address.
 */
export function withPageStyle(html: string, href = "smrt-file://app/page.css") {
  const pageStyleLink = `<link rel="stylesheet" href="${href}">`;
  // The space in (\s...) keeps <header> from matching.
  const head = /<head(\s[^>]*)?>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  const at = head ? head.index + head[0].length : 0;
  return html.slice(0, at) + pageStyleLink + html.slice(at);
}

/** Turns a rect with its page: clockwise for 90, anticlockwise for -90. */
const turnRect = ([x, y, w, h]: Rect, turn: 90 | -90): Rect =>
  turn === 90 ? [1 - y - h, x, h, w] : [y, 1 - x - w, h, w];

/** Resolves symlinks along `target`, including dangling links and not-yet-created descendants. */
export function realTarget(target: string, depth = 0): string {
  if (depth > 40) throw new Error("That file is outside the library.");
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    try {
      if (fs.lstatSync(resolved).isSymbolicLink()) {
        return realTarget(path.resolve(path.dirname(resolved), fs.readlinkSync(resolved)), depth + 1);
      }
    } catch (lstatError) {
      if ((lstatError as NodeJS.ErrnoException).code !== "ENOENT") throw lstatError;
    }
    const parent = path.dirname(resolved);
    return parent === resolved ? resolved : path.join(realTarget(parent, depth), path.basename(resolved));
  }
}

/** Folders of PDFs, markdown files, flashcard decks, quizzes and HTML pages under `libraryPath`; PDFs may have sidecar files next to them. */
export function createLibrary(
  libraryPath: string,
  { trash, versionsPath }: { trash: (file: string) => Promise<unknown>; versionsPath: string },
) {
  fs.mkdirSync(libraryPath, { recursive: true });
  const root = fs.realpathSync(libraryPath);

  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

  function inLibrary(target: string) {
    const resolved = realTarget(target);
    if (!resolved.startsWith(root + path.sep)) throw new Error("That file is outside the library.");
    return resolved;
  }

  function validatedName(name: string) {
    name = name.trim();
    // Windows' reserved characters are refused everywhere so the library stays portable.
    if (!name || name === "." || name === ".." || /[\\/:*?"<>|\0]/.test(name)) {
      throw new Error('Enter a name without any of these characters: \\ / : * ? " < > |');
    }
    return name;
  }

  /** The library file a `smrt-file://library/<path>` URL names; HTML pages and their assets load through these. */
  function urlFile(url: string) {
    const file = decodeURIComponent(new URL(url).pathname);
    // Windows paths arrive as /C:/...
    return inLibrary(process.platform === "win32" ? file.slice(1) : file);
  }

  const notesPath = (pdf: string) => pdf.replace(/\.pdf$/i, ".notes.json");
  const positionPath = (pdf: string) => pdf.replace(/\.pdf$/i, ".position.json");
  const annotationsPath = (pdf: string) => pdf.replace(/\.pdf$/i, ".annotations.json");
  const sidecars = (file: string) =>
    /\.pdf$/i.test(file) ? [notesPath(file), positionPath(file), annotationsPath(file)] : [];

  function listLibrary(): Folder[] {
    const entries = (dir: string) =>
      fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name));
    const readFolder = (folderPath: string): Folder => {
      const items = entries(folderPath);
      const files = items.filter((e) => e.isFile());
      const withExtension = (extension: string) =>
        files
          .filter((e) => e.name.toLowerCase().endsWith(extension))
          .map((e) => ({ name: e.name, path: path.join(folderPath, e.name) }));
      return {
        name: path.basename(folderPath),
        path: folderPath,
        folders: items
          .filter((e) => e.isDirectory() && !e.name.startsWith("."))
          .map((e) => readFolder(path.join(folderPath, e.name))),
        pdfs: withExtension(".pdf"),
        markdown: withExtension(".md"),
        decks: withExtension(".cards"),
        quizzes: withExtension(".quiz"),
        html: withExtension(".html"),
      };
    };
    return entries(root)
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((folder) => readFolder(path.join(root, folder.name)));
  }

  function createFolder(name: string, parent?: string) {
    const dir = parent ? libraryFolder(parent) : root;
    const folder = path.join(dir, validatedName(name));
    if (fs.existsSync(folder)) throw new Error("A folder with that name already exists.");
    fs.mkdirSync(folder);
    return folder;
  }

  function libraryFolder(folder: string) {
    folder = inLibrary(folder);
    if (!fs.statSync(folder).isDirectory()) throw new Error("That isn't a library folder.");
    return folder;
  }

  function sameFile(a: string, b: string) {
    const [sa, sb] = [fs.statSync(a), fs.statSync(b)];
    return sa.dev === sb.dev && sa.ino === sb.ino;
  }

  function moveFileWithSidecars(source: string, destination: string) {
    fs.renameSync(source, destination);
    const moved: [string, string][] = [];
    try {
      for (const [from, to] of sidecars(source).map((file, i) => [file, sidecars(destination)[i]])) {
        if (!fs.existsSync(from)) continue;
        fs.renameSync(from, to);
        moved.push([from, to]);
      }
    } catch (error) {
      // Keep the PDF and its sidecars together.
      for (const [from, to] of moved.reverse()) fs.renameSync(to, from);
      fs.renameSync(destination, source);
      throw error;
    }
  }

  function renameFolder(source: string, name: string) {
    source = libraryFolder(source);
    const destination = path.join(path.dirname(source), validatedName(name));
    if (destination === source) return source;
    // A case-only rename finds the source itself on case-insensitive volumes, but may hit another folder on case-sensitive ones.
    if (fs.existsSync(destination) && !sameFile(source, destination)) {
      throw new Error("A folder with that name already exists.");
    }
    fs.renameSync(source, destination);
    return destination;
  }

  /** Moves a file or folder into `targetFolder`, or to the library root when `targetFolder` is omitted (folders only). */
  function move(source: string, targetFolder?: string | null) {
    source = inLibrary(source);
    const isDir = fs.statSync(source).isDirectory();
    let destDir: string;
    if (targetFolder) {
      destDir = libraryFolder(targetFolder);
    } else {
      if (!isDir) throw new Error("Files must be placed inside a folder.");
      destDir = root;
    }
    if (isDir && (destDir === source || destDir.startsWith(source + path.sep))) {
      throw new Error("A folder can't be moved into itself.");
    }
    const destination = path.join(destDir, path.basename(source));
    if (destination === source) return source;
    if (fs.existsSync(destination) && !sameFile(source, destination)) {
      throw new Error(isDir ? "A folder with that name already exists." : `“${path.basename(destination)}” already exists.`);
    }
    if (isDir) fs.renameSync(source, destination);
    else moveFileWithSidecars(source, destination);
    return destination;
  }

  async function trashFolder(folder: string) {
    await trash(libraryFolder(folder));
  }

  function importPDF(source: string, folder: string) {
    folder = inLibrary(folder);
    const notPDF = new Error("This file could not be opened as a PDF.");
    if (!source.toLowerCase().endsWith(".pdf")) throw notPDF;
    const header = Buffer.alloc(1024);
    const fd = fs.openSync(source, "r");
    const read = fs.readSync(fd, header, 0, header.length, 0);
    fs.closeSync(fd);
    // shortcut: checks the %PDF- header only, so a truncated PDF still imports; parse it if that matters.
    if (!header.subarray(0, read).includes("%PDF-")) throw notPDF;
    const destination = path.join(folder, path.basename(source));
    try {
      // COPYFILE_EXCL refuses to overwrite an existing file.
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(`“${path.basename(source)}” is already in this folder.`);
      }
      throw error;
    }
    return destination;
  }

  /** Renames a PDF, markdown file or deck, keeping its extension. */
  function renameFile(source: string, name: string) {
    source = inLibrary(source);
    const extension = path.extname(source);
    name = name.trim();
    if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) name = name.slice(0, -extension.length);
    const destination = path.join(path.dirname(source), validatedName(name) + extension);
    if (destination === source) return source;
    // A case-only rename finds the source itself on case-insensitive volumes, but may hit another file on case-sensitive ones.
    if (fs.existsSync(destination) && !sameFile(source, destination)) {
      throw new Error(`“${path.basename(destination)}” already exists.`);
    }
    moveFileWithSidecars(source, destination);
    return destination;
  }

  async function trashFile(file: string) {
    file = inLibrary(file);
    await trash(file);
    for (const sidecar of sidecars(file)) if (fs.existsSync(sidecar)) await trash(sidecar);
  }

  // Sidecar paths swap ".pdf" for another ending, so on any other file they would name the file itself and overwrite or delete it.
  function pdfFile(file: string) {
    file = inLibrary(file);
    if (!/\.pdf$/i.test(file)) throw new Error("That isn't a PDF.");
    return file;
  }

  function markdownFile(file: string) {
    file = inLibrary(file);
    if (!/\.md$/i.test(file)) throw new Error("That isn't a markdown file.");
    return file;
  }

  function deckFile(file: string) {
    file = inLibrary(file);
    if (!/\.cards$/i.test(file)) throw new Error("That isn't a flashcard deck.");
    return file;
  }

  function quizFile(file: string) {
    file = inLibrary(file);
    if (!/\.quiz$/i.test(file)) throw new Error("That isn't a quiz.");
    return file;
  }

  /** Saves refuse a file that has gone, so a tab still open on it can't bring back a file an agent moved or deleted. */
  function stillThere(file: string) {
    if (!fs.existsSync(file)) throw new Error(`“${path.basename(file)}” was moved or deleted, so the latest changes couldn't be saved.`);
    return file;
  }

  function createFile(folder: string, name: string, extension: string, content: string) {
    folder = inLibrary(folder);
    name = name.trim();
    if (name.toLowerCase().endsWith(extension)) name = name.slice(0, -extension.length);
    const file = path.join(folder, validatedName(name) + extension);
    try {
      // "wx" refuses to overwrite an existing file.
      fs.writeFileSync(file, content, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`“${path.basename(file)}” already exists.`);
      throw error;
    }
    return file;
  }

  async function writeAtomically(file: string, text: string) {
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.promises.writeFile(temp, text);
      await fs.promises.rename(temp, file);
    } catch (error) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }

  /**
   * Whether a file changed since the edit being saved started from `base`. Without one, as when agents save, it's
   * overwritten. A file that already holds what is being saved is no conflict: an earlier try's answer may have got lost.
   */
  const changedSince = (base: string, onDisk: string, saving: string) => onDisk !== base && onDisk !== saving;

  async function saveMarkdown(file: string, text: string, base?: string): Promise<SaveResult> {
    file = stillThere(markdownFile(file));
    if (typeof text !== "string") throw new Error("Markdown must be text.");
    if (base != null && changedSince(base, revisionOf(await fs.promises.readFile(file, "utf8")), revisionOf(text))) return "conflict";
    await writeAtomically(file, text);
    return "saved";
  }

  function readDeck(file: string) {
    file = deckFile(file);
    const deck = readSidecar<Deck>(file, "cards") ?? { cards: [] };
    const validCard = (card: unknown): card is Card =>
      !!card &&
      typeof card === "object" &&
      typeof (card as Card).id === "string" &&
      typeof (card as Card).front === "string" &&
      typeof (card as Card).back === "string";
    if (!Array.isArray(deck.cards) || !deck.cards.every(validCard)) {
      throw new Error(`The cards in “${path.basename(file)}” could not be read.`);
    }
    return deck;
  }

  async function saveDeck(file: string, deck: Deck, base?: string): Promise<SaveResult> {
    file = stillThere(deckFile(file));
    if (!Array.isArray(deck?.cards)) throw new Error("A deck must hold a list of cards.");
    if (base != null && changedSince(base, revisionOf(readDeck(file).cards), revisionOf(deck.cards))) return "conflict";
    await writeAtomically(file, JSON.stringify(deck, null, 2));
    return "saved";
  }

  /** Unreadable sidecars throw so the renderer never overwrites them. */
  function readSidecar<T>(file: string, what: string): T | null {
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error(`The ${what} in “${path.basename(file)}” could not be read.`);
    }
  }

  /** Null removes the file. */
  function writeSidecar(file: string, value: unknown) {
    if (value == null) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2));
    fs.renameSync(file + ".tmp", file);
  }

  const readNotes = (pdf: string) => readSidecar<Notes>(notesPath(pdfFile(pdf)), "notes") ?? {};

  function saveNotes(pdf: string, notes: Notes, base?: string): SaveResult {
    const kept = Object.fromEntries(Object.entries(notes).filter(([, text]) => text));
    const file = notesPath(stillThere(pdfFile(pdf)));
    if (base != null && changedSince(base, notesRevision(readNotes(pdf)), notesRevision(kept))) return "conflict";
    writeSidecar(file, Object.keys(kept).length ? kept : null);
    return "saved";
  }

  const readAnnotations = (pdf: string) =>
    readSidecar<Annotations>(annotationsPath(pdfFile(pdf)), "annotations") ?? { highlights: [], pageNotes: [] };

  function saveAnnotations(pdf: string, annotations: Annotations, base?: string): SaveResult {
    if (!Array.isArray(annotations?.highlights)) throw new Error("Annotations must hold a list of highlights.");
    const empty = !annotations.highlights.length && !annotations.pageNotes?.length && !annotations.pageImages?.length;
    const file = annotationsPath(stillThere(pdfFile(pdf)));
    if (base != null && changedSince(base, annotationsRevision(readAnnotations(pdf)), annotationsRevision(annotations))) return "conflict";
    writeSidecar(file, empty ? null : annotations);
    return "saved";
  }

  async function readPosition(pdf: string): Promise<Position | null> {
    const value = await fs.promises.readFile(positionPath(pdfFile(pdf)), "utf8").catch(() => null);
    try {
      return value && JSON.parse(value);
    } catch {
      return null;
    }
  }

  // Losing a reading position is harmless, so write failures are ignored.
  async function savePosition(pdf: string, position: Position) {
    await fs.promises.writeFile(positionPath(stillThere(pdfFile(pdf))), JSON.stringify(position)).catch(() => {});
  }

  /** Keeps a copy of a PDF's contents under `versionsPath` for undo and returns its id. */
  async function keepVersion(bytes: Uint8Array) {
    await fs.promises.mkdir(versionsPath, { recursive: true });
    const id = crypto.randomUUID() + ".pdf";
    await fs.promises.writeFile(path.join(versionsPath, id), bytes);
    return id;
  }

  /** Puts back a version kept by `editPage`. Notes and annotations are the caller's to restore. */
  async function restoreVersion(pdf: string, id: string) {
    pdf = pdfFile(pdf);
    // The id comes from the renderer, so it may only name a file directly inside the versions folder.
    if (!/^[\w-]+\.pdf$/.test(String(id))) throw new Error("That version doesn't exist.");
    const temp = pdf + ".tmp";
    await fs.promises.copyFile(path.join(versionsPath, id), temp);
    fs.renameSync(temp, pdf);
  }

  /**
   * Inserts a blank page or a copy after the 1-based `page`, deletes it, or rotates it by `rotate` (±90).
   * The original file goes to the Trash, and notes, annotations and the reading position follow their pages.
   */
  async function editPage(pdf: string, edit: PageEdit): Promise<Versions> {
    pdf = pdfFile(pdf);
    const { action, page } = edit;
    // Unreadable sidecars throw here, before anything changes.
    const notes = readNotes(pdf);
    const annotations = readAnnotations(pdf);
    const position = await readPosition(pdf);

    const original = await fs.promises.readFile(pdf);
    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(original);
    } catch {
      throw new Error("The pages of this PDF can't be edited because it is encrypted or damaged.");
    }
    const count = doc.getPageCount();
    if (!Number.isInteger(page) || page < 1 || page > count) throw new Error("That page doesn't exist.");
    const index = page - 1;
    /** Where an old page number ends up, or null once deleted. */
    let moved = (p: number): number | null => p;
    let turn: 90 | -90 | null = null;
    if (action === "insertBlank" || action === "duplicate") {
      const source = doc.getPage(index);
      if (action === "duplicate") doc.insertPage(page, (await doc.copyPages(doc, [index]))[0]);
      else doc.insertPage(page, [source.getWidth(), source.getHeight()]).setRotation(source.getRotation());
      moved = (p) => (p > page ? p + 1 : p);
    } else if (action === "delete") {
      if (count === 1) throw new Error("A PDF needs at least one page.");
      doc.removePage(index);
      moved = (p) => (p === page ? null : p > page ? p - 1 : p);
    } else if (action === "rotate" && (edit.rotate === 90 || edit.rotate === -90)) {
      const target = doc.getPage(index);
      target.setRotation(degrees((target.getRotation().angle + edit.rotate + 360) % 360));
      turn = edit.rotate;
    } else {
      throw new Error("Unknown page edit.");
    }

    const edited = await doc.save();
    const versions = { before: await keepVersion(original), after: await keepVersion(edited) };
    const temp = pdf + ".tmp";
    await fs.promises.writeFile(temp, edited);
    try {
      await trash(pdf);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw error;
    }
    fs.renameSync(temp, pdf);

    const follow = <T extends { page: number }>(items: T[] = [], turnItem: (item: T, turn: 90 | -90) => T) =>
      items.flatMap((item) => {
        const to = moved(item.page);
        if (!to) return [];
        return [turn && to === page ? turnItem(item, turn) : { ...item, page: to }];
      });
    saveNotes(
      pdf,
      Object.fromEntries(Object.entries(notes).flatMap(([p, text]) => {
        const to = moved(Number(p));
        return to ? [[to, text]] : [];
      })),
    );
    saveAnnotations(pdf, {
      ...annotations,
      highlights: follow(annotations.highlights, (h, t) => ({ ...h, rects: h.rects.map((rect) => turnRect(rect, t)) })),
      // shortcut: only the anchor corner turns, so a note or image may shift by its own size; fine for small ones.
      pageNotes: follow(annotations.pageNotes, (note, t) => {
        const [x, y] = turnRect([note.x, note.y, 0, 0], t);
        return { ...note, x, y };
      }),
      pageImages: follow(annotations.pageImages, (image, t) => {
        const [x, y] = turnRect([image.x, image.y, 0, 0], t);
        return { ...image, x, y };
      }),
    });
    // Positions are 0-based; a deleted current page gives way to the one after it.
    if (position?.page != null) {
      await savePosition(pdf, { ...position, page: (moved(position.page + 1) ?? Math.min(page, count - 1)) - 1 });
    }
    return versions;
  }

  return {
    inLibrary,
    urlFile,
    listLibrary,
    createFolder,
    renameFolder,
    trashFolder,
    move,
    importPDF,
    renameFile,
    trashFile,
    createMarkdown: (folder: string, name: string) => createFile(folder, name, ".md", ""),
    readMarkdown: (file: string) => fs.promises.readFile(markdownFile(file), "utf8"),
    saveMarkdown,
    createDeck: (folder: string, name: string) => createFile(folder, name, ".cards", JSON.stringify({ cards: [] })),
    readDeck,
    saveDeck,
    /** The text as written; the renderer checks it with `parseQuiz`. */
    readQuiz: (file: string) => fs.promises.readFile(quizFile(file), "utf8"),
    readPDF: (pdf: string) => fs.promises.readFile(pdfFile(pdf)),
    readNotes,
    saveNotes,
    readAnnotations,
    saveAnnotations,
    readPosition,
    savePosition,
    editPage,
    restoreVersion,
  };
}
