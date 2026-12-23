const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
const segments = (path: string) => path.split("/").filter(Boolean);

export function relativeLink(from: string, to: string) {
  const base = segments(dirname(from));
  const target = segments(to);
  let shared = 0;
  while (shared < base.length && shared < target.length - 1 && base[shared] === target[shared]) shared++;
  const up = base.slice(shared).map(() => "..");
  return [...up, ...target.slice(shared)].map((part) => (part === ".." ? part : encodeURIComponent(part))).join("/");
}

export const isExternal = (href: string) => /^[a-z][a-z\d+.-]*:/i.test(href);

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

export function linkLabel(href: string) {
  if (isExternal(href)) return href;
  let name = href.split(/[?#]/)[0].split("/").pop() ?? href;
  try {
    name = decodeURIComponent(name);
  } catch {}
  return name.replace(/\.(md|pdf|cards|quiz|html)$/i, "");
}
