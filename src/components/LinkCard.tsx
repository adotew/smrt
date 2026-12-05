import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getMarkRange, type Editor } from "@tiptap/core";
import Icon from "./Icon.tsx";
import { isExternal, linkLabel } from "../lib/links.ts";

/** How long the pointer rests on a link before its card shows, and how long the card outlasts the pointer leaving. */
const SHOW_DELAY = 400;
const HIDE_DELAY = 200;

/**
 * Notion's card under a hovered link: its address, which opens it, and buttons to copy, edit or remove it.
 */
export default function LinkCard({ editor, open, edit }: { editor: Editor; open: (href: string) => void; edit: () => void }) {
  const [card, setCard] = useState<{ href: string; from: number; to: number; x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const element = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const view = editor.view;
    const later = (action: () => void, delay: number) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(action, delay);
    };
    const onmouseover = (event: MouseEvent) => {
      const link = (event.target as HTMLElement).closest("a");
      if (!link || !view.dom.contains(link)) return;
      later(() => {
        const pos = view.posAtDOM(link, 0);
        const range = getMarkRange(view.state.doc.resolve(pos), view.state.schema.marks.link);
        const rect = link.getBoundingClientRect();
        if (range) setCard({ href: link.getAttribute("href") ?? "", ...range, x: rect.left, y: rect.bottom + 4 });
      }, SHOW_DELAY);
    };
    const onmouseout = (event: MouseEvent) => {
      const to = event.relatedTarget as Node | null;
      if (to && (element.current?.contains(to) || (to as HTMLElement).closest?.("a"))) return;
      later(() => setCard(null), HIDE_DELAY);
    };
    const hide = () => {
      clearTimeout(timer.current);
      setCard(null);
    };
    view.dom.addEventListener("mouseover", onmouseover);
    view.dom.addEventListener("mouseout", onmouseout);
    view.dom.addEventListener("keydown", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      clearTimeout(timer.current);
      view.dom.removeEventListener("mouseover", onmouseover);
      view.dom.removeEventListener("mouseout", onmouseout);
      view.dom.removeEventListener("keydown", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [editor]);

  if (!card) return null;
  const select = () => editor.chain().focus().setTextSelection({ from: card.from, to: card.to });
  const close = () => setCard(null);

  return createPortal(
    <div
      className="link-card"
      ref={element}
      style={{ left: card.x, top: card.y }}
      onMouseEnter={() => clearTimeout(timer.current)}
      onMouseLeave={() => (timer.current = setTimeout(close, HIDE_DELAY))}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button className="link-address" title={`Open ${card.href}`} onClick={() => (open(card.href), close())}>
        <Icon name={isExternal(card.href) ? "externalLink" : "document"} size={14} />
        <span>{linkLabel(card.href)}</span>
      </button>
      <div className="toolbar-separator"></div>
      <button className="icon-button" title="Copy Link" aria-label="Copy Link" onClick={() => (navigator.clipboard.writeText(card.href), close())}>
        <Icon name="copy" size={16} />
      </button>
      {editor.isEditable && (
        <>
          <button className="icon-button" title="Edit Link" aria-label="Edit Link" onClick={() => (select().run(), edit(), close())}>
            <Icon name="notes" size={16} />
          </button>
          <button className="icon-button" title="Remove Link" aria-label="Remove Link" onClick={() => (select().unsetLink().run(), close())}>
            <Icon name="close" size={16} />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
