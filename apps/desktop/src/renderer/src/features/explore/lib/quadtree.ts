/**
 * Static quadtree over equal square boxes, one per card. Boxes are partitioned by centre into a flat index array, and
 * every node keeps the tight bounds of the boxes under it, so a node wholly inside the view is copied out without
 * testing its cards one by one. That keeps a zoom out to the whole map linear in visible cards rather than in tree work.
 */
const LEAF = 16;
const MAX_DEPTH = 18;

interface Node {
  lo: number;
  hi: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  children: Array<Node> | null;
}

export function buildQuadtree(
  left: Float32Array,
  top: Float32Array,
  size: number,
) {
  const count = left.length;
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;

  function partition(lo: number, hi: number, test: (i: number) => boolean) {
    let i = lo;
    let j = hi - 1;
    while (i <= j) {
      if (test(order[i] ?? 0)) i++;
      else {
        const swap = order[i] ?? 0;
        order[i] = order[j] ?? 0;
        order[j] = swap;
        j--;
      }
    }
    return i;
  }

  function build(
    lo: number,
    hi: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    depth: number,
  ): Node {
    const node: Node = {
      lo,
      hi,
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
      children: null,
    };
    if (hi - lo > LEAF && depth < MAX_DEPTH) {
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      const half = size / 2;
      const splitX = partition(lo, hi, (i) => (left[i] ?? 0) + half < mx);
      const splitTop = partition(lo, splitX, (i) => (top[i] ?? 0) + half < my);
      const splitBottom = partition(
        splitX,
        hi,
        (i) => (top[i] ?? 0) + half < my,
      );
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
        const i = order[k] ?? 0;
        const x = left[i] ?? 0;
        const y = top[i] ?? 0;
        node.minX = Math.min(node.minX, x);
        node.minY = Math.min(node.minY, y);
        node.maxX = Math.max(node.maxX, x + size);
        node.maxY = Math.max(node.maxY, y + size);
      }
    }
    return node;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [i, x] of left.entries()) {
    const y = top[i] ?? 0;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + size);
    maxY = Math.max(maxY, y + size);
  }
  const side = Math.max(maxX - minX, maxY - minY, size);
  const root = build(0, count, minX, minY, minX + side, minY + side, 0);
  const stack: Array<Node> = [];

  /** Writes the cards whose box meets the rectangle into `out` and returns how many. */
  function query(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    out: Int32Array,
  ): number {
    if (count === 0) return 0;
    let n = 0;
    stack.length = 0;
    stack.push(root);
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (
        node.maxX < x0 ||
        node.minX > x1 ||
        node.maxY < y0 ||
        node.minY > y1
      ) {
        continue;
      }
      if (
        node.minX >= x0 &&
        node.maxX <= x1 &&
        node.minY >= y0 &&
        node.maxY <= y1
      ) {
        out.set(order.subarray(node.lo, node.hi), n);
        n += node.hi - node.lo;
      } else if (node.children) {
        for (const child of node.children) stack.push(child);
      } else {
        for (let k = node.lo; k < node.hi; k++) {
          const i = order[k] ?? 0;
          const x = left[i] ?? 0;
          const y = top[i] ?? 0;
          if (x <= x1 && x + size >= x0 && y <= y1 && y + size >= y0) {
            out[n++] = i;
          }
        }
      }
    }
    return n;
  }

  return { query };
}
