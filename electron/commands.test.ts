import assert from "node:assert/strict";
import { test } from "node:test";
import { commandFor, commandList, formatAccelerator, type CommandInfo } from "./commands.ts";

test("formats accelerators the way macOS menus show them", () => {
  assert.equal(formatAccelerator("Shift+CmdOrCtrl+P", true), "⇧⌘P");
  assert.equal(formatAccelerator("CmdOrCtrl+Shift+N", true), "⇧⌘N");
  assert.equal(formatAccelerator("Alt+CmdOrCtrl+Down", true), "⌥⌘↓");
  assert.equal(formatAccelerator("Ctrl+Cmd+H", true), "⌃⌘H");
  assert.equal(formatAccelerator("CmdOrCtrl+\\", true), "⌘\\");
  assert.equal(formatAccelerator("CmdOrCtrl+=", true), "⌘=");
});

test("formats accelerators with names elsewhere", () => {
  assert.equal(formatAccelerator("Shift+CmdOrCtrl+P", false), "Ctrl+Shift+P");
  assert.equal(formatAccelerator("Alt+CmdOrCtrl+G", false), "Ctrl+Alt+G");
  assert.equal(formatAccelerator("CmdOrCtrl++", false), "Ctrl++");
});

test("gives no two commands the same shortcut", () => {
  for (const mac of [true, false]) {
    const seen = new Map<string, string>();
    for (const [id, info] of Object.entries(commandList(mac)) as [string, CommandInfo][]) {
      for (const accelerator of [info.accelerator, info.inBrowser]) {
        if (!accelerator) continue;
        const shown = formatAccelerator(accelerator, mac);
        assert.ok(!seen.has(shown), `${id} and ${seen.get(shown)} both use ${shown}`);
        seen.set(shown, id);
      }
    }
  }
});

test("finds the command a key press runs in the browser", () => {
  const press = (keys: string, key: string, code: string, mac = true) =>
    commandFor(
      {
        key,
        code,
        metaKey: keys.includes("⌘"),
        ctrlKey: keys.includes("⌃"),
        altKey: keys.includes("⌥"),
        shiftKey: keys.includes("⇧"),
      },
      mac,
    );
  assert.equal(press("⌘", "p", "KeyP"), "quickOpen");
  assert.equal(press("⇧⌘", "P", "KeyP"), "commandPalette");
  assert.equal(press("⌃", "p", "KeyP", false), "quickOpen");
  assert.equal(press("⌃", "p", "KeyP"), null);
  assert.equal(press("", "p", "KeyP"), null);
  // Both the usual shortcut, for browsers that pass it on, and the one they don't keep.
  assert.equal(press("⌘", "w", "KeyW"), "closeTab");
  assert.equal(press("⌃⌘", "w", "KeyW"), "closeTab");
  // Option types a symbol.
  assert.equal(press("⌥⌘", "˜", "KeyN"), "newFolder");
  assert.equal(press("⌥⌘", "ArrowDown", "ArrowDown"), "nextPage");
  for (const keys of ["⌘", "⇧⌘"]) assert.equal(press(keys, "+", "Equal"), "zoomIn");
  assert.equal(press("⌘", "=", "Equal"), "zoomIn");
  // A German keyboard: Z and Y swapped, "+" where "]" is, and ")" and "=" on the digits.
  assert.equal(press("⌘", "z", "KeyY"), "undo");
  assert.equal(press("⌘", "y", "KeyZ"), null);
  assert.equal(press("⌘", "+", "BracketRight"), "zoomIn");
  assert.equal(press("⌃⌘", "+", "BracketRight"), "nextTab");
  assert.equal(press("⇧⌘", "*", "BracketRight"), "nextTab");
});
