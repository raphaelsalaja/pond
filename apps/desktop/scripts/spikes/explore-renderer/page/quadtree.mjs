/**
 * Static quadtree over card rectangles. Cards are partitioned by centre into a flat index array, and every node keeps the
 * tight bounds of the rectangles under it, so a query is exact and a node wholly inside the viewport is copied out without
 * testing its cards one by one. That keeps zoom-out-to-all linear in visible cards rather than in tree work.
 */
const LEAF = 16;
const MAX_DEPTH = 18;

export function buildQuadtree(cards) {
  const { count, x, y, w, h } = cards;
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  const cx = (i) => x[i] + w[i] / 2;
  const cy = (i) => y[i] + h[i] / 2;

  function partition(lo, hi, test) {
    let i = lo;
    let j = hi - 1;
    while (i <= j) {
      if (test(order[i])) i++;
      else {
        const t = order[i];
        order[i] = order[j];
        order[j] = t;
        j--;
      }
    }
    return i;
  }

  function build(lo, hi, x0, y0, x1, y1, depth) {
    const node = {
      lo,
      hi,
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
      children: null,
    };
    if (hi - lo > LEAF && depth < MAX_DEPTH) {
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      const splitX = partition(lo, hi, (i) => cx(i) < mx);
      const splitTop = partition(lo, splitX, (i) => cy(i) < my);
      const splitBottom = partition(splitX, hi, (i) => cy(i) < my);
      node.children = [
        build(lo, splitTop, x0, y0, mx, my, depth + 1),
        build(splitTop, splitX, x0, my, mx, y1, depth + 1),
        build(splitX, splitBottom, mx, y0, x1, my, depth + 1),
        build(splitBottom, hi, mx, my, x1, y1, depth + 1),
      ].filter((child) => child.hi > child.lo);
      for (const child of node.children) {
        node.minX = Math.min(node.minX, child.minX);
        node.minY = Math.min(node.minY, child.minY);
        node.maxX = Math.max(node.maxX, child.maxX);
        node.maxY = Math.max(node.maxY, child.maxY);
      }
    } else {
      for (let k = lo; k < hi; k++) {
        const i = order[k];
        node.minX = Math.min(node.minX, x[i]);
        node.minY = Math.min(node.minY, y[i]);
        node.maxX = Math.max(node.maxX, x[i] + w[i]);
        node.maxY = Math.max(node.maxY, y[i] + h[i]);
      }
    }
    return node;
  }

  const { minX, minY, maxX, maxY } = cards.bounds;
  const side = Math.max(maxX - minX, maxY - minY);
  const root = build(0, count, minX, minY, minX + side, minY + side, 0);

  /** Writes the indices of cards that intersect the rectangle into `out` and returns how many. */
  function query(qx0, qy0, qx1, qy1, out) {
    let n = 0;
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (
        node.maxX < qx0 ||
        node.minX > qx1 ||
        node.maxY < qy0 ||
        node.minY > qy1
      ) {
        continue;
      }
      const inside =
        node.minX >= qx0 &&
        node.maxX <= qx1 &&
        node.minY >= qy0 &&
        node.maxY <= qy1;
      if (inside) {
        out.set(order.subarray(node.lo, node.hi), n);
        n += node.hi - node.lo;
      } else if (node.children) {
        for (const child of node.children) stack.push(child);
      } else {
        for (let k = node.lo; k < node.hi; k++) {
          const i = order[k];
          if (
            x[i] <= qx1 &&
            x[i] + w[i] >= qx0 &&
            y[i] <= qy1 &&
            y[i] + h[i] >= qy0
          ) {
            out[n++] = i;
          }
        }
      }
    }
    return n;
  }

  return { query };
}
