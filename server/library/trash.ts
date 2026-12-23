import fs from "node:fs";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;

async function moveAcross(from: string, to: string) {
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await fs.promises.cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await fs.promises.rm(from, { recursive: true });
  }
}

export function createTrash(libraryPath: string, trashPath: string) {
  return async function trash(file: string) {
    const relative = path.relative(fs.realpathSync(libraryPath), file);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("That file is outside the library.");
    const when = new Date().toISOString().slice(0, 19).replaceAll(":", "-") + "Z";
    let target = path.join(trashPath, when, relative);
    for (let n = 2; fs.existsSync(target); n++) target = path.join(trashPath, `${when} ${n}`, relative);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await moveAcross(file, target);
  };
}

export async function emptyTrash(trashPath: string, days: number, now = Date.now()) {
  for (const name of await fs.promises.readdir(trashPath).catch(() => [])) {
    const when = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z( \d+)?$/.exec(name);
    if (!when) continue;
    const age = now - Date.parse(`${when[1]}T${when[2]}:${when[3]}:${when[4]}Z`);
    if (age > days * DAY) await fs.promises.rm(path.join(trashPath, name), { recursive: true, force: true });
  }
}

export async function clearVersions(versionsPath: string, days: number, now = Date.now()) {
  for (const name of await fs.promises.readdir(versionsPath).catch(() => [])) {
    if (!/^[\w-]+\.pdf$/.test(name)) continue;
    const file = path.join(versionsPath, name);
    if (now - (await fs.promises.stat(file)).mtimeMs > days * DAY) await fs.promises.rm(file, { force: true });
  }
}
