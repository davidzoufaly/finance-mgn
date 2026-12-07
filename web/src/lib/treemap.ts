export interface TreemapRect {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** the worst aspect ratio in a strip of these areas along a side of length `side` */
const worst = (row: { area: number }[], side: number) => {
  const s = row.reduce((a, r) => a + r.area, 0);
  const max = Math.max(...row.map((r) => r.area));
  const min = Math.min(...row.map((r) => r.area));
  return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
};

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): each item gets a rectangle whose area is its share of
 * the box, laid out in strips along the shorter side so tiles stay close to square. Values ≤ 0 are dropped.
 */
export function treemap(items: { key: string; value: number }[], width: number, height: number): TreemapRect[] {
  const data = items.filter((i) => i.value > 0).toSorted((a, b) => b.value - a.value);
  const total = data.reduce((a, i) => a + i.value, 0);
  if (!total) return [];
  const nodes = data.map((i) => ({ key: i.key, area: (i.value / total) * width * height }));
  const out: TreemapRect[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;

  const place = (row: { key: string; area: number }[]) => {
    const s = row.reduce((a, r) => a + r.area, 0);
    if (w >= h) {
      // a column on the left, as tall as the box
      const cw = s / h;
      let yy = y;
      for (const r of row) {
        out.push({ key: r.key, x, y: yy, w: cw, h: r.area / cw });
        yy += r.area / cw;
      }
      x += cw;
      w -= cw;
    } else {
      // a row at the top, as wide as the box
      const rh = s / w;
      let xx = x;
      for (const r of row) {
        out.push({ key: r.key, x: xx, y, w: r.area / rh, h: rh });
        xx += r.area / rh;
      }
      y += rh;
      h -= rh;
    }
  };

  let row: { key: string; area: number }[] = [];
  for (let i = 0; i < nodes.length; ) {
    const side = Math.min(w, h);
    const next = [...row, nodes[i]!];
    if (row.length === 0 || worst(next, side) <= worst(row, side)) {
      row = next;
      i++;
    } else {
      place(row);
      row = [];
    }
  }
  if (row.length) place(row);
  return out;
}
