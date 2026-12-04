import assert from "node:assert/strict";
import { test } from "node:test";
import { commandList, formatAccelerator } from "./commands.ts";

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
    for (const [id, info] of Object.entries(commandList(mac))) {
      if (!("accelerator" in info)) continue;
      const shown = formatAccelerator(info.accelerator, mac);
      assert.ok(!seen.has(shown), `${id} and ${seen.get(shown)} both use ${shown}`);
      seen.set(shown, id);
    }
  }
});
