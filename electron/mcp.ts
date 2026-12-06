// An MCP server that lets agents such as Claude read and change the library over stdio. It runs without the app,
// through the app's own binary with ELECTRON_RUN_AS_NODE=1 (or with Node), so it can't use Electron's APIs.
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import htmlGuide from "../docs/html-pages.md";
import { createAgent, HIGHLIGHT_COLORS } from "./agent.ts";

// stdout carries the protocol, so anything a library logs goes to stderr instead.
console.log = console.info = console.warn = console.error;

/** Where Electron keeps Smrt's data, as `app.getPath("userData")` gives it in main.ts. */
function userData() {
  if (process.env.SMRT_USER_DATA) return path.resolve(process.env.SMRT_USER_DATA);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Smrt");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Smrt");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "Smrt");
}

const agent = createAgent(path.join(userData(), "Library"), path.join(userData(), "History.git"));

const server = new McpServer(
  { name: "smrt", version: "1.0.0" },
  {
    instructions: `Smrt is a study app. Its library holds PDFs (with per-page notes and highlights), markdown files (.md), flashcard decks (.cards), quizzes (.quiz) and HTML pages (.html), in folders.

Paths are relative to the library, with forward slashes, like "Biology/Cell Structure.pdf". Files always sit inside a folder. Start with list_library.

PDFs can be read, renamed and moved, and given notes and highlights, but never changed or deleted.

Every change takes a short \`message\` saying what it does, like a commit message, and is recorded in the library's history. history_log lists changes and history_revert undoes one. Smrt shows changes to open files as they happen.`,
  },
);

const author = () => server.server.getClientVersion()?.name ?? "Agent";
const message = z.string().describe('What the change does, for the history, like "Summarise chapter 3 of Cell Biology".');
const overwrite = z.boolean().optional().describe("Replace the file if it already exists. Defaults to false.");
const text = (text: string) => ({ content: [{ type: "text" as const, text }] });
const readOnly = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

server.registerTool(
  "list_library",
  { title: "List Library", description: "Lists every folder and file in the library.", inputSchema: {}, annotations: readOnly },
  async () => text(agent.listLibrary()),
);

server.registerTool(
  "read_pdf",
  {
    title: "Read PDF",
    description: `Reads a PDF's text, page by page, ${30} pages at a time unless a range is given. Page numbers are 1-based.`,
    inputSchema: {
      path: z.string(),
      first_page: z.number().int().min(1).optional(),
      last_page: z.number().int().min(1).optional(),
    },
    annotations: readOnly,
  },
  async ({ path, first_page, last_page }) => text(await agent.readPDF(path, first_page, last_page)),
);

server.registerTool(
  "read_pdf_annotations",
  {
    title: "Read PDF Notes and Highlights",
    description: "Reads the person's notes on a PDF's pages, the text they highlighted, and text boxes they placed on pages.",
    inputSchema: { path: z.string() },
    annotations: readOnly,
  },
  async ({ path }) => text(await agent.readAnnotations(path)),
);

server.registerTool(
  "read_file",
  {
    title: "Read File",
    description: "Reads a markdown file, flashcard deck (JSON), quiz (JSON) or HTML page as text.",
    inputSchema: { path: z.string() },
    annotations: readOnly,
  },
  async ({ path }) => text(agent.readFile(path)),
);

server.registerTool(
  "search",
  {
    title: "Search Library",
    description: "Finds text in file names, markdown, decks, quizzes, HTML pages, notes and, unless include_pdfs is false, the text of PDFs.",
    inputSchema: { query: z.string(), include_pdfs: z.boolean().optional() },
    annotations: readOnly,
  },
  async ({ query, include_pdfs }) => text(await agent.search(query, include_pdfs ?? true)),
);

server.registerTool(
  "write_markdown",
  {
    title: "Write Markdown",
    description: `Creates a markdown file, or replaces one with overwrite. Smrt's editor shows GitHub-flavoured markdown: headings, lists, task lists, tables, code blocks, quotes, callouts ("> [!NOTE]", TIP, IMPORTANT, WARNING, CAUTION) and toggles (<details><summary>Title</summary>…</details>). Colour text with <span data-color="red">…</span> and its background with data-bg, using gray, brown, orange, yellow, green, blue, purple, pink or red. For diagrams, charts and interactive visuals, put HTML in a fenced block marked "html live" (\`\`\`html live), which Smrt runs in place; read html_page_guide first. Link to other library files with relative links, like [Chapter 1](../Biology/Cells.pdf).`,
    inputSchema: { path: z.string().describe('Ends in .md, like "Biology/Summary.md".'), content: z.string(), message, overwrite },
    annotations: writes,
  },
  async ({ path, content, message, overwrite }) => text(await agent.writeMarkdown(author(), path, content, message, overwrite)),
);

server.registerTool(
  "edit_markdown",
  {
    title: "Edit Markdown",
    description: "Changes part of a markdown file. Each old_text must appear exactly once; an empty old_text appends new_text to the end.",
    inputSchema: {
      path: z.string(),
      edits: z.array(z.object({ old_text: z.string(), new_text: z.string() })).min(1),
      message,
    },
    annotations: writes,
  },
  async ({ path, edits, message }) => text(await agent.editMarkdown(author(), path, edits, message)),
);

server.registerTool(
  "write_deck",
  {
    title: "Write Flashcard Deck",
    description: "Creates a flashcard deck, adds cards to one, or replaces its cards. Both sides are markdown. Keep each card to one fact or idea. Replaced cards with the same front keep the person's study progress.",
    inputSchema: {
      path: z.string().describe('Ends in .cards, like "Biology/Cells.cards".'),
      cards: z.array(z.object({ front: z.string(), back: z.string() })).min(1),
      mode: z.enum(["create", "append", "replace"]).describe("create fails if the deck exists."),
      message,
    },
    annotations: writes,
  },
  async ({ path, cards, mode, message }) => text(await agent.writeDeck(author(), path, cards, mode, message)),
);

server.registerTool(
  "write_quiz",
  {
    title: "Write Quiz",
    description: `Creates a quiz, shown one question at a time. Questions are one of:
- {"type": "choice", "prompt", "choices": [at least 2], "answer": index, or a list of indexes when several are right}
- {"type": "truefalse", "prompt", "answer": true or false}
- {"type": "blank", "prompt", "answer": accepted text, or a list of accepted texts; case and spacing are ignored}
Each may have an "explanation", shown after answering. Prompts, choices and explanations are markdown.`,
    inputSchema: {
      path: z.string().describe('Ends in .quiz, like "Biology/Cells.quiz".'),
      quiz: z.object({ title: z.string().optional(), questions: z.array(z.record(z.string(), z.unknown())).min(1) }),
      message,
      overwrite,
    },
    annotations: writes,
  },
  async ({ path, quiz, message, overwrite }) => text(await agent.writeQuiz(author(), path, quiz, message, overwrite)),
);

server.registerTool(
  "html_page_guide",
  {
    title: "HTML Page Guide",
    description: "How to write HTML pages, and visuals in notes, that look native in Smrt. Read it before write_html_page or writing an html live block.",
    inputSchema: {},
    annotations: readOnly,
  },
  async () => text(htmlGuide),
);

server.registerTool(
  "write_html_page",
  {
    title: "Write HTML Page",
    description: "Creates an interactive HTML page, such as an explainer, diagram or practice exercise, or replaces one with overwrite. Read html_page_guide first.",
    inputSchema: { path: z.string().describe('Ends in .html, like "Biology/How Cells Divide.html".'), html: z.string(), message, overwrite },
    annotations: writes,
  },
  async ({ path, html, message, overwrite }) => text(await agent.writeHTML(author(), path, html, message, overwrite)),
);

server.registerTool(
  "add_pdf_note",
  {
    title: "Add Note to PDF Page",
    description: "Adds a note to a PDF page, shown in the notes beside the page; it's added after any note already there. Notes are markdown.",
    inputSchema: { path: z.string(), page: z.number().int().min(1), text: z.string(), message },
    annotations: writes,
  },
  async ({ path, page, text: note, message }) => text(await agent.addNote(author(), path, page, note, message)),
);

server.registerTool(
  "add_highlight",
  {
    title: "Highlight Text in PDF",
    description: "Highlights text on a PDF page. Quote the text exactly as read_pdf shows it, within one page.",
    inputSchema: {
      path: z.string(),
      page: z.number().int().min(1),
      text: z.string(),
      color: z.enum(HIGHLIGHT_COLORS).optional().describe("Defaults to yellow."),
      message,
    },
    annotations: writes,
  },
  async ({ path, page, text: quote, color, message }) =>
    text(await agent.addHighlight(author(), path, page, quote, color ?? "yellow", message)),
);

server.registerTool(
  "create_folder",
  {
    title: "Create Folder",
    description: "Creates a folder; its parent must exist.",
    inputSchema: { path: z.string().describe('Like "Biology/Summaries".'), message },
    annotations: writes,
  },
  async ({ path, message }) => text(await agent.createFolder(author(), path, message)),
);

server.registerTool(
  "rename",
  {
    title: "Rename",
    description: "Renames a file or folder in place. A file keeps its extension, and a PDF's notes and highlights go with it.",
    inputSchema: { path: z.string(), new_name: z.string().describe("The name only, not a path."), message },
    annotations: writes,
  },
  async ({ path, new_name, message }) => text(await agent.rename(author(), path, new_name, message)),
);

server.registerTool(
  "move",
  {
    title: "Move",
    description: "Moves a file or folder into another folder. A PDF's notes and highlights go with it. An empty to_folder moves a folder to the top of the library.",
    inputSchema: { path: z.string(), to_folder: z.string(), message },
    annotations: writes,
  },
  async ({ path, to_folder, message }) => text(await agent.move(author(), path, to_folder, message)),
);

server.registerTool(
  "delete",
  {
    title: "Delete",
    description: "Deletes a markdown file, deck, quiz, HTML page or a folder without PDFs. PDFs can't be deleted. history_revert brings it back.",
    inputSchema: { path: z.string(), message },
    annotations: { ...writes, destructiveHint: true },
  },
  async ({ path, message }) => text(await agent.trash(author(), path, message)),
);

server.registerTool(
  "history_log",
  {
    title: "History",
    description: "Lists recent changes to the library, newest first, by agents and by the person (as “Smrt”).",
    inputSchema: { limit: z.number().int().min(1).max(200).optional() },
    annotations: readOnly,
  },
  async ({ limit }) => text(await agent.historyLog(limit)),
);

server.registerTool(
  "history_show",
  {
    title: "Show Change",
    description: "Shows what one change in the history did, with files' text before and after.",
    inputSchema: { id: z.string().describe("The id history_log shows.") },
    annotations: readOnly,
  },
  async ({ id }) => text(await agent.historyShow(id)),
);

server.registerTool(
  "history_revert",
  {
    title: "Revert Change",
    description: "Undoes one change from the history with a new change. It refuses if a file has been edited since.",
    inputSchema: { id: z.string().describe("The id history_log shows.") },
    annotations: { ...writes, destructiveHint: true },
  },
  async ({ id }) => text(await agent.historyRevert(author(), id)),
);

server.connect(new StdioServerTransport()).catch((error) => {
  console.error(error);
  process.exit(1);
});
