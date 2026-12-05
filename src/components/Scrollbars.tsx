import { useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from "react";

// Native scrollbars take their width out of the layout, which cuts a strip off wide pages, and Chromium no longer
// lays them over the content. So the scroller hides its own and these thumbs float over it instead.
// The scroller must fill its positioned parent, as the thumbs are placed against that parent's edges.

const inset = 3;
const minimum = 32;

export function Scrollbars({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const vertical = useRef<HTMLDivElement>(null);
  const horizontal = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function layout() {
    const el = scroller.current;
    if (!el || !vertical.current || !horizontal.current) return;
    const { scrollTop, scrollLeft, scrollHeight, scrollWidth, clientHeight, clientWidth } = el;
    const both = scrollHeight > clientHeight && scrollWidth > clientWidth;
    // Leaves the corner to neither, so the two thumbs never overlap.
    const corner = both ? 12 : 0;
    place(vertical.current, clientHeight - corner, clientHeight, scrollHeight, scrollTop, "top", "height");
    place(horizontal.current, clientWidth - corner, clientWidth, scrollWidth, scrollLeft, "left", "width");
  }

  // Content changes size with zoom and loading pages, which re-renders the Reader, so laying out after each render
  // catches those without observing every page.
  useLayoutEffect(layout);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    function onscroll() {
      layout();
      el!.classList.add("scrolling");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => el!.classList.remove("scrolling"), 1000);
    }
    const observer = new ResizeObserver(layout);
    observer.observe(el);
    el.addEventListener("scroll", onscroll, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", onscroll);
      clearTimeout(timer.current);
    };
  }, [scroller]);

  function drag(event: PointerEvent<HTMLDivElement>, axis: "y" | "x") {
    const el = scroller.current;
    if (!el || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const thumb = event.currentTarget;
    thumb.setPointerCapture(event.pointerId);
    const start = axis === "y" ? event.clientY : event.clientX;
    const from = axis === "y" ? el.scrollTop : el.scrollLeft;
    const track = axis === "y" ? el.clientHeight : el.clientWidth;
    const content = axis === "y" ? el.scrollHeight : el.scrollWidth;
    const thumbLength = axis === "y" ? thumb.offsetHeight : thumb.offsetWidth;
    // How far the content moves for each pixel the thumb moves.
    const ratio = (content - track) / Math.max(1, track - 2 * inset - thumbLength);
    thumb.classList.add("dragging");
    thumb.onpointermove = (move) => {
      const delta = ((axis === "y" ? move.clientY : move.clientX) - start) * ratio;
      if (axis === "y") el.scrollTop = from + delta;
      else el.scrollLeft = from + delta;
    };
    thumb.onpointerup = thumb.onpointercancel = () => {
      thumb.onpointermove = thumb.onpointerup = thumb.onpointercancel = null;
      thumb.classList.remove("dragging");
    };
  }

  return (
    <>
      <div className="scrollbar-thumb vertical" ref={vertical} onPointerDown={(event) => drag(event, "y")}></div>
      <div className="scrollbar-thumb horizontal" ref={horizontal} onPointerDown={(event) => drag(event, "x")}></div>
    </>
  );
}

function place(thumb: HTMLElement, space: number, view: number, content: number, offset: number, edge: "top" | "left", size: "height" | "width") {
  if (content <= view + 1) {
    thumb.hidden = true;
    return;
  }
  thumb.hidden = false;
  const track = space - 2 * inset;
  const length = Math.max(minimum, (track * view) / content);
  const position = inset + ((track - length) * offset) / (content - view);
  thumb.style[edge] = `${position}px`;
  thumb.style[size] = `${length}px`;
}
