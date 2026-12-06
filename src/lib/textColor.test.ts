import assert from "node:assert/strict";
import test from "node:test";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { TextColorMark } from "./textColor.ts";

const markdown = new MarkdownManager({ extensions: [StarterKit, TextColorMark] });
const roundTrip = (source: string) => markdown.serialize(markdown.parse(source));

test("coloured text round-trips as a span", () => {
  const source = 'This is <span data-color="red">important</span> and <span data-color="blue" data-bg="yellow">this too</span>.';
  const doc = markdown.parse(source);
  const marked = doc.content?.[0]?.content?.find((node) => node.text === "important");
  assert.deepEqual(marked?.marks?.[0], { type: "textColor", attrs: { color: "red", bg: null } });
  assert.equal(markdown.serialize(doc), source);
});

test("formatting inside and around colours survives", () => {
  assert.equal(roundTrip('<span data-bg="green">a **bold** word</span>'), '<span data-bg="green">a **bold** word</span>');
  assert.equal(roundTrip('**<span data-color="pink">bold pink</span>**'), '**<span data-color="pink">bold pink</span>**');
});

test("unknown colours are dropped", () => {
  assert.equal(roundTrip('<span data-color="red" data-bg="chartreuse">text</span>'), '<span data-color="red">text</span>');
});
