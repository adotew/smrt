import fs from "node:fs";
import type { Rect } from "./library.ts";

/** A run of text on a page, with its box as fractions of the page as Smrt shows it. */
interface Run {
  text: string;
  rect: Rect;
}

type PDFDocumentProxy = import("pdfjs-dist").PDFDocumentProxy;

// pdfjs is an ES module, and loading it is slow, so it's loaded on first use.
let pdfjs: Promise<typeof import("pdfjs-dist")> | null = null;
const loadPDFjs = () => (pdfjs ??= import("pdfjs-dist/legacy/build/pdf.mjs") as Promise<typeof import("pdfjs-dist")>);

/** Opened documents by path, kept while the file's size and modification time stay the same. */
const opened = new Map<string, { size: number; mtimeMs: number; doc: Promise<PDFDocumentProxy> }>();

async function open(file: string) {
  const stat = fs.statSync(file);
  const known = opened.get(file);
  if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.doc;
  const doc = loadPDFjs().then(({ getDocument }) =>
    // Errors only: pdfjs logs warnings, such as about missing fonts, which text extraction doesn't need, to stdout.
    getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise,
  );
  // A few documents at most; each holds its parsed pages.
  if (opened.size >= 8) {
    const [oldest] = opened.keys();
    opened.get(oldest)!.doc.then((d) => d.loadingTask.destroy()).catch(() => {});
    opened.delete(oldest);
  }
  opened.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, doc });
  doc.catch(() => opened.delete(file));
  try {
    return await doc;
  } catch {
    throw new Error("This file could not be opened as a PDF.");
  }
}

export async function pageCount(file: string) {
  return (await open(file)).numPages;
}

async function runs(file: string, page: number): Promise<Run[]> {
  const doc = await open(file);
  if (!Number.isInteger(page) || page < 1 || page > doc.numPages) throw new Error(`Page ${page} doesn't exist.`);
  const pdfPage = await doc.getPage(page);
  const viewport = pdfPage.getViewport({ scale: 1 });
  const content = await pdfPage.getTextContent();
  const found: Run[] = [];
  for (const item of content.items) {
    if (!("str" in item) || !item.str) continue;
    const [x, y] = [item.transform[4], item.transform[5]];
    const [a, b, c, d, e, f] = viewport.transform;
    const point = (px: number, py: number) => [a * px + c * py + e, b * px + d * py + f];
    const [[x1, y1], [x2, y2]] = [point(x, y), point(x + item.width, y + item.height)];
    const [left, top] = [Math.min(x1, x2) / viewport.width, Math.min(y1, y2) / viewport.height];
    const [right, bottom] = [Math.max(x1, x2) / viewport.width, Math.max(y1, y2) / viewport.height];
    found.push({ text: item.str + (item.hasEOL ? "\n" : ""), rect: [left, top, right - left, bottom - top] });
  }
  return found;
}

/** The text of a page, with line breaks where the PDF has them. */
export async function pageText(file: string, page: number) {
  let text = "";
  let previous: Run | null = null;
  for (const run of await runs(file, page)) {
    // Some PDFs mark no line ends, so a run that starts on a new line starts a new line of text.
    if (previous && !previous.text.endsWith("\n") && Math.abs(run.rect[1] - previous.rect[1]) > previous.rect[3] / 2) text += "\n";
    text += run.text;
    previous = run;
  }
  return text.replace(/[ \t]+\n/g, "\n").trim();
}

/** The text under a highlight's rects: the characters of each run whose centre lies inside one, taking them as equally wide. */
export async function textInRects(file: string, page: number, rects: Rect[]) {
  const parts: string[] = [];
  for (const run of await runs(file, page)) {
    const [x, y, w, h] = run.rect;
    const text = run.text.replace(/\n$/, "");
    const cy = y + h / 2;
    const chars = [...text].filter((_, i) => {
      const cx = x + (w * (i + 0.5)) / text.length;
      return rects.some(([rx, ry, rw, rh]) => cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh);
    });
    if (chars.length) parts.push(chars.join(""));
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/**
 * Rects covering the first occurrence of `phrase` on a page, one per run it spans, or null when it isn't there.
 * Within a run, character widths are taken as equal, which is close enough for a highlight.
 */
export async function findText(file: string, page: number, phrase: string): Promise<Rect[] | null> {
  const pageRuns = await runs(file, page);
  // Runs are joined with a space where the PDF leaves none, so words across lines still match.
  let joined = "";
  const spans: { start: number; end: number; run: Run }[] = [];
  for (const run of pageRuns) {
    const text = normalize(run.text.replace(/\n$/, ""));
    if (joined && !joined.endsWith(" ") && !text.startsWith(" ")) joined += " ";
    spans.push({ start: joined.length, end: joined.length + text.length, run });
    joined += text;
  }
  const target = normalize(phrase).trim();
  if (!target) return null;
  const at = joined.indexOf(target);
  if (at === -1) return null;
  const end = at + target.length;
  const rects: Rect[] = [];
  for (const { start, end: runEnd, run } of spans) {
    if (runEnd <= at || start >= end) continue;
    const length = runEnd - start || 1;
    const [x, y, w, h] = run.rect;
    const from = (Math.max(at, start) - start) / length;
    const to = (Math.min(end, runEnd) - start) / length;
    rects.push([x + w * from, y, w * (to - from), h]);
  }
  return rects;
}
