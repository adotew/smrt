import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ease, grow } from "../lib/transitions.ts";
import type { PageViewport, PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { Annotations, Notes, PageEdit, PageImage, PageNote, Rect, Versions } from "../../server/library/library.ts";
import { contextMenu, type MenuItem } from "../components/ContextMenu.tsx";
import FindBar from "../components/FindBar.tsx";
import { Scrollbars } from "../components/Scrollbars.tsx";
import TextFormatBar, { TEXT_COLORS, TEXT_SIZES, TEXT_STYLES } from "../components/TextFormatBar.tsx";
import { findMatches, matchRange, pageText, type Match, type PageText } from "../lib/find.ts";
import { useFileChange } from "../lib/library.ts";
import { linkLabel } from "../lib/links.ts";
import { createSaver, type Saver } from "../lib/saver.ts";
import { annotationsRevision, notesRevision } from "../../server/library/revision.ts";
import { pickImage, shrinkImage } from "../lib/image.ts";
import { openPDF, pdfjs } from "../lib/pdf.ts";

interface Sheet {
  pdfPage: PDFPageProxy;
  element: HTMLElement | null;
  drawnScale: number;
  visible: boolean;
  task: RenderTask | null;
  textDivs: HTMLElement[] | null;
}
interface Step {
  notes: Notes;
  annotations: Annotations;
  key?: string;
  at?: number;
  pdf?: Versions;
}

export interface ReaderHandle {
  flush: () => Promise<void>;
  zoom: (next: number | null) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  undo: () => void;
  redo: () => void;
  insertImage: () => void;
  find: () => void;
  findStep: (step: 1 | -1) => void;
  highlight: () => void;
  page: () => { current: number; count: number };
  goToPage: (page: number) => void;
}

const api = window.smrt;
const NOTES_WIDTH = 280;
const PAGE_GAP = 12;
const NOTE_SIZE = [180, 90] as const;
const COLORS = ["yellow", "orange", "red", "pink", "purple", "blue", "green"];

const PAGE_EDITS: Record<string, (page: number) => PageEdit> = {
  insertBlank: (page) => ({ action: "insertBlank", page }),
  duplicate: (page) => ({ action: "duplicate", page }),
  rotateLeft: (page) => ({ action: "rotate", page, rotate: -90 }),
  rotateRight: (page) => ({ action: "rotate", page, rotate: 90 }),
  delete: (page) => ({ action: "delete", page }),
};

function debounce(fn: (pdf: string) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: string | null = null;
  const cancel = () => {
    clearTimeout(timer);
    pending = null;
  };
  const flush = (pdf: string) => {
    clearTimeout(timer);
    if (pending !== pdf) return;
    pending = null;
    fn(pdf);
  };
  const debounced = (pdf: string) => {
    clearTimeout(timer);
    pending = pdf;
    timer = setTimeout(() => flush(pdf), ms);
  };
  return Object.assign(debounced, { flush, cancel });
}

function digest(bytes: Uint8Array) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  return `${bytes.length}-${hash >>> 0}`;
}

function highlightNamed(name: string) {
  let highlight = CSS.highlights.get(name);
  if (!highlight) CSS.highlights.set(name, (highlight = new Highlight()));
  return highlight;
}

function mergeLines(rects: Rect[]) {
  const lines: Rect[] = [];
  for (const [x, y, w, h] of rects.toSorted((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const line = lines.find((l) => Math.abs(l[1] - y) < l[3] / 2 && x <= l[0] + l[2] + 0.01);
    if (!line) {
      lines.push([x, y, w, h]);
      continue;
    }
    const right = Math.max(line[0] + line[2], x + w);
    const bottom = Math.max(line[1] + line[3], y + h);
    line[0] = Math.min(line[0], x);
    line[1] = Math.min(line[1], y);
    line[2] = right - line[0];
    line[3] = bottom - line[1];
  }
  return lines.map((line) => line.map((v) => Math.round(v * 1e4) / 1e4) as Rect);
}

interface Props {
  ref?: Ref<ReaderHandle>;
  path: string;
  active?: boolean;
  showingNotes: boolean;
  showingPageCount?: boolean;
  placingNote?: boolean;
  readOnly?: boolean;
  onPlacingNoteChange?: (placing: boolean) => void;
  onEditingTextChange?: (editing: boolean) => void;
  onerror: (error: unknown) => void;
}

export default function Reader(props: Props) {
  const { ref, path, showingNotes, showingPageCount = false, placingNote = false, readOnly = false } = props;
  const latest = useRef(props);
  latest.current = props;
  const onerror = (error: unknown) => latest.current.onerror(error);
  const [, update] = useReducer((n: number) => n + 1, 0);
  const container = useRef<HTMLDivElement>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const [s] = useState(() => ({
    doc: null as PDFDocumentProxy | null,
    pages: [] as PageViewport[],
    scale: null as number | null,
    savedScale: undefined as number | undefined,
    notes: null as Notes | null,
    annotations: null as Annotations | null,
    picker: null as { x: number; y: number } | null,
    editingNote: null as string | null,
    selectedImage: null as string | null,
    pickingColor: false,
    undoStack: [] as Step[],
    redoStack: [] as Step[],
    containerWidth: 0,
    rows: [] as (HTMLElement | null)[],
    sheets: [] as Sheet[],
    currentPage: 0,
    anchor: null as { page: number; offset: number } | null,
    laidOut: 0,
    editingPages: false,
    savers: null as { pdf: string; notes: Saver<Notes>; annotations: Saver<Annotations> } | null,
    contents: "",
    texts: [] as Promise<PageText>[],
    find: null as { query: string; texts: PageText[]; matches: Match[]; current: number } | null,
    searches: 0,
    findRanges: [] as Range[],
    revealing: false,
  }));
  const findInput = useRef<HTMLInputElement>(null);

  const withNotes = () => latest.current.showingNotes && s.notes != null;
  const fit = () =>
    s.pages.length === 0
      ? 1
      : Math.max(
          0.1,
          (s.containerWidth - (withNotes() ? NOTES_WIDTH + PAGE_GAP : 0) - PAGE_GAP * 2) /
            Math.max(...s.pages.map((page) => page.width)),
        );
  const effective = () => s.scale ?? fit();

  const [observer] = useState(
    () =>
      new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const sheet = s.sheets[Number((entry.target as HTMLElement).dataset.index)];
            if (!sheet) continue;
            sheet.visible = entry.isIntersecting;
            if (sheet.visible) {
              draw(sheet);
            } else {
              sheet.task?.cancel();
              sheet.task = null;
              sheet.drawnScale = 0;
              sheet.textDivs = null;
              sheet.element?.replaceChildren();
            }
          }
        },
        { rootMargin: "100% 0px" },
      ),
  );

  function saversFor(pdf: string) {
    if (s.savers?.pdf === pdf) return s.savers;
    const name = linkLabel(pdf);
    const show = (change: () => void) => {
      if (pdf !== latest.current.path || !s.notes || !s.annotations) return;
      record();
      s.editingNote = null;
      change();
      update();
    };
    s.savers = {
      pdf,
      notes: createSaver<Notes>({
        name: `${name} (Notes)`,
        current: () => structuredClone(s.notes),
        write: (notes, base) => api.saveNotes(pdf, notes, base),
        read: () => api.readNotes(pdf),
        show: (notes) => show(() => (s.notes = notes)),
        onerror,
        revision: notesRevision,
      }),
      annotations: createSaver<Annotations>({
        name: `${name} (Highlights)`,
        current: () => structuredClone(s.annotations),
        write: (annotations, base) => api.saveAnnotations(pdf, annotations, base),
        read: () => api.readAnnotations(pdf),
        show: (annotations) => show(() => (s.annotations = annotations)),
        onerror,
        revision: annotationsRevision,
      }),
    };
    return s.savers;
  }

  function writePosition(pdf: string) {
    const position = { page: s.currentPage, scale: latest.current.readOnly ? s.savedScale : (s.scale ?? undefined) };
    saving.current = saving.current.then(() => api.savePosition(pdf, position)).catch(() => {});
  }

  const saveTyped = () => saversFor(latest.current.path).annotations.save(300);
  const saveNotes = () => saversFor(latest.current.path).notes.save(300);
  const [savePosition] = useState(() => debounce(writePosition, 400));

  async function flush() {
    savePosition.flush(latest.current.path);
    await Promise.all([s.savers?.notes.flush(), s.savers?.annotations.flush(), saving.current]);
  }

  useEffect(() => {
    load(path);
    return () => {
      close(path);
      s.undoStack = [];
      s.redoStack = [];
    };
  }, [path]);

  useEffect(() => {
    const element = container.current!;
    const resize = new ResizeObserver(() => {
      s.containerWidth = element.clientWidth;
      update();
    });
    resize.observe(element);
    element.addEventListener("wheel", onwheel, { passive: false });
    const stopPinching = followPinches(element);
    const onbeforeunload = () => savePosition.flush(latest.current.path);
    window.addEventListener("keydown", onkeydown);
    window.addEventListener("beforeunload", onbeforeunload);
    return () => {
      clearTimeout(redrawTimer.current);
      resize.disconnect();
      observer.disconnect();
      element.removeEventListener("wheel", onwheel);
      stopPinching();
      window.removeEventListener("keydown", onkeydown);
      window.removeEventListener("beforeunload", onbeforeunload);
    };
  }, []);

  async function load(pdf: string) {
    try {
      let opened;
      const bytes = await api.readPDF(pdf);
      const contents = digest(bytes);
      try {
        opened = await openPDF(bytes);
      } catch {
        throw new Error("This file could not be opened as a PDF.");
      }
      if (pdf !== latest.current.path) return opened.loadingTask.destroy();
      const [pdfPages, position] = await Promise.all([
        Promise.all(Array.from({ length: opened.numPages }, (_, i) => opened.getPage(i + 1))),
        api.readPosition(pdf),
      ]);
      if (pdf !== latest.current.path) return opened.loadingTask.destroy();
      s.doc = opened;
      s.contents = contents;
      s.sheets = pdfPages.map((pdfPage) => ({ pdfPage, element: null, drawnScale: 0, visible: false, task: null, textDivs: null }));
      s.savedScale = position?.scale;
      s.scale = readOnly ? null : (position?.scale ?? null);
      s.currentPage = Math.min(position?.page ?? 0, pdfPages.length - 1);
      s.anchor = { page: s.currentPage, offset: 0 };
      s.pages = pdfPages.map((page) => page.getViewport({ scale: 1 }));
      update();
      const [notes, annotations] = await Promise.all([api.readNotes(pdf), api.readAnnotations(pdf)]);
      if (pdf !== latest.current.path || s.doc !== opened) return;
      const savers = saversFor(pdf);
      savers.notes.loaded(notes);
      savers.annotations.loaded(annotations);
      s.notes = notes;
      s.annotations = annotations;
      update();
    } catch (error) {
      onerror(error);
    }
  }

  async function reloadSidecars(pdf: string) {
    const savers = s.savers;
    if (savers?.pdf !== pdf) return;
    await Promise.all([savers.notes.idle(), savers.annotations.idle()]);
    if (s.savers !== savers || !s.notes || !s.annotations) return;
    if (s.editingNote || s.editingPages) {
      setTimeout(() => reloadSidecars(pdf), 1000);
      return;
    }
    const edits = () => savers.notes.edits() + savers.annotations.edits();
    const before = edits();
    const loaded = await Promise.all([api.readNotes(pdf), api.readAnnotations(pdf)]).catch(() => null);
    if (!loaded || s.savers !== savers || !s.notes || !s.annotations) return;
    if (s.editingNote || s.editingPages || edits() !== before) return void setTimeout(() => reloadSidecars(pdf), 1000);
    const [notes, annotations] = loaded;
    savers.notes.loaded(notes);
    savers.annotations.loaded(annotations);
    if (notesRevision(notes) === notesRevision(s.notes) && annotationsRevision(annotations) === annotationsRevision(s.annotations)) return;
    record();
    s.notes = notes;
    s.annotations = annotations;
    update();
  }

  useFileChange([path.replace(/\.pdf$/i, ".notes.json"), path.replace(/\.pdf$/i, ".annotations.json")], () => reloadSidecars(path));

  useFileChange([path], async () => {
    const pdf = path;
    if (!s.doc || s.editingPages) return;
    const contents = await api.readPDF(pdf).then(digest).catch(() => null);
    if (!contents || contents === s.contents || pdf !== latest.current.path || !s.doc || s.editingPages) return;
    s.undoStack = [];
    s.redoStack = [];
    await changePDF(async () => {});
  });

  function close(pdf: string) {
    s.savers?.notes.close();
    s.savers?.annotations.close();
    s.savers = null;
    savePosition.flush(pdf);
    clearTimeout(redrawTimer.current);
    observer.disconnect();
    for (const sheet of s.sheets) sheet.task?.cancel();
    s.doc?.loadingTask.destroy();
    Object.assign(s, {
      doc: null,
      sheets: [],
      rows: [],
      pages: [],
      notes: null,
      annotations: null,
      picker: null,
      editingNote: null,
      pickingColor: false,
      selectedImage: null,
      scale: null,
      texts: [],
      find: null,
    });
    paintFind();
    update();
  }

  const scale = effective();
  if (scale !== s.laidOut) captureAnchor();
  useLayoutEffect(() => {
    s.laidOut = scale;
    s.sheets.forEach((sheet, index) => {
      const element = s.rows[index]?.querySelector<HTMLElement>(".render");
      if (!element || sheet.element === element) return;
      sheet.element = element;
      element.dataset.index = String(index);
      observer.observe(element);
    });
    restoreAnchor();
  });

  function captureAnchor() {
    const row = s.rows[s.currentPage];
    const scroller = container.current;
    if (row && scroller && !s.anchor) s.anchor = { page: s.currentPage, offset: (scroller.scrollTop - row.offsetTop) / row.offsetHeight };
  }

  function restoreAnchor() {
    const row = s.anchor && s.rows[s.anchor.page];
    if (!s.anchor || !row) return;
    container.current!.scrollTop = row.offsetTop + s.anchor.offset * row.offsetHeight;
    s.anchor = null;
    scheduleRedraw();
  }

  const redrawTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function scheduleRedraw() {
    clearTimeout(redrawTimer.current);
    redrawTimer.current = setTimeout(() => s.sheets.filter((sheet) => sheet.visible).forEach(draw), 250);
  }

  async function draw(sheet: Sheet) {
    const scale = effective();
    if (!sheet.visible || sheet.drawnScale === scale || !sheet.element) return;
    sheet.drawnScale = scale;
    sheet.task?.cancel();
    const viewport = sheet.pdfPage.getViewport({ scale });
    const screen = window.devicePixelRatio || 1;
    const ratio = navigator.maxTouchPoints ? Math.min(screen, Math.sqrt(16e6 / (viewport.width * viewport.height))) : screen;
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    const task = (sheet.task = sheet.pdfPage.render({
      canvas,
      canvasContext: canvas.getContext("2d")!,
      viewport,
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    }));
    try {
      await task.promise;
    } catch (error) {
      if (error instanceof pdfjs.RenderingCancelledException) return;
      throw error;
    } finally {
      if (sheet.task === task) sheet.task = null;
    }
    if (!sheet.visible || sheet.drawnScale !== scale || !sheet.element) return;
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    sheet.element.style.setProperty("--total-scale-factor", String(scale));
    sheet.element.replaceChildren(canvas, textLayer);
    sheet.textDivs = null;
    const layer = new pdfjs.TextLayer({ textContentSource: sheet.pdfPage.streamTextContent(), container: textLayer, viewport });
    await layer.render().catch(() => {});
    if (!textLayer.isConnected) return;
    sheet.textDivs = layer.textDivs;
    paintFind();
  }

  function pageTextOf(index: number) {
    return (s.texts[index] ??= s.sheets[index].pdfPage.getTextContent().then((content) => pageText(content.items)));
  }

  function openFind() {
    if (!s.doc) return;
    s.find ??= { query: "", texts: [], matches: [], current: 0 };
    flushSync(update);
    findInput.current?.select();
  }

  function closeFind() {
    s.find = null;
    s.searches++;
    paintFind();
    update();
  }

  async function search(query: string) {
    if (!s.find) return;
    s.find.query = query;
    update();
    const search = ++s.searches;
    const doc = s.doc;
    let texts;
    try {
      texts = await Promise.all(s.sheets.map((_, index) => pageTextOf(index)));
    } catch (error) {
      return onerror(error);
    }
    if (search !== s.searches || !s.find || s.doc !== doc) return;
    const matches = findMatches(texts, query);
    const current = Math.max(0, matches.findIndex((match) => match.page >= s.currentPage));
    Object.assign(s.find, { texts, matches, current });
    revealMatch();
  }

  function goToPage(page: number) {
    const row = s.rows[Math.min(s.pages.length, Math.max(1, Math.round(page))) - 1];
    if (row) container.current!.scrollTop = row.offsetTop;
  }

  function stepFind(step: 1 | -1) {
    const find = s.find;
    if (!find?.matches.length) return;
    find.current = (find.current + step + find.matches.length) % find.matches.length;
    revealMatch();
  }

  function revealMatch() {
    const match = s.find?.matches[s.find.current];
    s.revealing = match != null;
    const row = match && !s.sheets[match.page]?.textDivs && s.rows[match.page];
    if (row) container.current!.scrollTop = row.offsetTop;
    paintFind();
    update();
  }

  function paintFind() {
    const all = highlightNamed("find");
    const current = highlightNamed("find-current");
    for (const range of s.findRanges) {
      all.delete(range);
      current.delete(range);
    }
    s.findRanges = [];
    const find = s.find;
    if (!find) return;
    find.matches.forEach((match, index) => {
      const spans = s.sheets[match.page]?.textDivs;
      const range = spans && matchRange(find.texts[match.page], spans, match);
      if (!range) return;
      s.findRanges.push(range);
      if (index !== find.current) return void all.add(range);
      current.add(range);
      if (s.revealing) {
        s.revealing = false;
        scrollToRange(range);
      }
    });
  }

  function scrollToRange(range: Range) {
    const scroller = container.current!;
    const box = range.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (box.top < view.top + 56 || box.bottom > view.bottom - 64) scroller.scrollTop += box.top - view.top - view.height / 3;
    if (box.left < view.left || box.right > view.right) scroller.scrollLeft += box.left - view.left - view.width / 3;
  }

  const pageCount = useRef<HTMLDivElement>(null);
  const pageCountText = () => `${s.currentPage + 1} of ${s.pages.length}`;
  useLayoutEffect(() => {
    if (pageCount.current) pageCount.current.textContent = pageCountText();
  });

  function onscroll() {
    const scroller = container.current!;
    if (s.picker) {
      s.picker = null;
      update();
    }
    const top = scroller.scrollTop + 1;
    const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
    const index = atEnd ? s.pages.length - 1 : s.rows.findIndex((row) => row && row.offsetTop + row.offsetHeight > top);
    if (index >= 0 && index !== s.currentPage) {
      s.currentPage = index;
      if (pageCount.current) pageCount.current.textContent = pageCountText();
      if (latest.current.path) savePosition(latest.current.path);
    }
  }

  function onwheel(event: WheelEvent) {
    if (!event.ctrlKey) return;
    event.preventDefault();
    zoom(effective() * Math.exp(-event.deltaY * 0.01));
  }

  function followPinches(element: HTMLElement) {
    let start: { scale: number; x: number; y: number; distance: number } | null = null;
    const begin = (clientX: number, clientY: number, distance: number) => {
      const box = element.getBoundingClientRect();
      const scale = effective();
      start = { scale, distance, x: (element.scrollLeft + clientX - box.left) / scale, y: (element.scrollTop + clientY - box.top) / scale };
    };
    const move = (clientX: number, clientY: number, factor: number) => {
      if (!start) return;
      const next = start.scale * factor;
      flushSync(() => zoom(latest.current.readOnly && next <= fit() ? null : next));
      const box = element.getBoundingClientRect();
      element.scrollLeft = start.x * effective() - (clientX - box.left);
      element.scrollTop = start.y * effective() - (clientY - box.top);
    };
    const middle = ([a, b]: TouchList) =>
      [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)] as const;
    const options = { passive: false };
    const stop = new AbortController();
    const on = (type: string, listener: (event: never) => void) =>
      element.addEventListener(type, listener as EventListener, { ...options, signal: stop.signal });
    on("touchstart", (event: TouchEvent) => {
      start = null;
      if (event.touches.length === 2) begin(...middle(event.touches));
    });
    on("touchmove", (event: TouchEvent) => {
      if (event.touches.length !== 2 || !start) return;
      event.preventDefault();
      const [x, y, distance] = middle(event.touches);
      move(x, y, distance / start.distance);
    });
    on("touchend", () => (start = null));
    if (!navigator.maxTouchPoints) {
      type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
      on("gesturestart", (event: GestureEvent) => {
        event.preventDefault();
        begin(event.clientX, event.clientY, 1);
      });
      on("gesturechange", (event: GestureEvent) => {
        event.preventDefault();
        move(event.clientX, event.clientY, event.scale);
      });
    }
    return () => stop.abort();
  }

  function zoom(next: number | null) {
    const path = latest.current.path;
    if (!s.doc || !path) return;
    s.scale = next == null ? null : Math.min(8, Math.max(0.1, next));
    savePosition(path);
    update();
  }

  function selectedRects() {
    const selection = getSelection();
    if (!s.annotations || !selection?.rangeCount || selection.isCollapsed) return [];
    const range = selection.getRangeAt(0);
    const root = range.commonAncestorContainer;
    const nodes: Node[] = [];
    if (root.nodeType === Node.TEXT_NODE) nodes.push(root);
    else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) if (range.intersectsNode(walker.currentNode)) nodes.push(walker.currentNode);
    }
    const found: { page: number; client: DOMRect; rect: Rect }[] = [];
    for (const node of nodes) {
      const sheet = node.parentElement?.closest(".textLayer")?.closest<HTMLElement>(".sheet");
      if (!sheet) continue;
      const part = document.createRange();
      part.selectNodeContents(node);
      if (node === range.startContainer) part.setStart(node, range.startOffset);
      if (node === range.endContainer) part.setEnd(node, range.endOffset);
      const box = sheet.getBoundingClientRect();
      for (const rect of part.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        found.push({
          page: Number(sheet.dataset.page),
          client: rect,
          rect: [
            (rect.left - box.left) / box.width,
            (rect.top - box.top) / box.height,
            rect.width / box.width,
            rect.height / box.height,
          ],
        });
      }
    }
    return found;
  }

  function onpointerup() {
    const first = selectedRects()[0]?.client;
    s.picker = first ? { x: first.left, y: first.top < 60 ? first.bottom + 8 : first.top - 48 } : null;
    update();
  }

  const current = (): Step => ({
    notes: structuredClone(s.notes) ?? {},
    annotations: structuredClone(s.annotations) ?? { highlights: [] },
  });

  function record(key?: string) {
    const top = s.undoStack.at(-1);
    const at = Date.now();
    s.redoStack = [];
    if (key && top?.key === key && at - (top.at ?? 0) < 1000) top.at = at;
    else s.undoStack.push({ ...current(), key, at });
  }

  async function step(from: Step[], to: Step[], version: keyof Versions) {
    const state = from.at(-1);
    const path = latest.current.path;
    if (s.editingPages || !state || !s.annotations) return;
    const versions = state.pdf;
    if (!versions) {
      from.pop();
      to.push(current());
      s.notes = state.notes;
      s.annotations = state.annotations;
      s.editingNote = null;
      saversFor(path).notes.save();
      saveAnnotations();
      return;
    }
    const back = { ...current(), pdf: versions };
    await changePDF(async (pdf) => {
      await api.restoreVersion(pdf, versions[version]);
      await Promise.all([api.saveNotes(pdf, state.notes), api.saveAnnotations(pdf, state.annotations)]);
      from.pop();
      to.push(back);
    });
  }

  function highlight(color: string) {
    if (!s.annotations) return;
    record();
    for (const [page, found] of Map.groupBy(selectedRects(), (f) => f.page)) {
      s.annotations.highlights.push({ id: crypto.randomUUID(), page, color, rects: mergeLines(found.map((f) => f.rect)) });
    }
    getSelection()?.removeAllRanges();
    s.picker = null;
    saveAnnotations();
  }

  async function pageMenu(event: ReactMouseEvent<HTMLElement>, page: number) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const hit = s.annotations?.highlights.findLast(
      (h) => h.page === page && h.rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh),
    );
    const image = (event.target as Element).closest<HTMLElement>(".page-image")?.dataset.id;
    const separator: MenuItem = { type: "separator" };
    const removeHighlight: MenuItem[] = hit ? [{ id: "removeHighlight", label: "Remove Highlight" }, separator] : [];
    const deletePage: MenuItem[] = s.pages.length > 1 ? [separator, { id: "delete", label: "Delete Page" }] : [];
    const imageItems: MenuItem[] = image ? [{ id: "removeImage", label: "Remove Image" }, separator] : [];
    const chosen = await contextMenu([
      ...imageItems,
      ...removeHighlight,
      { id: "insertBlank", label: "Insert Blank Page After" },
      { id: "duplicate", label: "Duplicate Page" },
      separator,
      { id: "rotateLeft", label: "Rotate Left" },
      { id: "rotateRight", label: "Rotate Right" },
      ...deletePage,
    ]);
    if (chosen === "removeHighlight" && s.annotations && hit) {
      record();
      s.annotations.highlights = s.annotations.highlights.filter((h) => h.id !== hit.id);
      saveAnnotations();
    } else if (chosen === "removeImage" && image) {
      removeImage(image);
    } else if (chosen && PAGE_EDITS[chosen]) {
      editPage(PAGE_EDITS[chosen](page));
    }
  }

  function editPage(edit: PageEdit) {
    const before = current();
    return changePDF(async (pdf) => {
      const versions = await api.editPage(pdf, edit);
      s.undoStack.push({ ...before, pdf: versions });
      s.redoStack = [];
    });
  }

  async function changePDF(change: (pdf: string) => Promise<void>) {
    const pdf = latest.current.path;
    if (s.editingPages) return;
    s.editingPages = true;
    try {
      savePosition.cancel();
      writePosition(pdf);
      await flush();
      s.notes = null;
      s.annotations = null;
      update();
      try {
        await change(pdf);
      } finally {
        if (pdf === latest.current.path) {
          savePosition.cancel();
          close(pdf);
          await load(pdf);
        }
      }
    } catch (error) {
      onerror(error);
    } finally {
      s.editingPages = false;
    }
  }

  function setEditingNote(id: string | null) {
    s.editingNote = id;
    s.pickingColor = false;
  }

  function placeNote(event: ReactMouseEvent<HTMLElement>, page: number) {
    if (!latest.current.placingNote || !s.annotations || (event.target as Element).closest(".page-note, .page-image")) return;
    const box = event.currentTarget.getBoundingClientRect();
    const id = crypto.randomUUID();
    record(id);
    s.annotations.pageNotes ??= [];
    s.annotations.pageNotes.push({
      id,
      page,
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
      text: "",
    });
    latest.current.onPlacingNoteChange?.(false);
    editNoteText(id);
  }

  function editNoteText(id: string) {
    setEditingNote(id);
    flushSync(update);
    document.getElementById(id)?.focus();
  }

  function editPageNote(note: PageNote, text: string) {
    record(note.id);
    note.text = text;
    saveTyped();
    update();
  }

  function resizeNote(note: PageNote, textarea: HTMLTextAreaElement) {
    const w = Math.round(textarea.offsetWidth / effective());
    const h = Math.round(textarea.offsetHeight / effective());
    if (w === (note.w ?? NOTE_SIZE[0]) && h === (note.h ?? NOTE_SIZE[1])) return;
    record();
    Object.assign(note, { w, h });
    saveAnnotations();
  }

  function toggleTextStyle(note: PageNote, style: (typeof TEXT_STYLES)[number][0]) {
    record();
    note[style] = !note[style];
    saveAnnotations();
  }

  function resizeText(note: PageNote, step: 1 | -1) {
    const size = note.size ?? 14;
    const next = step > 0 ? TEXT_SIZES.find((s) => s > size) : TEXT_SIZES.findLast((s) => s < size);
    if (!next) return;
    record();
    note.size = next;
    saveAnnotations();
  }

  function colorText(note: PageNote, color: string) {
    s.pickingColor = false;
    update();
    if ((note.color ?? TEXT_COLORS[0][0]) === color) return;
    record();
    note.color = color;
    saveAnnotations();
  }

  function followPointer(move: (e: PointerEvent) => void) {
    let moved = false;
    const onmove = (e: PointerEvent) => {
      if (!moved) record();
      moved = true;
      move(e);
      update();
    };
    const stop = () => {
      removeEventListener("pointermove", onmove);
      removeEventListener("pointerup", stop);
      if (moved) saveAnnotations();
    };
    addEventListener("pointermove", onmove);
    addEventListener("pointerup", stop);
  }

  function dragNote(event: ReactPointerEvent<HTMLElement>, note: PageNote | PageImage) {
    if (event.target instanceof HTMLTextAreaElement || !event.currentTarget.parentElement) return;
    event.preventDefault();
    const box = event.currentTarget.parentElement.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY, noteX: note.x, noteY: note.y };
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    followPointer((e) => {
      note.x = clamp(start.noteX + (e.clientX - start.x) / box.width);
      note.y = clamp(start.noteY + (e.clientY - start.y) / box.height);
    });
  }

  function resizeImage(event: ReactPointerEvent, image: PageImage) {
    event.stopPropagation();
    event.preventDefault();
    const start = { x: event.clientX, w: image.w, ratio: image.h / image.w };
    followPointer((e) => {
      image.w = Math.max(16, Math.round(start.w + (e.clientX - start.x) / effective()));
      image.h = Math.round(image.w * start.ratio);
    });
  }

  function removeImage(id: string) {
    if (!s.annotations) return;
    record();
    s.annotations.pageImages = s.annotations.pageImages?.filter((i) => i.id !== id);
    if (s.selectedImage === id) s.selectedImage = null;
    saveAnnotations();
  }

  function onpointerdown(event: ReactPointerEvent) {
    if (s.selectedImage && !(event.target as Element).closest(".page-image.selected")) {
      s.selectedImage = null;
      update();
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (latest.current.active === false || !s.selectedImage) return;
    if (event.key === "Escape") {
      s.selectedImage = null;
      update();
    } else if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !(event.target as Element).closest("input, textarea, [contenteditable]")
    ) {
      event.preventDefault();
      removeImage(s.selectedImage);
    }
  }

  async function insertImage() {
    const file = await pickImage();
    if (!file || !s.annotations) return;
    let src: string, width: number, height: number;
    try {
      ({ src, width, height } = await shrinkImage(file));
    } catch {
      return onerror(new Error("This image could not be opened."));
    }
    const page = s.currentPage + 1;
    const size = s.pages[s.currentPage];
    const sheet = s.rows[s.currentPage]?.querySelector(".sheet");
    if (!s.annotations || !size || !sheet) return;
    const w = Math.min(width, size.width / 2, ((size.height / 2) * width) / height);
    const h = Math.round((w * height) / width);
    const box = sheet.getBoundingClientRect();
    const view = container.current!.getBoundingClientRect();
    const middle = (view.top + view.height / 2 - box.top) / box.height;
    record();
    s.annotations.pageImages ??= [];
    s.annotations.pageImages.push({
      id: crypto.randomUUID(),
      page,
      x: 0.5 - w / size.width / 2,
      y: Math.min(1, Math.max(0, middle - h / size.height / 2)),
      w: Math.round(w),
      h,
      src,
    });
    saveAnnotations();
  }

  function dropEmptyNote(note: PageNote) {
    s.savers?.annotations.flush().catch(() => {});
    if (s.editingNote === note.id) setEditingNote(null);
    update();
    if (note.text || !s.annotations) return;
    const top = s.undoStack.at(-1);
    if (top?.key === note.id && !top.annotations.pageNotes?.some((n) => n.id === note.id)) s.undoStack.pop();
    else record();
    s.annotations.pageNotes = s.annotations.pageNotes?.filter((n) => n.id !== note.id);
    saveAnnotations();
  }

  function saveAnnotations() {
    update();
    saversFor(latest.current.path).annotations.save();
  }

  function editNote(page: number, text: string) {
    if (!s.notes) return;
    record(`note ${page}`);
    s.notes[page] = text;
    saveNotes();
    update();
  }

  useImperativeHandle(ref, () => ({
    flush,
    zoom,
    zoomIn: () => zoom(effective() * 1.25),
    zoomOut: () => zoom(effective() / 1.25),
    undo: () => step(s.undoStack, s.redoStack, "before"),
    redo: () => step(s.redoStack, s.undoStack, "after"),
    insertImage,
    find: openFind,
    findStep: (step) => (s.find ? stepFind(step) : openFind()),
    highlight: () => selectedRects().length > 0 && highlight(COLORS[0]),
    page: () => ({ current: s.currentPage + 1, count: s.pages.length }),
    goToPage,
  }));

  const editedNote = s.annotations?.pageNotes?.find((n) => n.id === s.editingNote);
  const editingText = editedNote != null;
  useEffect(() => latest.current.onEditingTextChange?.(editingText), [editingText]);

  const { annotations } = s;
  const notesShown = showingNotes && s.notes != null;

  return (
    <>
      <div
        className={`pages ${placingNote ? "placing" : ""}`}
        role="document"
        ref={container}
        onScroll={onscroll}
        onPointerDown={onpointerdown}
        onPointerUp={readOnly ? undefined : onpointerup}
      >
        {s.pages.map((page, index) => (
          <div className="page-row" key={index} ref={(row) => void (s.rows[index] = row)}>
            <div
              className="sheet"
              role="group"
              aria-label={`Page ${index + 1}`}
              data-page={index + 1}
              style={{ width: page.width * scale, height: page.height * scale }}
              onContextMenu={readOnly ? undefined : (event) => pageMenu(event, index + 1)}
              onClick={(event) => placeNote(event, index + 1)}
            >
              <div className="render"></div>
              {annotations?.pageImages
                ?.filter((image) => image.page === index + 1)
                .map((image) => (
                  <div
                    key={image.id}
                    className={`page-image ${s.selectedImage === image.id ? "selected" : ""}`}
                    role="img"
                    aria-label={`Image on page ${index + 1}`}
                    data-id={image.id}
                    style={{
                      left: `min(${image.x * 100}%, calc(100% - ${image.w * scale}px))`,
                      top: `min(${image.y * 100}%, calc(100% - ${image.h * scale}px))`,
                      width: image.w * scale,
                      height: image.h * scale,
                    }}
                    onPointerDown={(event) => s.selectedImage === image.id && dragNote(event, image)}
                    onDoubleClick={() => {
                      if (readOnly) return;
                      s.selectedImage = image.id;
                      update();
                    }}
                  >
                    <img src={image.src} alt="" draggable="false" />
                    {s.selectedImage === image.id && (
                      <div className="resize-handle" role="presentation" onPointerDown={(event) => resizeImage(event, image)}></div>
                    )}
                  </div>
                ))}
              {annotations?.pageNotes
                ?.filter((note) => note.page === index + 1)
                .map((note) => {
                  const size = { width: (note.w ?? NOTE_SIZE[0]) * scale, height: (note.h ?? NOTE_SIZE[1]) * scale };
                  return (
                    <div
                      key={note.id}
                      className={`page-note ${s.editingNote === note.id ? "editing" : ""}`}
                      role="group"
                      aria-label={`Note on page ${index + 1}`}
                      style={
                        {
                          "--note-scale": scale,
                          "--note-size": note.size ? `${note.size}px` : undefined,
                          "--note-color": note.color,
                          fontWeight: note.bold ? "bold" : undefined,
                          fontStyle: note.italic ? "italic" : undefined,
                          textDecoration: note.underline ? "underline" : undefined,
                          left: `min(${note.x * 100}%, calc(100% - ${((note.w ?? NOTE_SIZE[0]) + 12) * scale}px))`,
                          top: `min(${note.y * 100}%, calc(100% - ${((note.h ?? NOTE_SIZE[1]) + 12) * scale}px))`,
                        } as CSSProperties
                      }
                      onPointerDown={(event) => !readOnly && dragNote(event, note)}
                      onDoubleClick={() => !readOnly && editNoteText(note.id)}
                    >
                      {s.editingNote === note.id ? (
                        <textarea
                          id={note.id}
                          aria-label="Note text"
                          placeholder="Text"
                          value={note.text}
                          style={size}
                          onMouseUp={(event) => resizeNote(note, event.currentTarget)}
                          onChange={(event) => editPageNote(note, event.currentTarget.value)}
                          onBlur={() => dropEmptyNote(note)}
                        ></textarea>
                      ) : (
                        <div className="note-text" style={size}>
                          <span>{note.text}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              {annotations?.highlights
                .filter((h) => h.page === index + 1)
                .flatMap((h) =>
                  h.rects.map(([x, y, width, height], i) => (
                    <div
                      key={`${h.id}-${i}`}
                      className="highlight"
                      data-color={h.color}
                      style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` }}
                    ></div>
                  )),
                )}
            </div>
            {notesShown && (
              <label className="note">
                <textarea
                  placeholder="Add a note…"
                  aria-label={`Note for page ${index + 1}`}
                  value={s.notes?.[index + 1] ?? ""}
                  onChange={(event) => editNote(index + 1, event.currentTarget.value)}
                ></textarea>
              </label>
            )}
          </div>
        ))}
      </div>
      <Scrollbars scroller={container} />

      <AnimatePresence initial={false}>
        {showingPageCount && s.pages.length > 0 && (
          <motion.div
            key="page-count"
            className="page-count floating"
            ref={pageCount}
            aria-live="polite"
            {...grow(0.9)}
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.35, ease } }}
          ></motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {s.find && (
          <FindBar
            ref={findInput}
            query={s.find.query}
            count={s.find.matches.length}
            current={s.find.current}
            onQueryChange={search}
            onStep={stepFind}
            onClose={closeFind}
          />
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {editedNote && (
          <TextFormatBar
            key="text-format"
            note={editedNote}
            picking={s.pickingColor}
            onToggleStyle={(style) => toggleTextStyle(editedNote, style)}
            onResize={(step) => resizeText(editedNote, step)}
            onColor={(color) => colorText(editedNote, color)}
            onPick={() => {
              s.pickingColor = true;
              update();
            }}
          />
        )}
      </AnimatePresence>

      {s.picker && (
        <div className="highlight-picker floating" style={{ left: s.picker.x, top: s.picker.y }}>
          {COLORS.map((color) => (
            <button
              key={color}
              className="swatch"
              data-color={color}
              title="Highlight"
              aria-label={`Highlight ${color}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => highlight(color)}
            ></button>
          ))}
        </div>
      )}
    </>
  );
}
