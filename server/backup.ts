import fs from "node:fs";
import path from "node:path";

export interface BackupState {
  /** When the last backup worked, as an ISO date; null when none has. */
  last: string | null;
  /** Two nights have gone by without one. */
  overdue: boolean;
}

/** How the server's backups (scripts/backup.sh) are doing; null when they aren't set up. */
export function backupState(configPath: string, now = Date.now()): BackupState | null {
  if (!fs.existsSync(path.join(configPath, "env"))) return null;
  let last: string | null = null;
  try {
    last = fs.readFileSync(path.join(configPath, "last-success"), "utf8").trim();
  } catch {
    // None has worked yet.
  }
  const at = last ? Date.parse(last) : NaN;
  if (Number.isNaN(at)) return { last: null, overdue: true };
  return { last, overdue: now - at > 50 * 60 * 60 * 1000 };
}
