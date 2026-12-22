import type { NodeViewRenderer } from "@tiptap/core";

/** Tall enough to show that something is there before the page says how tall it is. */
const INITIAL_HEIGHT = 150;
// shortcut: a page whose height grows with its frame's, like one with `min-height: 100vh` plus padding, would grow
// forever, so frames stop here; let visuals ask for a fixed height if this cuts real ones short.
const MAX_HEIGHT = 2000;
/** How far outside the window a visual starts loading, so it is ready by the time it scrolls into view. */
const PRELOAD = "1000px";
/** Served by main.ts or server.ts; it writes in the HTML posted to it. */
const SHELL = `${window.smrt.fileBase}app/visual.html`;

/**
 * Comes before the visual's own HTML: the app's page stylesheet, as HTML pages get, and a script that marks the page as
 * a visual, so page.css drops its reading column, and tells the note its height, so the frame fits it. In a block, so
 * its names can't clash with the visual's own globals.
 */
const head = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${window.smrt.fileBase}app/page.css"><script>{
  document.documentElement.setAttribute("data-smrt-visual", "");
  const post = () => parent.postMessage({ smrtVisualHeight: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
  addEventListener("DOMContentLoaded", () => { new ResizeObserver(post).observe(document.body); post(); });
}</script>`;

/** Watches every visual for nearing the window, so each one loads only when needed. */
let observer: IntersectionObserver | null = null;
const onVisible = new WeakMap<Element, () => void>();
function watch(element: Element, load: () => void) {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) onVisible.get(entry.target)?.();
    },
    { rootMargin: PRELOAD },
  );
  onVisible.set(element, load);
  observer.observe(element);
  return () => {
    observer?.unobserve(element);
    onVisible.delete(element);
  };
}

/**
 * Runs a visual's HTML in a frame as sandboxed as an HTML tab's, so it can't reach the app. The frame loads once it nears
 * the window, so a note with many visuals opens quickly, and then stays loaded, keeping what was done in it.
 */
export const visualView: NodeViewRenderer = ({ node }) => {
  const dom = document.createElement("div");
  dom.className = "visual";
  dom.contentEditable = "false";
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-modals");
  frame.title = "Visual";
  frame.style.height = `${INITIAL_HEIGHT}px`;
  dom.append(frame);

  let html: string = node.attrs.html;
  let loaded = false;
  // A fresh page each time, so the old HTML's globals don't clash with the new.
  const load = () => {
    loaded = true;
    frame.src = SHELL;
    stopWatching();
  };
  const stopWatching = watch(dom, load);

  function onMessage(event: MessageEvent) {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { smrtVisualReady?: unknown; smrtVisualHeight?: unknown } | null;
    if (data?.smrtVisualReady) frame.contentWindow!.postMessage({ smrtVisual: head + html }, "*");
    if (typeof data?.smrtVisualHeight === "number") frame.style.height = `${Math.min(Math.max(data.smrtVisualHeight, 20), MAX_HEIGHT)}px`;
  }
  window.addEventListener("message", onMessage);

  return {
    dom,
    update: (updated) => {
      if (updated.type !== node.type) return false;
      if (updated.attrs.html !== html) {
        html = updated.attrs.html;
        // Keeps the frame's height until the page reports its new one, so the note doesn't jump.
        if (loaded) frame.src = SHELL;
      }
      return true;
    },
    // The frame is the page's; nothing in it is the editor's to track.
    ignoreMutation: () => true,
    destroy: () => {
      window.removeEventListener("message", onMessage);
      stopWatching();
    },
  };
};
