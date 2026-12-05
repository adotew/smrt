/** Links between files are relative markdown links, so they keep working in other apps and on GitHub. */

// shortcut: paths are taken to use "/", as on macOS, the only platform built; Windows paths would need their "\" handled.

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
const segments = (path: string) => path.split("/").filter(Boolean);

/** The link from the file at `from` to the file at `to`, both absolute, with each part percent-encoded. */
export function relativeLink(from: string, to: string) {
  const base = segments(dirname(from));
  const target = segments(to);
  let shared = 0;
  while (shared < base.length && shared < target.length - 1 && base[shared] === target[shared]) shared++;
  const up = base.slice(shared).map(() => "..");
  return [...up, ...target.slice(shared)].map((part) => (part === ".." ? part : encodeURIComponent(part))).join("/");
}

/** Whether `href` points somewhere outside the library, like a website or an email address. */
export const isExternal = (href: string) => /^[a-z][a-z\d+.-]*:/i.test(href);

/** The absolute path a relative link in the file at `from` points to, or null for other kinds of link. */
export function resolveLink(from: string, href: string) {
  const path = href.split(/[?#]/)[0];
  if (!path || isExternal(href) || path.startsWith("/")) return null;
  const parts = segments(dirname(from));
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") {
      try {
        parts.push(decodeURIComponent(part));
      } catch {
        parts.push(part);
      }
    }
  }
  return `/${parts.join("/")}`;
}

/** A link as people read it: decoded, and for files just the name without its folder or extension. */
export function linkLabel(href: string) {
  if (isExternal(href)) return href;
  let name = href.split(/[?#]/)[0].split("/").pop() ?? href;
  try {
    name = decodeURIComponent(name);
  } catch {
    // Shown as written.
  }
  return name.replace(/\.(md|pdf|cards|quiz|html)$/i, "");
}
