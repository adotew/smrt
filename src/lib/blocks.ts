import { Extension } from "@tiptap/core";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { StepMap } from "@tiptap/pm/transform";

/** Nodes whose children are each a block of their own, as in Notion. */
const containers = new Set(["doc", "blockquote", "detailsContent", "callout"]);
const items = new Set(["listItem", "taskItem"]);
const lists = new Set(["bulletList", "orderedList", "taskList"]);

export interface Block {
  pos: number;
  node: Node;
}

/**
 * The innermost block holding `$pos`, as Notion counts them: a list item rather than its list or its first line, and a
 * toggle rather than its title.
 */
export function blockAt($pos: ResolvedPos): Block | null {
  // Images and dividers have no inside, so the position sits just before them.
  const after = $pos.nodeAfter;
  if (after?.isBlock && after.isAtom && containers.has($pos.parent.type.name)) return { pos: $pos.pos, node: after };
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (items.has(node.type.name)) return { pos: $pos.before(depth), node };
    if (lists.has(node.type.name)) continue;
    if (containers.has($pos.node(depth - 1).type.name)) return { pos: $pos.before(depth), node };
  }
  return null;
}

/** The sibling blocks the selection touches, which move, copy and delete together. */
export function selectedBlocks(state: EditorState): { from: number; to: number } | null {
  const { selection, doc } = state;
  if (selection instanceof NodeSelection && selection.node.isBlock) return { from: selection.from, to: selection.to };
  const first = blockAt(selection.$from);
  if (!first) return null;
  let last = blockAt(selection.$to) ?? first;
  const $first = doc.resolve(first.pos);
  // A selection that leaves the first block's parent moves that block alone.
  if (doc.resolve(last.pos).parent !== $first.parent) last = first;
  return { from: first.pos, to: last.pos + last.node.nodeSize };
}

/** Swaps the selected blocks with the sibling above or below; the selection moves with them. */
export function moveBlocks(state: EditorState, direction: -1 | 1): Transaction | null {
  const range = selectedBlocks(state);
  if (!range) return null;
  const $from = state.doc.resolve(range.from);
  const $to = state.doc.resolve(range.to);
  const sibling = direction < 0 ? $from.nodeBefore : $to.nodeAfter;
  if (!sibling) return null;
  const slice = state.doc.slice(range.from, range.to);
  const shift = direction * sibling.nodeSize;
  const tr = state.tr.delete(range.from, range.to);
  tr.insert(range.from + (direction < 0 ? shift : sibling.nodeSize), slice.content);
  return tr.setSelection(state.selection.map(tr.doc, StepMap.offset(shift))).scrollIntoView();
}

/**
 * Moves the block at `from` to `to`, a position between blocks, and selects it there. Lists are made or left as needed,
 * so an item dropped between paragraphs becomes a list of its own and a paragraph dropped in a list becomes an item.
 */
export function moveBlockTo(state: EditorState, from: number, to: number): Transaction | null {
  const node = state.doc.nodeAt(from);
  // Into itself, or back where it was.
  if (!node || (to >= from && to <= from + node.nodeSize)) return null;
  const tr = state.tr.delete(from, from + node.nodeSize);
  let at = tr.mapping.map(to);
  let $at = tr.doc.resolve(at);
  const isItem = items.has(node.type.name);
  // A block dropped at either end of a list goes beside it; between items it becomes one, rather than splitting the list.
  if (!isItem && lists.has($at.parent.type.name) && ($at.index() === 0 || $at.index() === $at.parent.childCount)) {
    at = $at.index() === 0 ? $at.before() : $at.after();
    $at = tr.doc.resolve(at);
  }
  const parent = $at.parent;
  const item = lists.has(parent.type.name) && !isItem && parent.type.contentMatch.defaultType?.createAndFill(null, node);
  tr.insert(at, item || node);
  // An item inserted outside a list is wrapped in one, so the block itself starts further in.
  let pos = at;
  while (pos < tr.doc.content.size && tr.doc.nodeAt(pos) && tr.doc.nodeAt(pos)!.type !== node.type) pos++;
  return tr.doc.nodeAt(pos)?.type === node.type ? tr.setSelection(NodeSelection.create(tr.doc, pos)) : tr;
}

/** Copies the selected blocks below themselves and selects the copy, as Notion's ⌘D does. */
export function duplicateBlocks(state: EditorState): Transaction | null {
  const range = selectedBlocks(state);
  if (!range) return null;
  const tr = state.tr.insert(range.to, state.doc.slice(range.from, range.to).content);
  return tr.setSelection(state.selection.map(tr.doc, StepMap.offset(range.to - range.from))).scrollIntoView();
}

/** Selects the whole block holding the cursor, so ⌫ deletes it and the arrows or ⌘D act on it. */
export function selectBlock(state: EditorState): Transaction | null {
  const block = blockAt(state.selection.$from);
  if (!block || (state.selection instanceof NodeSelection && state.selection.from === block.pos)) return null;
  return state.tr.setSelection(NodeSelection.create(state.doc, block.pos));
}

/** Notion's shortcuts for moving and copying blocks. */
export const BlockShortcuts = Extension.create({
  name: "blockShortcuts",
  addKeyboardShortcuts() {
    const run = (make: (state: EditorState) => Transaction | null) => () => {
      const tr = make(this.editor.state);
      if (tr) this.editor.view.dispatch(tr);
      return !!tr;
    };
    return {
      "Mod-Shift-ArrowUp": run((state) => moveBlocks(state, -1)),
      "Mod-Shift-ArrowDown": run((state) => moveBlocks(state, 1)),
      "Mod-d": run(duplicateBlocks),
    };
  },
});
