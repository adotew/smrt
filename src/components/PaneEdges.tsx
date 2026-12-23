import { useEffect, useRef } from "react";
import type { DockviewApi } from "dockview-react";
import { paneEdge, type Tab } from "../lib/paneEdge.ts";

const SVG = "http://www.w3.org/2000/svg";

export default function PaneEdges({ api }: { api: DockviewApi | null }) {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => (api ? track(api, layer.current!) : undefined), [api]);
  return <div ref={layer} className="pane-edges" aria-hidden />;
}

function track(api: DockviewApi, layer: HTMLElement) {
  const edges = new Map<string, { path: SVGPathElement; light: HTMLElement; place: string }>();
  let watched = new Set<Element>();
  let frame = 0;
  const parts = (group: DockviewApi["groups"][number]) => ({
    header: group.element.querySelector<HTMLElement>(":scope > .dv-tabs-and-actions-container"),
    content: group.element.querySelector<HTMLElement>(":scope > .dv-content-container"),
  });

  function draw() {
    const origin = layer.getBoundingClientRect();
    const snap = (n: number) => Math.round(n * devicePixelRatio) / devicePixelRatio;
    const drawn = new Set<string>();
    for (const group of api.groups) {
      const { header, content } = parts(group);
      const strip = header?.querySelector(".dv-tabs-container");
      const panel = group.activePanel;
      const box = content?.getBoundingClientRect();
      if (!header || !content || !strip || !panel || !box?.width || !box.height) continue;
      const x = snap(box.left);
      const y = snap(header.getBoundingClientRect().top);
      const pane = { left: 0, top: snap(box.top) - y, right: snap(box.right) - x, bottom: snap(box.bottom) - y };
      const shown = strip.querySelector(":scope > .dv-tab.dv-active-tab");
      let tab: Tab | null = null;
      if (shown) {
        const bounds = shown.getBoundingClientRect();
        const clip = strip.getBoundingClientRect();
        const style = getComputedStyle(shown);
        tab = {
          left: snap(Math.max(bounds.left, clip.left)) - x,
          right: snap(Math.min(bounds.right, clip.right)) - x,
          top: snap(bounds.top + parseFloat(style.paddingTop)) - y,
          curveLeft: parseFloat(style.getPropertyValue("--tab-curve-left")) || 0,
          curveRight: parseFloat(style.getPropertyValue("--tab-curve")) || 0,
        };
      }
      const { path, shape, joined } = paneEdge(pane, tab, parseFloat(getComputedStyle(content).borderTopRightRadius) || 0);

      let edge = edges.get(group.id);
      if (!edge) {
        const light = layer.appendChild(document.createElement("div"));
        light.classList.add("pane-light");
        const svg = layer.appendChild(document.createElementNS(SVG, "svg"));
        svg.classList.add("pane-edge");
        const element = svg.appendChild(document.createElementNS(SVG, "path"));
        element.setAttribute("fill-rule", "evenodd");
        edge = { path: element, light, place: "" };
        edges.set(group.id, edge);
      }
      const place = [x - origin.left, y - origin.top, pane.right, pane.bottom, pane.top].join();
      if (edge.place !== place) {
        edge.place = place;
        for (const { style } of [edge.path.ownerSVGElement!, edge.light]) {
          style.left = `${x - origin.left}px`;
          style.top = `${y - origin.top}px`;
          style.width = `${pane.right}px`;
          style.height = `${pane.bottom}px`;
          style.setProperty("--pane-top", `${pane.top}px`);
        }
      }
      if (edge.path.getAttribute("d") !== path) {
        edge.path.setAttribute("d", path);
        edge.light.style.clipPath = `path("${shape}")`;
      }
      edge.light.toggleAttribute("data-active", api.activeGroup === group);
      const svg = edge.path.ownerSVGElement!;
      const sides = group.element.dataset.edges ?? "";
      if (svg.dataset.edges !== sides) svg.dataset.edges = sides;
      panel.view.content.element.closest(".dv-render-overlay")?.toggleAttribute("data-joined", joined);
      drawn.add(group.id);
    }
    for (const [id, edge] of edges) {
      if (drawn.has(id)) continue;
      edge.path.ownerSVGElement!.remove();
      edge.light.remove();
      edges.delete(id);
    }
  }

  const resizes = new ResizeObserver(() => draw());
  resizes.observe(layer, { box: "device-pixel-content-box" });
  function watch() {
    const next = new Set<Element>();
    for (const group of api.groups) {
      const { header, content } = parts(group);
      for (const element of [header, content, ...(header?.querySelectorAll(".dv-tabs-container, .dv-tab") ?? [])]) {
        if (element) next.add(element);
      }
    }
    for (const element of watched) if (!next.has(element)) resizes.unobserve(element);
    for (const element of next) if (!watched.has(element)) resizes.observe(element);
    watched = next;
  }

  const sliding = () =>
    api.groups.some((group) =>
      parts(group)
        .header?.getAnimations({ subtree: true })
        .some((animation) => animation instanceof CSSTransition && !/color|opacity/.test(animation.transitionProperty)),
    );
  function schedule() {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      draw();
      watch();
      if (sliding()) schedule();
    });
  }

  const dock = layer.parentElement!;
  const inStrip = (event: Event) => {
    if (event.target instanceof Element && event.target.closest(".dv-tabs-and-actions-container")) schedule();
  };
  dock.addEventListener("scroll", inStrip, { capture: true, passive: true });
  dock.addEventListener("transitionrun", inStrip, true);
  const subscriptions = [api.onDidLayoutChange(schedule), api.onDidActivePanelChange(schedule), api.onDidActiveGroupChange(schedule)];
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    resizes.disconnect();
    dock.removeEventListener("scroll", inStrip, { capture: true });
    dock.removeEventListener("transitionrun", inStrip, true);
    subscriptions.forEach((subscription) => subscription.dispose());
    layer.replaceChildren();
  };
}
