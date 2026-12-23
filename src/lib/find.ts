export interface PageText {
  items: string[];
  starts: number[];
  text: string;
}

export interface Match {
  page: number;
  start: number;
  end: number;
}

const fold = (text: string) => {
  const lower = text.toLowerCase();
  return lower.length === text.length ? lower : text;
};

export function pageText(items: readonly object[]): PageText {
  const page: PageText = { items: [], starts: [], text: "" };
  for (const item of items) {
    if (!("str" in item) || typeof item.str !== "string") continue;
    page.items.push(item.str);
    page.starts.push(page.text.length);
    page.text += fold(item.str);
    if ("hasEOL" in item && item.hasEOL) page.text += " ";
  }
  return page;
}

export function findMatches(pages: PageText[], query: string): Match[] {
  const needle = fold(query);
  if (!needle.trim()) return [];
  return pages.flatMap(({ text }, page) => {
    const matches: Match[] = [];
    for (let start = text.indexOf(needle); start >= 0; start = text.indexOf(needle, start + needle.length)) {
      matches.push({ page, start, end: start + needle.length });
    }
    return matches;
  });
}

export function locate(page: PageText, offset: number, end = false): [item: number, offset: number] | null {
  for (let i = 0; i < page.items.length; i++) {
    const from = page.starts[i];
    const to = from + page.items[i].length;
    if (end ? offset > from && offset <= to : offset >= from && offset < to) return [i, offset - from];
  }
  return null;
}

export function matchRange(page: PageText, spans: readonly HTMLElement[], match: Match): Range | null {
  let start = locate(page, match.start);
  const end = locate(page, match.end, true);
  if (!start) {
    const next = page.starts.findIndex((from) => from > match.start);
    start = next >= 0 ? [next, 0] : null;
  }
  const startNode = start && spans[start[0]]?.firstChild;
  const endNode = end && spans[end[0]]?.firstChild;
  if (!start || !end || !startNode || !endNode) return null;
  const range = document.createRange();
  range.setStart(startNode, start[1]);
  range.setEnd(endNode, end[1]);
  return range.collapsed ? null : range;
}
