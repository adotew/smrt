import assert from "node:assert/strict";
import test from "node:test";
import { paneEdge } from "./paneEdge.ts";

const pane = { left: 0, top: 36, right: 400, bottom: 300 };
const tab = (left: number, right: number, curveLeft = 12) => ({ left, right, top: 6, curveLeft, curveRight: 12 });

/** Every point the path passes through, leaving out arcs' radii and flags. */
function points(path: string) {
  return [...path.matchAll(/([MLA])([^MLAZ]*)/g)].map(([, command, args]) => {
    const n = args.trim().split(/\s+/).map(Number);
    return command === "A" ? n.slice(5) : n;
  });
}

test("a pane without a tab is a rounded ring, open at the bottom", () => {
  const { path, joined } = paneEdge(pane, null, 10);
  assert.equal(path.match(/M/g)?.length, 2);
  assert.ok(path.startsWith("M0 300L0 46A10 10 0 0 1 10 36"));
  assert.equal(joined, false);
});

test("a tab curves out into the pane's top on both sides", () => {
  const { path, joined } = paneEdge(pane, tab(100, 200), 10);
  assert.ok(path.includes("L100 36A12 12 0 0 0 112 24"));
  assert.ok(path.includes("L188 24A12 12 0 0 0 200 36"));
  assert.equal(joined, false);
});

test("a tab flush with the pane's side runs straight down into it", () => {
  const { path, joined } = paneEdge(pane, tab(0, 120, 0), 10);
  assert.ok(path.startsWith("M0 300L0 16A10 10 0 0 1 10 6"));
  assert.equal(joined, true);
});

test("a tab that doesn't fit is left out", () => {
  assert.equal(paneEdge(pane, tab(100, 130), 10).path, paneEdge(pane, null, 10).path);
  assert.equal(paneEdge(pane, tab(300, 250), 10).path, paneEdge(pane, null, 10).path);
});

test("the edge stays inside the pane and below the tab's top", () => {
  for (const shown of [tab(-40, 80), tab(4, 120, 0), tab(5, 120), tab(330, 460), tab(150, 400)]) {
    for (const [x, y] of points(paneEdge(pane, shown, 10).path)) {
      assert.ok(x >= 0 && x <= 400 && y >= 6 && y <= 300, `${x} ${y} for ${JSON.stringify(shown)}`);
    }
  }
});
