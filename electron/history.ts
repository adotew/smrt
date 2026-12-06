import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import git, { type CommitObject } from "isomorphic-git";

/**
 * Git history of the library, kept in a repository outside it (`gitdir`) with the library as the work tree, so the
 * library itself stays free of a `.git` folder. Text files (markdown, decks, quizzes, HTML pages and the notes and
 * annotations beside PDFs) are tracked as they are. PDFs are too big to commit on every change and agents may only
 * rename or move them, so only their paths are tracked: the `.manifest` file at the library's root lists every folder
 * and every PDF with a hash of its contents, and reverting a rename moves the PDF back.
 */

/** A commit as `log` lists it. */
export interface Entry {
  oid: string;
  message: string;
  author: string;
  /** Milliseconds since the epoch. */
  date: number;
}

export interface FileChange {
  path: string;
  status: "added" | "modified" | "deleted";
  /** Text before and after, for files under `maxShown` bytes. */
  before?: string;
  after?: string;
}

export interface Changes {
  entry: Entry;
  files: FileChange[];
  pdfs: { from?: string; to?: string }[];
  folders: { path: string; status: "added" | "deleted" }[];
}

export const MANIFEST = ".manifest";
const YOU = "Smrt";
const maxShown = 100_000;

/** Library-relative paths with forward slashes, as git keeps them. */
const toPosix = (file: string) => file.split(path.sep).join("/");

/** Whether git tracks the file itself: PDFs go in the manifest, and reading positions change too often to be worth a commit. */
export function tracked(file: string) {
  if (file === MANIFEST) return true;
  if (file.split("/").some((part) => part.startsWith("."))) return false;
  return !/\.(pdf|tmp)$/i.test(file) && !/\.position\.json$/i.test(file);
}

interface Manifest {
  folders: Set<string>;
  /** Path to content hash. */
  pdfs: Map<string, string>;
}

function parseManifest(text: string): Manifest {
  const manifest: Manifest = { folders: new Set(), pdfs: new Map() };
  for (const line of text.split("\n")) {
    const folder = /^folder (.+)$/.exec(line);
    const pdf = /^pdf ([0-9a-f]+) (.+)$/.exec(line);
    if (folder) manifest.folders.add(folder[1]);
    else if (pdf) manifest.pdfs.set(pdf[2], pdf[1]);
  }
  return manifest;
}

export function createHistory(libraryPath: string, gitdir: string) {
  fs.mkdirSync(libraryPath, { recursive: true });
  const dir = fs.realpathSync(libraryPath);
  const cache = {};
  const repo = { fs, dir, gitdir, cache };
  /** PDF hashes by path, reused while the size and modification time stay the same. */
  const hashes = new Map<string, { size: number; mtimeMs: number; hash: string }>();
  // Every operation reads and writes the index, so they run one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  };

  async function ready() {
    if (!fs.existsSync(path.join(gitdir, "HEAD"))) await git.init({ ...repo, defaultBranch: "main" });
  }

  function hashPDF(file: string) {
    const stat = fs.statSync(file);
    const known = hashes.get(file);
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.hash;
    const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").slice(0, 16);
    hashes.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, hash });
    return hash;
  }

  function writeManifest() {
    const lines: string[] = [];
    const visit = (folder: string) => {
      const entries = fs.readdirSync(path.join(dir, folder), { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const relative = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          lines.push(`folder ${relative}`);
          visit(relative);
        } else if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
          lines.push(`pdf ${hashPDF(path.join(dir, relative))} ${relative}`);
        }
      }
    };
    visit("");
    const text = lines.join("\n") + "\n";
    const file = path.join(dir, MANIFEST);
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
  }

  async function head() {
    try {
      return await git.resolveRef({ ...repo, ref: "HEAD" });
    } catch {
      return null;
    }
  }

  /** Commits whatever has changed since the last commit; returns null when nothing has. */
  async function snapshot(message: string, author: string) {
    await ready();
    writeManifest();
    const rows = await git.statusMatrix({ ...repo, filter: tracked });
    let changed = false;
    for (const [filepath, inHead, inWorkdir, inStage] of rows) {
      if (inHead === 1 && inWorkdir === 1 && inStage === 1) continue;
      changed = true;
      if (inWorkdir === 0) await git.remove({ ...repo, filepath });
      else await git.add({ ...repo, filepath });
    }
    if (!changed) return null;
    try {
      return await git.commit({ ...repo, message, author: { name: author, email: "" }, disallowEmpty: true });
    } catch (error) {
      if ((error as { code?: string }).code === "NoCommitError") return null;
      throw error;
    }
  }

  /** Path to blob id for every file in a commit's tree. */
  async function files(oid: string | undefined) {
    const found = new Map<string, string>();
    if (!oid) return found;
    const visit = async (treeOid: string, prefix: string) => {
      const { tree } = await git.readTree({ ...repo, oid: treeOid });
      for (const entry of tree) {
        const filepath = prefix ? `${prefix}/${entry.path}` : entry.path;
        if (entry.type === "tree") await visit(entry.oid, filepath);
        else if (entry.type === "blob") found.set(filepath, entry.oid);
      }
    };
    const { commit } = await git.readCommit({ ...repo, oid });
    await visit(commit.tree, "");
    return found;
  }

  const readText = async (oid: string) => Buffer.from((await git.readBlob({ ...repo, oid })).blob).toString("utf8");

  async function manifest(tree: Map<string, string>) {
    const oid = tree.get(MANIFEST);
    return parseManifest(oid ? await readText(oid) : "");
  }

  const toEntry = ({ oid, commit }: { oid: string; commit: CommitObject }): Entry => ({
    oid,
    message: commit.message.trim(),
    author: commit.author.name,
    date: commit.author.timestamp * 1000,
  });

  async function resolve(ref: string) {
    await ready();
    try {
      return await git.expandOid({ ...repo, oid: ref.trim() });
    } catch {
      throw new Error(`There's no change “${ref}” in the history.`);
    }
  }

  /** Newest first. */
  async function log(depth = 20): Promise<Entry[]> {
    await ready();
    if (!(await head())) return [];
    return (await git.log({ ...repo, depth })).map(toEntry);
  }

  async function show(ref: string): Promise<Changes> {
    const oid = await resolve(ref);
    const commit = await git.readCommit({ ...repo, oid });
    const [before, after] = await Promise.all([files(commit.commit.parent[0]), files(oid)]);
    const changed: FileChange[] = [];
    for (const filepath of new Set([...before.keys(), ...after.keys()])) {
      if (filepath === MANIFEST) continue;
      const [a, b] = [before.get(filepath), after.get(filepath)];
      if (a === b) continue;
      const change: FileChange = { path: filepath, status: !a ? "added" : !b ? "deleted" : "modified" };
      for (const [key, blob] of [["before", a], ["after", b]] as const) {
        if (!blob) continue;
        const text = await readText(blob);
        if (text.length <= maxShown) change[key] = text;
      }
      changed.push(change);
    }
    const [oldManifest, newManifest] = await Promise.all([manifest(before), manifest(after)]);
    return { entry: toEntry(commit), files: changed, ...manifestChanges(oldManifest, newManifest) };
  }

  /** PDFs that moved (paired by hash), appeared or disappeared, and folders that appeared or disappeared. */
  function manifestChanges(before: Manifest, after: Manifest) {
    const removed = [...before.pdfs].filter(([file, hash]) => after.pdfs.get(file) !== hash);
    const added = [...after.pdfs].filter(([file, hash]) => before.pdfs.get(file) !== hash);
    const pdfs: { from?: string; to?: string }[] = [];
    for (const [to, hash] of added) {
      const index = removed.findIndex(([, h]) => h === hash);
      if (index === -1) pdfs.push({ to });
      else pdfs.push({ from: removed.splice(index, 1)[0][0], to });
    }
    pdfs.push(...removed.map(([from]) => ({ from })));
    const folders = [
      ...[...after.folders].filter((f) => !before.folders.has(f)).map((f) => ({ path: f, status: "added" as const })),
      ...[...before.folders].filter((f) => !after.folders.has(f)).map((f) => ({ path: f, status: "deleted" as const })),
    ];
    return { pdfs, folders };
  }

  /** Removes `folder` and its parents up to the library while they're empty. */
  function pruneEmpty(folder: string) {
    while (folder !== dir && folder.startsWith(dir + path.sep)) {
      try {
        fs.rmdirSync(folder);
      } catch {
        return;
      }
      folder = path.dirname(folder);
    }
  }

  /**
   * Undoes one commit with a new one, like `git revert`. It refuses, changing nothing, when a file it would undo has
   * changed since. PDFs that a commit added or removed rather than moved can't be brought back, so they're skipped.
   */
  async function revert(ref: string, author: string) {
    const oid = await resolve(ref);
    const { commit } = await git.readCommit({ ...repo, oid });
    const parent = commit.parent[0];
    if (!parent) throw new Error("The first entry in the history records the library as it was, so it can't be undone.");
    await snapshot("Edits in Smrt", YOU);
    const [before, after, now] = await Promise.all([files(parent), files(oid), files((await head())!)]);
    const [oldManifest, newManifest, nowManifest] = await Promise.all([manifest(before), manifest(after), manifest(now)]);
    const { pdfs, folders } = manifestChanges(oldManifest, newManifest);

    const conflicts: string[] = [];
    const textFiles = [...new Set([...before.keys(), ...after.keys()])].filter(
      (file) => file !== MANIFEST && before.get(file) !== after.get(file),
    );
    for (const file of textFiles) if (now.get(file) !== after.get(file)) conflicts.push(file);
    const moves = pdfs.filter((pdf): pdf is { from: string; to: string } => !!pdf.from && !!pdf.to);
    for (const { from, to } of moves) {
      if (nowManifest.pdfs.get(to) !== newManifest.pdfs.get(to)) conflicts.push(to);
      else if (nowManifest.pdfs.has(from)) conflicts.push(from);
    }
    if (conflicts.length) {
      throw new Error(`These files have changed since, so the change wasn't undone: ${conflicts.join(", ")}`);
    }

    const target = (file: string) => path.join(dir, ...file.split("/"));
    for (const folder of folders.filter((f) => f.status === "deleted")) fs.mkdirSync(target(folder.path), { recursive: true });
    for (const { from, to } of moves) {
      fs.mkdirSync(path.dirname(target(from)), { recursive: true });
      fs.renameSync(target(to), target(from));
      // Reading positions aren't tracked, so they're moved along with their PDF.
      const position = (file: string) => target(file).replace(/\.pdf$/i, ".position.json");
      if (fs.existsSync(position(to))) fs.renameSync(position(to), position(from));
      pruneEmpty(path.dirname(target(to)));
    }
    for (const file of textFiles) {
      const blob = before.get(file);
      if (blob) {
        fs.mkdirSync(path.dirname(target(file)), { recursive: true });
        fs.writeFileSync(target(file), (await git.readBlob({ ...repo, oid: blob })).blob);
      } else {
        fs.rmSync(target(file), { force: true });
        pruneEmpty(path.dirname(target(file)));
      }
    }
    for (const folder of folders.filter((f) => f.status === "added")) pruneEmpty(target(folder.path));

    const skipped = pdfs.filter((pdf) => !pdf.from || !pdf.to).map((pdf) => (pdf.from ?? pdf.to)!);
    const reverted = await snapshot(`Revert “${commit.message.trim()}”`, author);
    return { commit: reverted, skipped };
  }

  return {
    /** The library-relative path of a file in the library. */
    relative: (file: string) => toPosix(path.relative(dir, file)),
    /** Commits pending edits as the person's own, runs `change`, then commits what it changed as `author`'s. */
    record: <T>(message: string, author: string, change: () => T | Promise<T>) =>
      serial(async () => {
        await snapshot("Edits in Smrt", YOU);
        let result: T;
        try {
          result = await change();
        } catch (error) {
          // A change that failed partway is still recorded, so whatever it did can be undone.
          await snapshot(message, author);
          throw error;
        }
        return { result, commit: await snapshot(message, author) };
      }),
    snapshot: (message = "Edits in Smrt", author = YOU) => serial(() => snapshot(message, author)),
    log: (depth?: number) => serial(() => log(depth)),
    show: (ref: string) => serial(() => show(ref)),
    revert: (ref: string, author: string) => serial(() => revert(ref, author)),
  };
}

export type History = ReturnType<typeof createHistory>;
