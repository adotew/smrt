/** A box in CSS pixels. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The shown tab: its box's sides, as far as its strip shows them, the top of its shape, and its curves out into the
 * pane, which its box makes room for. */
export interface Tab {
  left: number;
  right: number;
  top: number;
  curveLeft: number;
  curveRight: number;
}

/** The radius of the tab's top corners. */
const TAB_RADIUS = 10;
/** The edge's width on the sides, and along the tops, which face the light. */
const SIDE = 1;
const TOP = 2;

const round = (n: number) => Math.round(n * 100) / 100;
const point = (x: number, y: number) => `${round(x)} ${round(y)}`;
const line = (x: number, y: number) => `L${point(x, y)}`;
/** A quarter of an ellipse, clockwise for corners that turn outward and anticlockwise for curves that turn in. */
const arc = (rx: number, ry: number, clockwise: boolean, x: number, y: number) =>
  `A${round(rx)} ${round(ry)} 0 0 ${clockwise ? 1 : 0} ${point(x, y)}`;

/**
 * The lit edge round a pane with corners of `radius` and its shown tab, as one ring for an SVG path filled by the
 * even-odd rule, so the two share one unbroken line with no seams to line up. The ring lies just inside the outline, a
 * pixel wide on the sides and thicker along the tops, its corners tapering from one to the other as a border's do. It
 * runs down the pane's sides to its bottom, with nothing along that, for a mask to fade out.
 *
 * A tab whose box starts flush with the pane's side runs straight down into it, which `joined` says, for the pane's
 * corner to be square there. A tab the pane can't fit is left out. `shape` is the outline alone, the pane and its tab
 * as one shape, for the light that falls inside it.
 */
export function paneEdge(pane: Box, tab: Tab | null, radius: number) {
  const { left: x0, right: x1, top: y0, bottom: y1 } = pane;
  // Kept to the pane, and joined to a side it reaches.
  const left = Math.max(tab?.left ?? x0, x0);
  const right = Math.min(tab?.right ?? x1, x1);
  const joinedLeft = left - x0 < 1;
  const joinedRight = x1 - right < 1;
  const curveLeft = tab?.curveLeft ?? 0;
  const curveRight = tab?.curveRight ?? 0;
  const sideLeft = joinedLeft ? x0 : left + curveLeft;
  const sideRight = joinedRight ? x1 : right - curveRight;
  const fits = tab && sideRight - sideLeft >= 2 * TAB_RADIUS && y0 - tab.top >= Math.max(curveLeft, curveRight) + TAB_RADIUS;
  const top = fits ? tab.top : null;

  // The outline offset inward by `side` on the sides and `tops` along the tops: by nothing for the ring's outer edge.
  function outline(side: number, tops: number) {
    // Outward corners shrink by the widths either side of them, as a border's inner corners do.
    const corner = (r: number) => {
      const x = Math.max(r, side);
      const y = Math.max(r, tops);
      return { x, y, rx: x - side, ry: y - tops };
    };
    const path = [`M${point(x0 + side, y1)}`];
    if (top === null) {
      const c = corner(radius);
      path.push(line(x0 + side, y0 + c.y), arc(c.rx, c.ry, true, x0 + c.x, y0 + tops));
      path.push(line(x1 - c.x, y0 + tops), arc(c.rx, c.ry, true, x1 - side, y0 + c.y));
    } else {
      if (!joinedLeft) {
        // A pane corner shrinks to fit beside a tab close to it.
        const c = corner(Math.min(radius, left - x0));
        path.push(line(x0 + side, y0 + c.y), arc(c.rx, c.ry, true, x0 + c.x, y0 + tops), line(left, y0 + tops));
        path.push(arc(curveLeft + side, curveLeft + tops, false, sideLeft + side, y0 - curveLeft));
      }
      const t = corner(TAB_RADIUS);
      path.push(line(sideLeft + side, top + t.y), arc(t.rx, t.ry, true, sideLeft + t.x, top + tops));
      path.push(line(sideRight - t.x, top + tops), arc(t.rx, t.ry, true, sideRight - side, top + t.y));
      if (!joinedRight) {
        const c = corner(Math.min(radius, x1 - right));
        path.push(line(sideRight - side, y0 - curveRight), arc(curveRight + side, curveRight + tops, false, right, y0 + tops));
        path.push(line(x1 - c.x, y0 + tops), arc(c.rx, c.ry, true, x1 - side, y0 + c.y));
      }
    }
    path.push(line(x1 - side, y1), "Z");
    return path.join("");
  }

  const shape = outline(0, 0);
  return { path: shape + outline(SIDE, TOP), shape, joined: top !== null && joinedLeft };
}
