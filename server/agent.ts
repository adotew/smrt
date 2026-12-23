import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseQuiz } from "../src/lib/quiz.ts";
import { createHistory, type Changes } from "./history.ts";
import { createLibrary, type Annotations, type Card, type Deck, type Folder, type Notes } from "./library.ts";
import { findText, pageCount, pageText, textInRects } from "./pdfText.ts";

/**
 * What agents can do to the library over MCP (see mcp.ts), in terms of library-relative paths with forward slashes.
 * Every change is a commit in the history, so it can be reverted. Agents never change a PDF's contents: they may
 * rename and move PDFs, and add notes and highlights, which live in files beside them.
 */

export const HIGHLIGHT_COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "green"] as const;
const TEXT_TYPES = [".md", ".cards", ".quiz", ".html"];
/** Pages `readPDF` returns when no range is given, so a long book doesn't fill an agent's context in one call. */
const PAGES_AT_ONCE = 30;

export function createAgent(libraryPath: string, gitdir: string) {
  // Agents' trashing deletes for good: only text files and folders without PDFs can be trashed, and the history keeps those.
  const library = createLibrary(libraryPath, {
    trash: (file) => fs.promises.rm(file, { recursive: true, force: true }),
    versionsPath: path.join(path.dirname(gitdir), "Versions"),
  });
  const history = createHistory(libraryPath, gitdir);
  const root = fs.realpathSync(libraryPath);

  const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");

  /** The absolute path of a library-relative one, refusing paths that lead outside the library. */
  function resolve(file: string) {
    if (typeof file !== "string" || !file.trim()) throw new Error("Give a path inside the library, like “Biology/Notes.md”.");
    const parts = file.trim().replace(/^\/+|\/+$/g, "").split(/[\\/]/);
    const resolved = library.inLibrary(path.join(root, ...parts));
    // The app and the history leave hidden files out, so agents may neither reach nor make them.
    if (relative(resolved).split("/").some((part) => part.startsWith("."))) throw new Error(`Names can't start with “.”, as in “${file}”.`);
    return resolved;
  }

  function existing(file: string) {
    const resolved = resolve(file);
    if (!fs.existsSync(resolved)) throw new Error(`“${file}” doesn't exist.`);
    return resolved;
  }

  function withExtension(file: string, extension: string) {
    if (!file.toLowerCase().endsWith(extension)) throw new Error(`“${file}” must end in ${extension}.`);
    return file;
  }

  /** The path for a new or replaced file, whose folder must exist and whose name the library accepts on every system. */
  function writable(file: string, extension: string, overwrite: boolean) {
    const resolved = resolve(withExtension(file, extension));
    const folder = path.dirname(resolved);
    if (folder === root) throw new Error("Files must be placed inside a folder.");
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
      throw new Error(`The folder “${relative(folder)}” doesn't exist; create it first.`);
    }
    if (/[\\/:*?"<>|\0]/.test(path.basename(resolved))) {
      throw new Error('Use a name without any of these characters: \\ / : * ? " < > |');
    }
    if (fs.existsSync(resolved) && !overwrite) throw new Error(`“${file}” already exists; pass overwrite to replace it.`);
    return resolved;
  }

  function pdf(file: string) {
    return existing(withExtension(file, ".pdf"));
  }

  const record = <T>(message: string, author: string, change: () => T | Promise<T>) => {
    if (typeof message !== "string" || !message.trim()) throw new Error("Describe the change in `message`; it's shown in the history.");
    return history.record(message.trim(), author, change);
  };

  /** Writes text by way of a temporary file, so the app never reads half a file. */
  function writeText(file: string, text: string) {
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, text);
    fs.renameSync(temp, file);
  }

  /** Text in the history's commit format, for an agent to read. */
  function describeCommit(commit: string | null, what: string) {
    return commit ? `${what} Recorded in the history as ${commit.slice(0, 7)}.` : `${what} Nothing changed.`;
  }

  function listLibrary() {
    const lines: string[] = [];
    const visit = (folder: Folder, depth: number) => {
      const indent = "  ".repeat(depth);
      lines.push(`${indent}${relative(folder.path)}/`);
      for (const file of [...folder.pdfs, ...folder.markdown, ...folder.decks, ...folder.quizzes, ...folder.html]) {
        lines.push(`${indent}  ${relative(file.path)}`);
      }
      for (const child of folder.folders) visit(child, depth + 1);
    };
    for (const folder of library.listLibrary()) visit(folder, 0);
    return lines.length ? lines.join("\n") : "The library is empty.";
  }

  async function readPDF(file: string, first?: number, last?: number) {
    const resolved = pdf(file);
    const count = await pageCount(resolved);
    const from = Math.max(1, first ?? 1);
    const to = Math.min(count, last ?? from + PAGES_AT_ONCE - 1);
    if (from > count) throw new Error(`“${file}” has ${count} pages.`);
    const pages: string[] = [];
    for (let page = from; page <= to; page++) pages.push(`--- Page ${page} ---\n${await pageText(resolved, page)}`);
    const rest = to < count ? `\n\n(Pages ${to + 1}–${count} not shown; pass first_page to read on.)` : "";
    return `“${file}”, pages ${from}–${to} of ${count}.\n\n${pages.join("\n\n")}${rest}`;
  }

  async function readAnnotations(file: string) {
    const resolved = pdf(file);
    const notes = library.readNotes(resolved);
    const annotations = library.readAnnotations(resolved);
    const sections: string[] = [];
    const pageNotes = Object.entries(notes).sort(([a], [b]) => Number(a) - Number(b));
    if (pageNotes.length) sections.push("Notes:\n" + pageNotes.map(([page, text]) => `Page ${page}: ${text}`).join("\n"));
    if (annotations.highlights.length) {
      const highlights = [...annotations.highlights].sort((a, b) => a.page - b.page);
      const lines = await Promise.all(
        highlights.map(async (h) => `Page ${h.page} (${h.color}): ${(await textInRects(resolved, h.page, h.rects).catch(() => "")) || "(no text)"}`),
      );
      sections.push("Highlights:\n" + lines.join("\n"));
    }
    if (annotations.pageNotes?.length) {
      sections.push("Text boxes on pages:\n" + annotations.pageNotes.map((n) => `Page ${n.page}: ${n.text}`).join("\n"));
    }
    if (annotations.pageImages?.length) sections.push(`Images placed on pages: ${annotations.pageImages.map((i) => i.page).join(", ")}`);
    return sections.length ? sections.join("\n\n") : `“${file}” has no notes or highlights.`;
  }

  function readFile(file: string) {
    const resolved = existing(file);
    if (!TEXT_TYPES.some((type) => resolved.toLowerCase().endsWith(type))) {
      throw new Error("Only markdown files, decks, quizzes and HTML pages can be read this way; use read_pdf for PDFs.");
    }
    return fs.readFileSync(resolved, "utf8");
  }

  /** Every file and folder under the library, depth first. */
  function* walk(folder = root): Generator<string> {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) yield* walk(full);
      else yield full;
    }
  }

  async function search(query: string, includePDFs = true) {
    const needle = query.trim().toLowerCase();
    if (!needle) throw new Error("Give something to search for.");
    const results: string[] = [];
    const limit = 50;
    const snippet = (text: string, at: number) =>
      (at > 60 ? "…" : "") + text.slice(Math.max(0, at - 60), at + needle.length + 60).replace(/\s+/g, " ").trim() + "…";
    const matchIn = (label: string, text: string) => {
      const at = text.toLowerCase().indexOf(needle);
      if (at !== -1 && results.length < limit) results.push(`${label}: ${snippet(text, at)}`);
    };
    for (const file of walk()) {
      if (results.length >= limit) break;
      const name = relative(file);
      const lower = file.toLowerCase();
      if (name.toLowerCase().includes(needle)) results.push(`${name}: (name)`);
      if (TEXT_TYPES.some((type) => lower.endsWith(type))) matchIn(name, fs.readFileSync(file, "utf8"));
      else if (lower.endsWith(".notes.json")) {
        for (const [page, text] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8")) as Notes)) {
          matchIn(`${name.replace(/\.notes\.json$/i, ".pdf")}, note on page ${page}`, text);
        }
      } else if (lower.endsWith(".pdf") && includePDFs) {
        const count = await pageCount(file).catch(() => 0);
        for (let page = 1; page <= count && results.length < limit; page++) {
          matchIn(`${name}, page ${page}`, await pageText(file, page).catch(() => ""));
        }
      }
    }
    if (!results.length) return `Nothing matches “${query}”.`;
    return results.join("\n") + (results.length >= limit ? `\n(First ${limit} matches only.)` : "");
  }

  async function writeMarkdown(author: string, file: string, content: string, message: string, overwrite = false) {
    const resolved = writable(file, ".md", overwrite);
    const { commit } = await record(message, author, () => writeText(resolved, content));
    return describeCommit(commit, `Wrote “${file}”.`);
  }

  async function editMarkdown(author: string, file: string, edits: { old_text: string; new_text: string }[], message: string) {
    const resolved = existing(withExtension(file, ".md"));
    let text = fs.readFileSync(resolved, "utf8");
    for (const { old_text, new_text } of edits) {
      if (!old_text) {
        text += (text && !text.endsWith("\n") ? "\n" : "") + new_text;
        continue;
      }
      const first = text.indexOf(old_text);
      if (first === -1) throw new Error(`“${old_text.slice(0, 80)}” isn't in “${file}”; nothing was changed.`);
      if (text.indexOf(old_text, first + 1) !== -1) {
        throw new Error(`“${old_text.slice(0, 80)}” appears more than once in “${file}”; include more of the text around it.`);
      }
      text = text.slice(0, first) + new_text + text.slice(first + old_text.length);
    }
    const { commit } = await record(message, author, () => writeText(resolved, text));
    return describeCommit(commit, `Edited “${file}”.`);
  }

  async function writeDeck(
    author: string,
    file: string,
    cards: { front: string; back: string }[],
    mode: "create" | "append" | "replace",
    message: string,
  ) {
    if (!cards.length) throw new Error("Give at least one card.");
    const resolved = writable(file, ".cards", mode !== "create");
    const existingCards = fs.existsSync(resolved) ? library.readDeck(resolved).cards : [];
    // Replaced cards with the same front keep their study progress. Appended cards sit beside the old ones, so they
    // keep nothing, and an old card's id goes to one new card at most, as the app finds cards by id.
    const progress = new Map(mode === "replace" ? existingCards.map((card) => [card.front.trim(), card]) : []);
    const fresh = cards.map(({ front, back }): Card => {
      const kept = progress.get(front.trim());
      progress.delete(front.trim());
      return { id: kept?.id ?? crypto.randomUUID(), front, back, ...(kept?.review && { review: kept.review }) };
    });
    const deck: Deck = { cards: mode === "append" ? [...existingCards, ...fresh] : fresh };
    const { commit } = await record(message, author, () => writeText(resolved, JSON.stringify(deck, null, 2)));
    return describeCommit(commit, `“${file}” holds ${deck.cards.length} card${deck.cards.length === 1 ? "" : "s"}.`);
  }

  async function writeQuiz(author: string, file: string, quiz: unknown, message: string, overwrite = false) {
    const text = JSON.stringify(quiz, null, 2);
    if (!parseQuiz(text)) {
      throw new Error("That quiz isn't valid: every question needs a prompt and a correct answer of the right kind; see the tool's description.");
    }
    const resolved = writable(file, ".quiz", overwrite);
    const { commit } = await record(message, author, () => writeText(resolved, text));
    return describeCommit(commit, `Wrote “${file}”.`);
  }

  async function writeHTML(author: string, file: string, html: string, message: string, overwrite = false) {
    const resolved = writable(file, ".html", overwrite);
    const { commit } = await record(message, author, () => writeText(resolved, html));
    return describeCommit(commit, `Wrote “${file}”.`);
  }

  async function addNote(author: string, file: string, page: number, text: string, message: string) {
    const resolved = pdf(file);
    if (!Number.isInteger(page) || page < 1 || page > (await pageCount(resolved))) throw new Error(`Page ${page} doesn't exist.`);
    if (!text.trim()) throw new Error("A note needs some text.");
    const { commit } = await record(message, author, () => {
      const notes = library.readNotes(resolved);
      notes[page] = notes[page] ? `${notes[page]}\n\n${text}` : text;
      library.saveNotes(resolved, notes);
    });
    return describeCommit(commit, `Added a note to page ${page} of “${file}”.`);
  }

  async function addHighlight(author: string, file: string, page: number, text: string, color: string, message: string) {
    const resolved = pdf(file);
    if (!HIGHLIGHT_COLORS.includes(color as (typeof HIGHLIGHT_COLORS)[number])) {
      throw new Error(`Pick one of these colours: ${HIGHLIGHT_COLORS.join(", ")}.`);
    }
    const rects = await findText(resolved, page, text);
    if (!rects) throw new Error(`“${text.slice(0, 80)}” isn't on page ${page}; quote the text exactly as read_pdf shows it.`);
    const { commit } = await record(message, author, () => {
      const annotations: Annotations = library.readAnnotations(resolved);
      annotations.highlights.push({ id: crypto.randomUUID(), page, color, rects });
      library.saveAnnotations(resolved, annotations);
    });
    return describeCommit(commit, `Highlighted the text on page ${page} of “${file}”.`);
  }

  async function createFolder(author: string, folder: string, message: string) {
    const resolved = resolve(folder);
    if (fs.existsSync(resolved)) throw new Error(`“${folder}” already exists.`);
    const parent = path.dirname(resolved);
    const { commit } = await record(message, author, () =>
      library.createFolder(path.basename(resolved), parent === root ? undefined : parent),
    );
    return describeCommit(commit, `Created “${folder}”.`);
  }

  async function rename(author: string, file: string, name: string, message: string) {
    if (name.trim().startsWith(".")) throw new Error(`Names can't start with “.”, as in “${name.trim()}”.`);
    const resolved = existing(file);
    const isFolder = fs.statSync(resolved).isDirectory();
    const { result, commit } = await record(message, author, () =>
      isFolder ? library.renameFolder(resolved, name) : library.renameFile(resolved, name),
    );
    return describeCommit(commit, `Renamed “${file}” to “${relative(result)}”.`);
  }

  async function move(author: string, file: string, folder: string, message: string) {
    const resolved = existing(file);
    const target = folder.trim() ? existing(folder) : null;
    const { result, commit } = await record(message, author, () => library.move(resolved, target));
    return describeCommit(commit, `Moved “${file}” to “${relative(result)}”.`);
  }

  async function trash(author: string, file: string, message: string) {
    const resolved = existing(file);
    const isFolder = fs.statSync(resolved).isDirectory();
    // Hidden files count too, as nothing brings back a deleted PDF.
    const holdsPDF = isFolder
      ? fs.readdirSync(resolved, { recursive: true }).some((f) => /\.pdf$/i.test(String(f)))
      : /\.pdf$/i.test(resolved);
    if (holdsPDF) throw new Error("PDFs can't be deleted by agents. Ask the person to delete them in Smrt.");
    const { commit } = await record(message, author, () => (isFolder ? library.trashFolder(resolved) : library.trashFile(resolved)));
    return describeCommit(commit, `Deleted “${file}”. Revert ${commit?.slice(0, 7) ?? "it"} to bring it back.`);
  }

  async function historyLog(limit = 20) {
    const entries = await history.log(limit);
    if (!entries.length) return "The history is empty.";
    return entries
      .map((e) => `${e.oid.slice(0, 7)}  ${new Date(e.date).toLocaleString()}  ${e.author}: ${e.message}`)
      .join("\n");
  }

  function describeChanges({ entry, files, pdfs, folders }: Changes) {
    const lines = [`${entry.oid.slice(0, 7)} by ${entry.author}, ${new Date(entry.date).toLocaleString()}: ${entry.message}`, ""];
    for (const folder of folders) lines.push(`Folder ${folder.status}: ${folder.path}`);
    for (const { from, to } of pdfs) lines.push(from && to ? `PDF moved: ${from} → ${to}` : from ? `PDF removed: ${from}` : `PDF added: ${to}`);
    for (const file of files) {
      lines.push(`File ${file.status}: ${file.path}`);
      if (file.before != null && file.status !== "added") lines.push("Before:", file.before);
      if (file.after != null) lines.push(file.status === "added" ? "Contents:" : "After:", file.after);
      lines.push("");
    }
    return lines.join("\n").trim();
  }

  async function historyRevert(author: string, id: string) {
    const { commit, skipped } = await history.revert(id, author);
    const note = skipped.length ? ` These PDFs were added or removed rather than moved, so they were left as they are: ${skipped.join(", ")}.` : "";
    return describeCommit(commit, `Reverted ${id}.${note}`);
  }

  return {
    listLibrary,
    readPDF,
    readAnnotations,
    readFile,
    search,
    writeMarkdown,
    editMarkdown,
    writeDeck,
    writeQuiz,
    writeHTML,
    addNote,
    addHighlight,
    createFolder,
    rename,
    move,
    trash,
    historyLog,
    historyShow: async (id: string) => describeChanges(await history.show(id)),
    historyRevert,
  };
}
