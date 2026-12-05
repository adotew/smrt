import assert from "node:assert/strict";
import test from "node:test";
import { getSchema } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { MarkdownManager } from "@tiptap/markdown";
import { Node } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { blockAt, duplicateBlocks, moveBlocks, moveBlockTo } from "./blocks.ts";
import { Details, DetailsContent, DetailsSummary } from "./details.ts";

const extensions = [StarterKit, TaskList, TaskItem.configure({ nested: true }), Image, Details, DetailsSummary, DetailsContent];
const schema = getSchema(extensions);
const markdown = new MarkdownManager({ extensions });

/** A state from markdown, with the cursor at the "|" inside a word, which is removed. Words are unique in these tests. */
function stateOf(source: string, select?: (doc: Node) => NodeSelection) {
  const doc = Node.fromJSON(schema, markdown.parse(source.replace("|", "")));
  if (select) return EditorState.create({ doc, selection: select(doc) });
  const [, before, after] = source.match(/(\w*)\|(\w*)/)!;
  let at = 0;
  doc.descendants((node, pos) => {
    const offset = node.isText ? node.text!.indexOf(before + after) : -1;
    if (!at && offset >= 0) at = pos + offset + before.length;
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, at) });
}

const text = (state: EditorState) => markdown.serialize(state.doc.toJSON());

test("a block is a list item, not its list or first line", () => {
  const state = stateOf("- one\n- tw|o\n  - deep");
  const block = blockAt(state.selection.$from)!;
  assert.equal(block.node.type.name, "listItem");
  assert.equal(block.node.firstChild!.textContent, "two");
  assert.equal(blockAt(stateOf("- one\n  - de|ep").selection.$from)!.node.textContent, "deep");
});

test("a toggle's title belongs to the toggle", () => {
  const state = stateOf("<details>\n<summary>ti|tle</summary>\n\ninside\n\n</details>");
  assert.equal(blockAt(state.selection.$from)!.node.type.name, "details");
});

test("blocks move past their siblings and keep the cursor", () => {
  const state = stateOf("one\n\ntw|o\n\nthree");
  const up = state.apply(moveBlocks(state, -1)!);
  assert.equal(text(up), "two\n\none\n\nthree");
  assert.equal(up.selection.$from.parent.textContent, "two");
  const down = state.apply(moveBlocks(state, 1)!);
  assert.equal(text(down), "one\n\nthree\n\ntwo");
  assert.equal(down.selection.$from.parent.textContent, "two");
  assert.equal(moveBlocks(stateOf("on|e\n\ntwo"), -1), null);
});

test("list items move within their list", () => {
  const state = stateOf("- one\n- tw|o\n- three");
  assert.equal(text(state.apply(moveBlocks(state, -1)!)), "- two\n- one\n- three");
});

test("a selection across blocks moves and copies them together", () => {
  const base = stateOf("one\n\ntw|o\n\nthree\n\nfour");
  const state = base.apply(base.tr.setSelection(TextSelection.create(base.doc, base.selection.from, base.doc.content.size - 8)));
  assert.equal(text(state.apply(moveBlocks(state, -1)!)), "two\n\nthree\n\none\n\nfour");
  assert.equal(text(state.apply(duplicateBlocks(state)!)), "one\n\ntwo\n\nthree\n\ntwo\n\nthree\n\nfour");
});

test("duplicating selects the copy", () => {
  const state = stateOf("on|e\n\ntwo");
  const next = state.apply(duplicateBlocks(state)!);
  assert.equal(text(next), "one\n\none\n\ntwo");
  assert.equal(next.selection.from, state.selection.from + state.doc.firstChild!.nodeSize);
});

test("a whole selected block moves and copies", () => {
  const state = stateOf("one\n\ntwo", (doc) => NodeSelection.create(doc, doc.firstChild!.nodeSize));
  assert.equal(text(state.apply(moveBlocks(state, -1)!)), "two\n\none");
  assert.equal(text(state.apply(duplicateBlocks(state)!)), "one\n\ntwo\n\ntwo");
});

test("blocks are dropped between others, in and out of lists", () => {
  const state = stateOf("|one\n\n- a\n- b\n\ntwo");
  const doc = state.doc;
  const list = doc.child(1);
  const one = 0;
  const b = doc.child(0).nodeSize + 1 + list.child(0).nodeSize;
  const end = doc.content.size;
  assert.equal(text(state.apply(moveBlockTo(state, one, end)!)), "- a\n- b\n\ntwo\n\none");
  assert.equal(text(state.apply(moveBlockTo(state, one, b)!)), "- a\n- one\n- b\n\ntwo");
  const out = state.apply(moveBlockTo(state, b, end)!);
  assert.equal(text(out), "one\n\n- a\n\ntwo\n\n- b");
  assert.equal((out.selection as NodeSelection).node.type.name, "listItem");
  const listEnd = doc.child(0).nodeSize + list.nodeSize - 1;
  assert.equal(text(state.apply(moveBlockTo(state, one, listEnd)!)), "- a\n- b\n\none\n\ntwo");
  assert.equal(moveBlockTo(state, one, 0), null);
  assert.equal(moveBlockTo(state, one, doc.child(0).nodeSize), null);
});

test("a selected image is a block", () => {
  const state = stateOf("one\n\n![](a.png)", (doc) => NodeSelection.create(doc, doc.firstChild!.nodeSize));
  assert.equal(text(state.apply(moveBlocks(state, -1)!)), "![](a.png)\n\none");
});
