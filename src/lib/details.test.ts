import assert from "node:assert/strict";
import test from "node:test";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { Details, DetailsContent, DetailsSummary } from "./details.ts";

test("toggles, nested ones too, round-trip as <details>", () => {
  const markdown = new MarkdownManager({ extensions: [StarterKit, Details, DetailsSummary, DetailsContent] });
  const source = [
    "<details>\n<summary>Toggle **bold**</summary>",
    "inside\n\n- a",
    "<details open>\n<summary>nested</summary>",
    "deep",
    "</details>",
    "</details>",
    "after",
  ].join("\n\n");
  const doc = markdown.parse(source);
  assert.equal(doc.content?.[0]?.type, "details");
  assert.equal(markdown.serialize(doc), source);
  const crlfDoc = markdown.parse(source.replaceAll("\n", "\r\n"));
  assert.equal(crlfDoc.content?.[0]?.type, "details");
  assert.equal(markdown.serialize(crlfDoc), source);
});

test("toggle headings round-trip as a heading in the summary", () => {
  const markdown = new MarkdownManager({ extensions: [StarterKit, Details, DetailsSummary, DetailsContent] });
  const source = "<details open>\n<summary><h2>Section **one**</h2></summary>\n\ninside\n\n</details>";
  const doc = markdown.parse(source);
  assert.equal(doc.content?.[0]?.content?.[0]?.attrs?.level, 2);
  assert.equal(markdown.serialize(doc), source);
});
