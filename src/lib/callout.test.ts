import assert from "node:assert/strict";
import test from "node:test";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Callout } from "./callout.ts";

const markdown = new MarkdownManager({ extensions: [StarterKit, Callout, TableKit] });

test("callouts round-trip as GitHub alerts", () => {
  const source = ["> [!WARNING]\n> Careful **here**.\n>\n> - one\n> - two", "after"].join("\n\n");
  const doc = markdown.parse(source);
  assert.equal(doc.content?.[0]?.type, "callout");
  assert.equal(doc.content?.[0]?.attrs?.kind, "warning");
  assert.equal(doc.content?.[0]?.content?.length, 2);
  assert.equal(markdown.serialize(doc), source);
});

test("an empty callout keeps a line to type in", () => {
  const doc = markdown.parse("> [!TIP]");
  assert.equal(doc.content?.[0]?.content?.[0]?.type, "paragraph");
  assert.equal(markdown.serialize(doc), "> [!TIP]\n>");
});

test("plain quotes stay quotes", () => {
  const doc = markdown.parse("> just a quote\n> [!NOTE] in the middle");
  assert.equal(doc.content?.[0]?.type, "blockquote");
});

test("tables and code languages round-trip", () => {
  const table = "| Term | Meaning |\n| --- | --- |\n| a | first |\n| b | second |";
  const doc = markdown.parse(table);
  assert.equal(doc.content?.[0]?.type, "table");
  assert.equal(markdown.parse(markdown.serialize(doc)).content?.[0]?.content?.length, 3);
  const code = "```python\nprint(1)\n```";
  assert.equal(markdown.serialize(markdown.parse(code)), code);
});
