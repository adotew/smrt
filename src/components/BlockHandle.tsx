import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import Icon, { type IconName } from "./Icon.tsx";
import { blockAt, duplicateBlocks, moveBlocks, moveBlockTo, type Block } from "../lib/blocks.ts";

const preventMouseDown = (event: { preventDefault: () => void }) => event.preventDefault();

export interface BlockType {
  title: string;
  icon: IconName;
}

export default function BlockHandle<T extends BlockType>({
  editor,
  container,
  types,
  current,
  turnInto,
}: {
  editor: Editor;
  container: HTMLElement;
  types: T[];
  current: () => T;
  turnInto: (type: T) => void;
}) {
  const [block, setBlock] = useState<(Block & { top: number; left: number }) | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; turnInto: boolean; current: T | null } | null>(null);
  const [dropLine, setDropLine] = useState<{ top: number; left: number; width: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const dragged = useRef<Block | null>(null);
  const latest = useRef({ menu });
  latest.current = { menu };

  useEffect(() => {
    const view = editor.view;
    const blockAtPoint = (x: number, y: number) => {
      const rect = view.dom.getBoundingClientRect();
      const style = getComputedStyle(view.dom);
      const left = Math.min(Math.max(x, rect.left + parseFloat(style.paddingLeft) + 1), rect.right - parseFloat(style.paddingRight) - 1);
      const found = view.posAtCoords({ left, top: y });
      if (!found) return null;
      const atom = found.inside >= 0 && view.state.doc.nodeAt(found.inside)?.isAtom;
      const next = blockAt(view.state.doc.resolve(atom ? found.inside : found.pos));
      const dom = next && (view.nodeDOM(next.pos) as HTMLElement | null);
      return next && dom ? { ...next, dom } : null;
    };
    const onmousemove = (event: MouseEvent) => {
      if (latest.current.menu || dragged.current || !editor.isEditable) return;
      const next = blockAtPoint(event.clientX, event.clientY);
      setBlock(next && { pos: next.pos, node: next.node, ...place(next.dom) });
    };
    const place = (dom: HTMLElement) => {
      const box = dom.getBoundingClientRect();
      const outer = container.getBoundingClientRect();
      const line = dom.querySelector("p, h1, h2, h3, summary, pre") ?? dom;
      const lineHeight = parseFloat(getComputedStyle(line).lineHeight) || 24;
      return { top: box.top - outer.top + Math.max(0, (lineHeight - 24) / 2), left: box.left - outer.left - 28 - marker(dom) };
    };
    const marker = (dom: HTMLElement) => (dom.tagName === "LI" && dom.dataset.type !== "taskItem" ? 20 : 0);
    const dropTarget = (event: DragEvent) => {
      const target = blockAtPoint(event.clientX, event.clientY);
      if (!target) return null;
      const box = target.dom.getBoundingClientRect();
      const before = event.clientY < box.top + box.height / 2;
      const outer = container.getBoundingClientRect();
      return {
        pos: before ? target.pos : target.pos + target.node.nodeSize,
        line: { top: (before ? box.top : box.bottom) - outer.top, left: box.left - outer.left - marker(target.dom), width: box.width + marker(target.dom) },
      };
    };
    const ondragover = (event: DragEvent) => {
      if (!dragged.current) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "move";
      setDropLine(dropTarget(event)?.line ?? null);
    };
    const ondrop = (event: DragEvent) => {
      const from = dragged.current;
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      const target = dropTarget(event);
      const tr = target && editor.state.doc.nodeAt(from.pos) === from.node && moveBlockTo(editor.state, from.pos, target.pos);
      if (tr) view.dispatch(tr.scrollIntoView());
      view.focus();
      endDrag();
    };
    const hide = () => !latest.current.menu && setBlock(null);
    container.addEventListener("mousemove", onmousemove);
    container.addEventListener("mouseleave", hide);
    container.addEventListener("dragover", ondragover, true);
    container.addEventListener("drop", ondrop, true);
    view.dom.addEventListener("keydown", hide);
    return () => {
      container.removeEventListener("mousemove", onmousemove);
      container.removeEventListener("mouseleave", hide);
      container.removeEventListener("dragover", ondragover, true);
      container.removeEventListener("drop", ondrop, true);
      view.dom.removeEventListener("keydown", hide);
    };
  }, [editor, container]);

  function endDrag() {
    dragged.current = null;
    container.classList.remove("dragging-block");
    setDropLine(null);
    setBlock(null);
  }

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) closeMenu(true);
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [menu]);

  function target() {
    if (!block) return null;
    const node = editor.state.doc.nodeAt(block.pos);
    return node === block.node ? block : null;
  }

  function closeMenu(refocus: boolean) {
    setMenu(null);
    setBlock(null);
    if (refocus) editor.commands.focus();
  }

  function selectTarget() {
    const found = target();
    if (!found) return false;
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, found.pos)));
    return true;
  }

  function openMenu() {
    const found = target();
    if (!found || !grip.current) return;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(found.pos + 1))));
    const type = canTurnInto ? current() : null;
    selectTarget();
    const rect = grip.current.getBoundingClientRect();
    const above = rect.bottom + 240 > window.innerHeight;
    setMenu({ x: rect.left, y: above ? rect.top - 240 : rect.bottom + 4, turnInto: false, current: type });
  }

  function onDragStart(event: ReactDragEvent) {
    const found = target();
    const dom = found && (editor.view.nodeDOM(found.pos) as HTMLElement | null);
    if (!found || !dom || !selectTarget()) return event.preventDefault();
    event.dataTransfer.setData("text/plain", found.node.textContent);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setDragImage(dom, 0, 0);
    dragged.current = found;
    container.classList.add("dragging-block");
  }

  function run(action: () => void) {
    action();
    closeMenu(true);
  }

  const dispatch = (make: typeof duplicateBlocks) => () => {
    const tr = make(editor.state);
    if (tr) editor.view.dispatch(tr);
  };

  const canTurnInto = !!block && (block.node.isTextblock || !!block.node.firstChild?.isTextblock);
  const item = (icon: IconName, title: string, onClick: () => void, hint?: string) => (
    <button key={title} onMouseDown={preventMouseDown} onClick={onClick} onMouseEnter={() => menu?.turnInto && setMenu({ ...menu, turnInto: false })}>
      <span className="block-icon">
        <Icon name={icon} size={18} />
      </span>
      {title}
      {hint && <span className="hint">{hint}</span>}
    </button>
  );

  return (
    <>
      {block && (
        <div className="block-handle" style={{ top: block.top, left: block.left }}>
          <button
            ref={grip}
            title="Drag to Move, Click for More"
            aria-label="Block Menu"
            draggable
            onClick={openMenu}
            onDragStart={onDragStart}
            onDragEnd={() => {
              endDrag();
              editor.view.focus();
            }}
          >
            <Icon name="grip" size={16} />
          </button>
        </div>
      )}

      {dropLine && <div className="block-drop-line" style={dropLine}></div>}

      {menu &&
        createPortal(
          <div ref={menuRef} className="block-menus">
            <div className="slash-menu" style={{ left: menu.x, top: menu.y }}>
              {canTurnInto && (
                <button
                  className={menu.turnInto ? "selected" : undefined}
                  onMouseDown={preventMouseDown}
                  onMouseEnter={() => setMenu({ ...menu, turnInto: true })}
                  onClick={() => setMenu({ ...menu, turnInto: !menu.turnInto })}
                >
                  <span className="block-icon">
                    <Icon name="retry" size={18} />
                  </span>
                  Turn Into
                  <span className="hint">
                    <Icon name="chevronRight" size={12} />
                  </span>
                </button>
              )}
              {item("copy", "Duplicate", () => run(dispatch(duplicateBlocks)), "⌘D")}
              {item("arrowUp", "Move Up", () => run(dispatch((state) => moveBlocks(state, -1))), "⇧⌘↑")}
              {item("arrowDown", "Move Down", () => run(dispatch((state) => moveBlocks(state, 1))), "⇧⌘↓")}
              {item("trash", "Delete", () => run(() => editor.commands.deleteSelection()), "⌫")}
            </div>

            {menu.turnInto && (
              <div className="slash-menu" style={{ left: menu.x + 224, top: menu.y }}>
                {types.map((type) => (
                  <button
                    key={type.title}
                    onMouseDown={preventMouseDown}
                    onClick={() =>
                      run(() => {
                        const found = target();
                        if (!found) return;
                        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(found.pos + 1))));
                        turnInto(type);
                      })
                    }
                  >
                    <span className="block-icon">
                      <Icon name={type.icon} size={18} />
                    </span>
                    {type.title}
                    {type === menu.current && (
                      <span className="check">
                        <Icon name="check" size={16} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
