import type { Annotations, Notes } from "./library.ts";

/**
 * A fingerprint of a file's contents. An editor sends the one its changes started from along with a save, so the library
 * can tell whether the file has changed since. Both sides work it out from the contents, so reads needn't carry it.
 */
export function revisionOf(value: unknown) {
  // cyrb53: quick and synchronous, unlike crypto.subtle, which browsers also only offer over HTTPS. It guards against
  // accidents, not attacks.
  const text = JSON.stringify(value);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** Notes and annotations are saved without their empty entries, so those don't count as a difference. */
export const notesRevision = (notes: Notes) => revisionOf(Object.fromEntries(Object.entries(notes).filter(([, text]) => text)));
export const annotationsRevision = (annotations: Annotations) =>
  revisionOf(Object.fromEntries(Object.entries(annotations).filter(([, list]) => !Array.isArray(list) || list.length)));
