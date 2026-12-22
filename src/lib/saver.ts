import { useSyncExternalStore } from "react";
import type { SaveResult } from "../../electron/library.ts";
import { revisionOf } from "../../electron/revision.ts";

/** A call that never reached the web app's server, or got no answer; it's worth trying again. */
export class Unreachable extends Error {}

type Status = "saving" | "retrying" | "refused";

interface SavingState {
  /** What to say about unsaved changes; null while all is well. Saves on their way aren't worth a word. */
  problem: "retrying" | "refused" | null;
  /** The file that changed elsewhere while it was edited here, and how to answer which version to keep. */
  conflict: { name: string; choose: (keep: "mine" | "theirs") => void } | null;
}

/** Savers with something unsaved. They stay here after their editor closes, until it's saved. */
const savers = new Map<{ flush: () => Promise<void> }, Status>();
const conflicts: NonNullable<SavingState["conflict"]>[] = [];
let state: SavingState = { problem: null, conflict: null };
const listeners = new Set<() => void>();

function changed() {
  const all = [...savers.values()];
  const problem = all.includes("retrying") ? "retrying" : all.includes("refused") ? "refused" : null;
  const conflict = conflicts[0] ?? null;
  if (problem === state.problem && conflict === state.conflict) return;
  state = { problem, conflict };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether changes are failing to save, and the conflict to ask about; components/Saving.tsx shows both. */
export const useSaving = () => useSyncExternalStore(subscribe, () => state);

/** Whether anything would be lost if the page went away now. */
export const hasUnsaved = () => savers.size > 0;

/** Saves everything that is waiting, and tries failed saves again now. */
export function flushAll() {
  for (const saver of [...savers.keys()]) saver.flush().catch(() => {});
}

function askWhichToKeep(name: string) {
  return new Promise<"mine" | "theirs">((resolve) => {
    const conflict = {
      name,
      choose(keep: "mine" | "theirs") {
        conflicts.splice(conflicts.indexOf(conflict), 1);
        changed();
        resolve(keep);
      },
    };
    conflicts.push(conflict);
    changed();
  });
}

export interface SaverOptions<T> {
  /** The file's name, for the question which version to keep. */
  name: string;
  /** What to save, read when a save starts; null when nothing is loaded. */
  current: () => T | null;
  write: (value: T, base: string | undefined) => Promise<SaveResult>;
  read: () => Promise<T>;
  /** Shows the other version, once chosen over this one. */
  show: (theirs: T) => void;
  onerror: (error: unknown) => void;
  revision?: (value: T) => string;
  /** For tests. */
  delays?: number[];
  ask?: (name: string) => Promise<"mine" | "theirs">;
}

/**
 * Saves one file's edits. Saves run one after another, so an older one never lands last. One that can't reach the server
 * is tried again until it does, and one that finds the file changed since the edit started asks which version to keep.
 */
export function createSaver<T>({
  name,
  current,
  write,
  read,
  show,
  onerror,
  revision = revisionOf,
  delays = [1000, 2000, 4000, 8000, 15_000],
  ask = askWhichToKeep,
}: SaverOptions<T>) {
  /** The revision on disk that the edits here started from. */
  let base: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: { value: T } | undefined;
  let running = false;
  let retrying = false;
  /** The latest edits were turned down, such as because the file is gone. */
  let refused = false;
  let closed = false;
  let edits = 0;
  /** Ends the wait before the next try. */
  let retry: (() => void) | undefined;
  let flushes: { resolve: () => void; reject: (error: unknown) => void }[] = [];
  let idles: (() => void)[] = [];

  function report() {
    const status: Status | null =
      retrying ? "retrying" : running || next || timer !== undefined ? "saving" : refused ? "refused" : null;
    if (status) savers.set(saver, status);
    else savers.delete(saver);
    changed();
    if (status) return;
    for (const resolve of idles.splice(0)) resolve();
  }

  /** Runs `call` until it reaches the server. */
  async function reach<R>(call: () => Promise<R>) {
    for (let tries = 0; ; tries++) {
      try {
        const result = await call();
        retrying = false;
        report();
        return result;
      } catch (error) {
        if (!(error instanceof Unreachable)) {
          retrying = false;
          throw error;
        }
        retrying = true;
        report();
        // Whoever waits for this save, such as a rename, needs to hear that it won't land soon.
        for (const flush of flushes.splice(0)) flush.reject(error);
        await new Promise<void>((resolve) => {
          const wait = setTimeout(resolve, delays[Math.min(tries, delays.length - 1)]);
          retry = () => {
            clearTimeout(wait);
            resolve();
          };
        });
        retry = undefined;
      }
    }
  }

  async function run() {
    if (running) return;
    running = true;
    report();
    while (next) {
      const { value } = next;
      next = undefined;
      refused = false;
      try {
        if ((await reach(() => write(value, base))) === "saved") {
          base = revision(value);
          continue;
        }
        const theirs = await reach(read);
        const before = base;
        base = revision(theirs);
        // It may have changed back in the meantime.
        if (base === before || (await ask(name)) === "mine") {
          next ??= { value };
          continue;
        }
        clearTimeout(timer);
        timer = undefined;
        next = undefined;
        show(theirs);
      } catch (error) {
        refused = !closed;
        onerror(error);
      }
    }
    running = false;
    report();
    for (const flush of flushes.splice(0)) flush.resolve();
  }

  function start() {
    clearTimeout(timer);
    timer = undefined;
    const value = current();
    if (value != null) next = { value };
    if (next) void run();
    else report();
  }

  const saver = {
    /** Notes what is on disk, once it's shown here. */
    loaded(value: T) {
      base = revision(value);
    },
    /** Saves what `current` gives, after `delay` milliseconds without another change. */
    save(delay = 0) {
      edits++;
      clearTimeout(timer);
      if (!delay) return start();
      timer = setTimeout(start, delay);
      report();
    },
    /** Saves what is waiting now. Rejects when the server can't be reached, though tries go on. */
    flush() {
      if (timer !== undefined) start();
      if (!running) return Promise.resolve();
      retry?.();
      return new Promise<void>((resolve, reject) => flushes.push({ resolve, reject }));
    },
    /** Saves what is waiting as the editor closes. */
    close() {
      closed = true;
      saver.flush().catch(() => {});
      refused = false;
      report();
    },
    /** Resolves once nothing here is unsaved. */
    idle: () => (savers.has(saver) ? new Promise<void>((resolve) => idles.push(resolve)) : Promise.resolve()),
    /** Goes up with every edit, to tell whether any were made while waiting for something. */
    edits: () => edits,
  };
  return saver;
}

export type Saver<T> = ReturnType<typeof createSaver<T>>;
