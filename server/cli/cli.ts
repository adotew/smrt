#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import path from "node:path";
import { text as readAll } from "node:stream/consumers";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import htmlGuide from "../../docs/html-pages.md";
import { userData } from "../userData.ts";
import { createAgent, HIGHLIGHT_COLORS, type Agent, type Edit, type WriteMode } from "./agent.ts";
import { withLock } from "./lock.ts";

console.log = console.info = console.warn = console.error;

interface Input {
  args: string[];
  options: Record<string, string | boolean | undefined>;
  author: string;
  message: string;
  stdin: () => Promise<string>;
}

type Action = (agent: Agent) => string | Promise<string>;

interface Command {
  usage: string;
  summary: string;
  help?: string;
  options?: ParseArgsOptionsConfig;
  kind: "read" | "history" | "change";
  prepare: (input: Input) => Action | Promise<Action>;
}

const commands: Record<string, Command> = {
  list: {
    usage: "list",
    summary: "List every folder and file",
    kind: "read",
    prepare: () => (agent) => agent.listLibrary(),
  },
  read: {
    usage: "read <path> [--pages 3-10]",
    summary: "Read a PDF's text, or a text file",
    help: `Markdown files and HTML pages are printed as they are; decks and quizzes are JSON.
PDFs are printed page by page, 30 pages at a time unless --pages gives a range: 3, 3-10 or 3- (30 pages from 3).`,
    options: { pages: { type: "string" } },
    kind: "read",
    prepare({ args: [file], options }) {
      const isPDF = /\.pdf$/i.test(file);
      if (options.pages != null && !isPDF) throw new Error("--pages is only for PDFs.");
      const { first, last } = pageRange(options.pages as string | undefined);
      return (agent) => (isPDF ? agent.readPDF(file, first, last) : agent.readFile(file));
    },
  },
  annotations: {
    usage: "annotations <pdf>",
    summary: "Read a PDF's notes, highlights and text boxes",
    kind: "read",
    prepare: ({ args: [file] }) => (agent) => agent.readAnnotations(file),
  },
  search: {
    usage: "search <query> [--no-pdfs]",
    summary: "Find text in file names, files, notes and PDFs",
    help: "--no-pdfs skips the text of PDFs, which is faster.",
    options: { "no-pdfs": { type: "boolean" } },
    kind: "read",
    prepare: ({ args: [query], options }) => (agent) => agent.search(query, !options["no-pdfs"]),
  },
  write: {
    usage: "write <path> [--overwrite | --append] -m <message>",
    summary: "Create a file from stdin, by its extension: .md, .cards, .quiz or .html",
    help: `The folder must exist. --overwrite replaces a file; --append adds to a markdown file or deck. Either creates it if needed.

  smrt write "Biology/Summary.md" -m "Summarise cells" <<'EOF'
  # Cells
  EOF

.md: GitHub-flavoured markdown: headings, lists, task lists, tables, code blocks, quotes, callouts ("> [!NOTE]", TIP,
IMPORTANT, WARNING, CAUTION) and toggles (<details><summary>Title</summary>…</details>). Colour text with
<span data-color="red">…</span> and its background with data-bg, using gray, brown, orange, yellow, green, blue, purple,
pink or red. For diagrams, charts and interactive visuals, put HTML in a fenced block marked "html live"
(\`\`\`html live), which Smrt runs in place; read "smrt guide" first. Link to other library files with relative links, like
[Chapter 1](../Biology/Cells.pdf).

.cards: a flashcard deck, as a JSON list of cards:
  [{"front": "Unit of life?", "back": "The cell."}]
Both sides are markdown. Keep each card to one fact or idea. With --overwrite, cards with the same front keep the
person's study progress.

.quiz: a quiz, shown one question at a time, as JSON:
  {"title": "Cells", "questions": [
    {"type": "choice", "prompt": "…", "choices": ["…", "…"], "answer": 0, "explanation": "…"},
    {"type": "truefalse", "prompt": "…", "answer": true},
    {"type": "blank", "prompt": "…", "answer": ["ATP", "adenosine triphosphate"]}
  ]}
A choice's answer is an index from 0, or a list of indexes when several are right. A blank's is the accepted text, or a
list of them; case and spacing are ignored. The title and explanations, shown after answering, are optional. Prompts,
choices and explanations are markdown.

.html: an interactive page, such as an explainer, diagram or practice exercise. Read "smrt guide" first.`,
    options: { overwrite: { type: "boolean" }, append: { type: "boolean" } },
    kind: "change",
    async prepare({ args: [file], options, author, message, stdin }) {
      const extension = path.extname(file).toLowerCase();
      if (![".md", ".cards", ".quiz", ".html"].includes(extension)) throw new Error(`“${file}” must end in .md, .cards, .quiz or .html.`);
      if (options.overwrite && options.append) throw new Error("Use either --overwrite or --append, not both.");
      if (options.append && extension !== ".md" && extension !== ".cards") throw new Error("--append is only for markdown files and decks.");
      const mode: WriteMode = options.overwrite ? "replace" : options.append ? "append" : "create";
      const content = await stdin();
      if (extension === ".md") return (agent) => agent.writeMarkdown(author, file, content, mode, message);
      if (extension === ".html") return (agent) => agent.writeHTML(author, file, content, message, mode === "replace");
      const value = parseJSON(content);
      if (extension === ".quiz") return (agent) => agent.writeQuiz(author, file, value, message, mode === "replace");
      const cards = Array.isArray(value) ? value : (value as { cards?: unknown } | null)?.cards;
      const isCards = isListOf<{ front: string; back: string }>(cards, ["front", "back"]);
      if (!isCards) throw new Error('A deck is a JSON list of cards, like [{"front": "…", "back": "…"}].');
      return (agent) => agent.writeDeck(author, file, cards, mode, message);
    },
  },
  edit: {
    usage: "edit <path.md> [--old <text> --new <text>] -m <message>",
    summary: "Change part of a markdown file",
    help: `The old text must appear exactly once. Without --old and --new, give a JSON list of edits on stdin, made in order, all or none:
  [{"old": "Draft.", "new": "Final."}, {"old": "", "new": "Added to the end."}]
An empty old text adds the new text to the end. Write --old="- text" for text that starts with a dash.`,
    options: { old: { type: "string" }, new: { type: "string" } },
    kind: "change",
    async prepare({ args: [file], options, author, message, stdin }) {
      const { old, new: replacement } = options as { old?: string; new?: string };
      if ((old == null) !== (replacement == null)) throw new Error("Give both --old and --new, or a JSON list of edits on stdin.");
      const edits: unknown = old != null ? [{ old, new: replacement }] : parseJSON(await stdin());
      if (!isListOf<Edit>(edits, ["old", "new"])) throw new Error('Edits are a JSON list, like [{"old": "…", "new": "…"}].');
      return (agent) => agent.editMarkdown(author, file, edits, message);
    },
  },
  "add-note": {
    usage: "add-note <pdf> <page> -m <message>",
    summary: "Add a note from stdin to a PDF page",
    help: "Notes are markdown, shown beside the page. The note goes after any that's already there.",
    kind: "change",
    async prepare({ args: [file, page], author, message, stdin }) {
      const number = positive(page, "The page");
      const note = (await stdin()).trimEnd();
      return (agent) => agent.addNote(author, file, number, note, message);
    },
  },
  highlight: {
    usage: "highlight <pdf> <page> <text> [--color yellow] -m <message>",
    summary: "Highlight text on a PDF page",
    help: `Quote the text exactly as "smrt read" shows it, within one page. Colours: ${HIGHLIGHT_COLORS.join(", ")}.`,
    options: { color: { type: "string" } },
    kind: "change",
    prepare({ args: [file, page, quote], options, author, message }) {
      const number = positive(page, "The page");
      return (agent) => agent.addHighlight(author, file, number, quote, (options.color as string | undefined) ?? "yellow", message);
    },
  },
  mkdir: {
    usage: "mkdir <folder> -m <message>",
    summary: "Create a folder; its parent must exist",
    kind: "change",
    prepare: ({ args: [folder], author, message }) => (agent) => agent.createFolder(author, folder, message),
  },
  rename: {
    usage: "rename <path> <new name> -m <message>",
    summary: "Rename a file or folder in place",
    help: "Give the new name only, not a path. A file keeps its extension, and a PDF's notes and highlights go with it.",
    kind: "change",
    prepare: ({ args: [file, name], author, message }) => (agent) => agent.rename(author, file, name, message),
  },
  move: {
    usage: "move <path> <folder> -m <message>",
    summary: "Move a file or folder into another folder",
    help: `A PDF's notes and highlights go with it. "/" moves a folder to the top of the library.`,
    kind: "change",
    prepare: ({ args: [file, folder], author, message }) => (agent) => agent.move(author, file, folder, message),
  },
  delete: {
    usage: "delete <path> -m <message>",
    summary: "Delete a file or folder, but never PDFs",
    help: `"smrt revert" brings it back.`,
    kind: "change",
    prepare: ({ args: [file], author, message }) => (agent) => agent.trash(author, file, message),
  },
  log: {
    usage: "log [--limit 20]",
    summary: "List recent changes, newest first",
    help: "The person's own changes are by “Smrt”.",
    options: { limit: { type: "string" } },
    kind: "history",
    prepare({ options }) {
      const limit = options.limit == null ? undefined : positive(options.limit as string, "--limit");
      return (agent) => agent.historyLog(limit);
    },
  },
  show: {
    usage: "show <id>",
    summary: "Show what one change did, with text before and after",
    kind: "history",
    prepare: ({ args: [id] }) => (agent) => agent.historyShow(id),
  },
  revert: {
    usage: "revert <id>",
    summary: "Undo one change with a new one",
    help: "It refuses if a file has been edited since. It takes no message.",
    options: { author: { type: "string" } },
    kind: "history",
    prepare: ({ args: [id], author }) => (agent) => agent.historyRevert(author, id),
  },
};

const changeOptions: ParseArgsOptionsConfig = { message: { type: "string", short: "m" }, author: { type: "string" } };

function overview() {
  const rows = [
    ...Object.entries(commands).map(([name, { summary }]) => [name, summary]),
    ["guide", "Explain how to write HTML pages, and visuals in notes"],
    ["help", 'Explain a command and its formats, as in "smrt help write"'],
  ];
  return `Usage: smrt <command>

Smrt is a study app. Its library holds PDFs (with per-page notes and highlights), markdown files (.md), flashcard decks
(.cards), quizzes (.quiz) and HTML pages (.html), in folders.

${rows.map(([name, summary]) => `  ${name.padEnd(13)}${summary}`).join("\n")}

Paths are relative to the library, like "Biology/Cell Structure.pdf". Files always sit inside a folder.
Changes need -m with a short message saying what they do, like "Summarise chapter 3", and are recorded in the history.
Give your name with --author or SMRT_AUTHOR.`;
}

function describe(name: string) {
  const { usage, summary, help } = command(name);
  return `Usage: smrt ${usage}\n\n${summary}.${help ? `\n\n${help}` : ""}`;
}

function command(name: string) {
  if (!Object.hasOwn(commands, name)) throw new Error(`There's no command “${name}”. Run "smrt help" for the list.`);
  return commands[name];
}

function positive(value: string, what: string) {
  if (!/^[1-9]\d{0,8}$/.test(value)) throw new Error(`${what} must be a whole number from 1, not “${value}”.`);
  return Number(value);
}

function pageRange(pages?: string): { first?: number; last?: number } {
  if (pages == null) return {};
  const range = /^([1-9]\d{0,8})(-([1-9]\d{0,8})?)?$/.exec(pages.trim());
  const first = Number(range?.[1]);
  const last = !range?.[2] ? first : range[3] ? Number(range[3]) : undefined;
  if (!range || (last != null && last < first)) throw new Error(`--pages takes 3, 3-10 or 3-, not “${pages}”.`);
  return { first, last };
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`The JSON on stdin couldn't be read: ${(error as Error).message}`);
  }
}

function isListOf<T>(value: unknown, keys: string[]): value is T[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => keys.every((key) => typeof item?.[key] === "string"));
}

async function readStdin() {
  const text = process.stdin.isTTY ? "" : await readAll(process.stdin);
  if (!text.trim()) throw new Error("Nothing came in on stdin; pipe the content in.");
  return text;
}

async function run([name, ...rest]: string[]) {
  if (!name || name === "--help" || name === "-h") return overview();
  if (name === "help") return rest.length && rest[0] !== "help" ? (rest[0] === "guide" ? htmlGuide : describe(rest[0])) : overview();
  if (name === "guide") return htmlGuide;
  const { usage, options, kind, prepare } = command(name);
  const parsed = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { help: { type: "boolean", short: "h" }, ...options, ...(kind === "change" && changeOptions) },
  });
  const { positionals } = parsed;
  const values: Input["options"] = parsed.values;
  if (values.help) return describe(name);
  const expected = usage.split(/ \[| -/)[0].match(/<[^>]+>/g)?.length ?? 0;
  if (positionals.length !== expected) throw new Error(`Usage: smrt ${usage}\nPut quotes around anything with spaces.`);
  const message = String(values.message ?? "");
  if (kind === "change" && !message.trim()) throw new Error("Say what the change does with -m; it's shown in the history.");
  const author = String(values.author || process.env.SMRT_AUTHOR || "").replace(/[<>\s]+/g, " ").trim() || "Agent";
  const action = await prepare({ args: positionals, options: values, author, message, stdin: readStdin });
  const data = userData();
  const act = () => action(createAgent(path.join(data, "Library"), path.join(data, "History.git")));
  return kind === "read" ? act() : withLock(path.join(data, "History.lock"), act);
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
});

run(process.argv.slice(2)).then(
  (output) => process.stdout.write(output.endsWith("\n") ? output : `${output}\n`),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  },
);
