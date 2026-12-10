export interface Rectangle {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function normalizeRectangle(
  start: { x: number; y: number },
  end: { x: number; y: number },
): Rectangle {
  return {
    left: Math.min(start.x, end.x),
    top: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function rectanglesIntersect(a: Rectangle, b: Rectangle): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

export function clipRectangle(
  rectangle: Rectangle,
  bounds: { left: number; top: number; right: number; bottom: number },
): Rectangle {
  const left = Math.max(bounds.left, rectangle.left);
  const top = Math.max(bounds.top, rectangle.top);
  const right = Math.min(bounds.right, rectangle.left + rectangle.width);
  const bottom = Math.min(bounds.bottom, rectangle.top + rectangle.height);
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

export function sameStrings(
  a: ReadonlyArray<string>,
  b: ReadonlyArray<string>,
): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
