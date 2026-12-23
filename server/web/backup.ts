import fs from "node:fs";
import path from "node:path";

export interface BackupState {
  last: string | null;
  overdue: boolean;
}

export function backupState(configPath: string, now = Date.now()): BackupState | null {
  if (!fs.existsSync(path.join(configPath, "env"))) return null;
  let last: string | null = null;
  try {
    last = fs.readFileSync(path.join(configPath, "last-success"), "utf8").trim();
  } catch {}
  const at = last ? Date.parse(last) : NaN;
  if (Number.isNaN(at)) return { last: null, overdue: true };
  return { last, overdue: now - at > 50 * 60 * 60 * 1000 };
}
