export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Tab {
  left: number;
  right: number;
  top: number;
  curveLeft: number;
  curveRight: number;
}

const TAB_RADIUS = 10;
const SIDE = 1;
const TOP = 2;

const round = (n: number) => Math.round(n * 100) / 100;
const point = (x: number, y: number) => `${round(x)} ${round(y)}`;
const line = (x: number, y: number) => `L${point(x, y)}`;
const arc = (rx: number, ry: number, clockwise: boolean, x: number, y: number) =>
  `A${round(rx)} ${round(ry)} 0 0 ${clockwise ? 1 : 0} ${point(x, y)}`;

export function paneEdge(pane: Box, tab: Tab | null, radius: number) {
  const { left: x0, right: x1, top: y0, bottom: y1 } = pane;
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

  function outline(side: number, tops: number) {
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
