import { useEffect, useState } from "react";
import type { ChainedCommands, Editor } from "@tiptap/core";
import { contextMenu, type MenuItem } from "./ContextMenu.tsx";
import Icon from "./Icon.tsx";

/** How far past a table's edge the pointer can go and still reach its + bars. */
const REACH = 28;

const actions: Record<string, (chain: ChainedCommands) => ChainedCommands> = {
  rowAbove: (c) => c.addRowBefore(),
  rowBelow: (c) => c.addRowAfter(),
  columnLeft: (c) => c.addColumnBefore(),
  columnRight: (c) => c.addColumnAfter(),
  deleteRow: (c) => c.deleteRow(),
  deleteColumn: (c) => c.deleteColumn(),
  deleteTable: (c) => c.deleteTable(),
};

const menu: MenuItem[] = [
  { id: "rowAbove", label: "Insert Row Above" },
  { id: "rowBelow", label: "Insert Row Below" },
  { id: "columnLeft", label: "Insert Column Left" },
  { id: "columnRight", label: "Insert Column Right" },
  { type: "separator" },
  { id: "deleteRow", label: "Delete Row" },
  { id: "deleteColumn", label: "Delete Column" },
  { id: "deleteTable", label: "Delete Table" },
];

/** Right-clicking a cell puts the cursor in it and offers to add or delete rows and columns around it. */
export function tableMenu(editor: Editor, event: MouseEvent) {
  if (!editor.isEditable || !(event.target as HTMLElement).closest("td, th")) return false;
  event.preventDefault();
  const found = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (found) editor.chain().focus().setTextSelection(found.pos).run();
  void contextMenu(menu).then((id) => id && actions[id](editor.chain().focus()).run());
  return true;
}

/** Notion's + bars along a hovered table's bottom and right edges, which add a row or a column at the end. */
export default function TableControls({ editor, container }: { editor: Editor; container: HTMLElement }) {
  const [table, setTable] = useState<{ element: HTMLTableElement; top: number; left: number; width: number; height: number } | null>(null);

  useEffect(() => {
    const onmousemove = (event: MouseEvent) => {
      const outer = container.getBoundingClientRect();
      const element = [...editor.view.dom.querySelectorAll("table")].find((each) => {
        const box = each.getBoundingClientRect();
        return event.clientX >= box.left && event.clientX <= box.right + REACH && event.clientY >= box.top && event.clientY <= box.bottom + REACH;
      });
      if (!element) return setTable(null);
      // The wrapper scrolls wide tables, so the bars stop at what is visible.
      const box = element.getBoundingClientRect();
      const visible = (element.parentElement ?? element).getBoundingClientRect();
      setTable({ element, top: box.top - outer.top, left: box.left - outer.left, width: Math.min(box.width, visible.width), height: box.height });
    };
    const hide = () => setTable(null);
    container.addEventListener("mousemove", onmousemove);
    container.addEventListener("mouseleave", hide);
    return () => {
      container.removeEventListener("mousemove", onmousemove);
      container.removeEventListener("mouseleave", hide);
    };
  }, [editor, container]);

  if (!table || !editor.isEditable) return null;

  /** Puts the cursor in the last cell of the first or last row, which the add commands then extend from. */
  function addAfter(cell: () => Element | undefined, add: (chain: ChainedCommands) => ChainedCommands) {
    const element = cell();
    if (!element) return;
    // One past the cell's start is inside its paragraph, where a cursor can go.
    add(editor.chain().focus().setTextSelection(editor.view.posAtDOM(element, 0) + 1)).run();
  }

  const rows = table.element.rows;
  return (
    <>
      <button
        className="table-add row"
        title="Add Row"
        aria-label="Add Row"
        style={{ top: table.top + table.height + 4, left: table.left, width: table.width }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => addAfter(() => rows[rows.length - 1]?.cells[rows[rows.length - 1].cells.length - 1], (c) => c.addRowAfter())}
      >
        <Icon name="add" size={14} />
      </button>
      <button
        className="table-add column"
        title="Add Column"
        aria-label="Add Column"
        style={{ top: table.top, left: table.left + table.width + 4, height: table.height }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => addAfter(() => rows[0]?.cells[rows[0].cells.length - 1], (c) => c.addColumnAfter())}
      >
        <Icon name="add" size={14} />
      </button>
    </>
  );
}
