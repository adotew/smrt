import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const SQLITE_BUSY = 5;

export async function withLock<T>(file: string, run: () => T | Promise<T>, timeout = 120_000): Promise<T> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file, { timeout });
  try {
    try {
      database.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number }).errcode !== SQLITE_BUSY) throw error;
      throw new Error("Other smrt commands are still changing the library, so nothing was done. Try again.");
    }
    return await run();
  } finally {
    database.close();
  }
}
