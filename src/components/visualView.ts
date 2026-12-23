import type { NodeViewRenderer } from "@tiptap/core";

const INITIAL_HEIGHT = 150;
const MAX_HEIGHT = 2000;
const PRELOAD = "1000px";
const SHELL = `${window.smrt.fileBase}app/visual.html`;

const head = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${window.smrt.fileBase}app/page.css"><script>{
  document.documentElement.setAttribute("data-smrt-visual", "");
  const post = () => parent.postMessage({ smrtVisualHeight: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
  addEventListener("DOMContentLoaded", () => { new ResizeObserver(post).observe(document.body); post(); });
}</script>`;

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
        if (loaded) frame.src = SHELL;
      }
      return true;
    },
    ignoreMutation: () => true,
    destroy: () => {
      window.removeEventListener("message", onMessage);
      stopWatching();
    },
  };
};
