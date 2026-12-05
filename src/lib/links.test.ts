import assert from "node:assert/strict";
import test from "node:test";
import { isExternal, linkLabel, relativeLink, resolveLink } from "./links.ts";

const library = "/Users/me/Library";

test("links between files are relative and encoded", () => {
  assert.equal(relativeLink(`${library}/Notes/A.md`, `${library}/Notes/Reading List.md`), "Reading%20List.md");
  assert.equal(relativeLink(`${library}/Notes/A.md`, `${library}/Books/Deep/B.pdf`), "../Books/Deep/B.pdf");
  assert.equal(relativeLink(`${library}/Notes/Sub/A.md`, `${library}/Notes/C#.md`), "../C%23.md");
  // A folder named like the file it holds is still a folder.
  assert.equal(relativeLink(`${library}/X/A.md`, `${library}/X.md`), "../X.md");
});

test("relative links resolve back to the file", () => {
  const from = `${library}/Notes/Sub/A.md`;
  for (const to of [`${library}/Notes/Reading List.md`, `${library}/Books/Deep/B.pdf`, `${library}/Notes/Sub/C#.md`]) {
    assert.equal(resolveLink(from, relativeLink(from, to)), to);
  }
  assert.equal(resolveLink(from, "./B.md#heading"), `${library}/Notes/Sub/B.md`);
  assert.equal(resolveLink(from, "https://example.com"), null);
  assert.equal(resolveLink(from, "#heading"), null);
  assert.equal(resolveLink(from, "/etc/hosts"), null);
});

test("links read as names", () => {
  assert.equal(linkLabel("../Books/Deep%20Work.pdf"), "Deep Work");
  assert.equal(linkLabel("https://example.com/a"), "https://example.com/a");
  assert.equal(isExternal("mailto:a@b.c"), true);
  assert.equal(isExternal("Notes.md"), false);
});
