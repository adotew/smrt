import assert from "node:assert/strict";
import test from "node:test";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { CodeBlock } from "./codeBlock.ts";
import { Visual } from "./visual.ts";

const markdown = new MarkdownManager({ extensions: [StarterKit.configure({ codeBlock: false }), CodeBlock, Visual] });

test("visuals round-trip as html live blocks", () => {
  const html = '<canvas id="c"></canvas>\n\n<script>\n  draw(document.getElementById("c"));\n</script>';
  const source = `Before\n\n\`\`\`html live\n${html}\n\`\`\`\n\nAfter`;
  const doc = markdown.parse(source);
  assert.equal(doc.content?.[1]?.type, "visual");
  assert.equal(doc.content?.[1]?.attrs?.html, html);
  assert.equal(markdown.serialize(doc), source);
});

test("plain html blocks stay code", () => {
  const doc = markdown.parse("```html\n<p>hi</p>\n```");
  assert.equal(doc.content?.[0]?.type, "codeBlock");
});

test("backticks inside get a longer fence", () => {
  const html = "<script>\nconst s = `a ${1}`;\nconst t = ```;\n</script>";
  const doc = { type: "doc", content: [{ type: "visual", attrs: { html } }] };
  const saved = markdown.serialize(doc);
  assert.equal(saved, `\`\`\`\`html live\n${html}\n\`\`\`\``);
  assert.equal(markdown.parse(saved).content?.[0]?.attrs?.html, html);
});

test("an empty visual round-trips", () => {
  const doc = markdown.parse("```html live\n```");
  assert.equal(doc.content?.[0]?.type, "visual");
  assert.equal(doc.content?.[0]?.attrs?.html, "");
});
