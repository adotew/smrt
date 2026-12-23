import { useSyncExternalStore } from "react";
import type { SaveResult } from "../../server/library/library.ts";
import { revisionOf } from "../../server/library/revision.ts";

export class Unreachable extends Error {}

type Status = "saving" | "retrying" | "refused";

interface SavingState {
  problem: "retrying" | "refused" | null;
  conflict: { name: string; choose: (keep: "mine" | "theirs") => void } | null;
}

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

export const useSaving = () => useSyncExternalStore(subscribe, () => state);

export const hasUnsaved = () => savers.size > 0;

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
  name: string;
  current: () => T | null;
  write: (value: T, base: string | undefined) => Promise<SaveResult>;
  read: () => Promise<T>;
  show: (theirs: T) => void;
  onerror: (error: unknown) => void;
  revision?: (value: T) => string;
  delays?: number[];
  ask?: (name: string) => Promise<"mine" | "theirs">;
}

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
  let base: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: { value: T } | undefined;
  let running = false;
  let retrying = false;
  let refused = false;
  let closed = false;
  let edits = 0;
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
    loaded(value: T) {
      base = revision(value);
    },
    save(delay = 0) {
      edits++;
      clearTimeout(timer);
      if (!delay) return start();
      timer = setTimeout(start, delay);
      report();
    },
    flush() {
      if (timer !== undefined) start();
      if (!running) return Promise.resolve();
      retry?.();
      return new Promise<void>((resolve, reject) => flushes.push({ resolve, reject }));
    },
    close() {
      closed = true;
      saver.flush().catch(() => {});
      refused = false;
      report();
    },
    idle: () => (savers.has(saver) ? new Promise<void>((resolve) => idles.push(resolve)) : Promise.resolve()),
    edits: () => edits,
  };
  return saver;
}

export type Saver<T> = ReturnType<typeof createSaver<T>>;
