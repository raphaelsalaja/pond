import type { ArrangeTarget } from "../../shared/arrange-target";

/**
 * Moves Saves within a Folder's order and returns the whole order, or null when the target isn't in the Folder.
 *
 * `order` is what the Library has stored and `contents` the Saves that can move, in the order the Folder shows them.
 * Saves without a place follow the stored ones. Ids only `order` knows, such as trashed or locked Saves, keep theirs.
 * `moving` is moved as one block in its current order, since a selection lists Saves in the order they were clicked.
 */
export function arrangeSaves(input: {
  order: ReadonlyArray<string>;
  contents: ReadonlyArray<string>;
  moving: ReadonlyArray<string>;
  target: ArrangeTarget;
}): Array<string> | null {
  const { contents } = input;
  const all = [...new Set([...input.order, ...contents])];
  const inFolder = new Set(contents);
  const moving = new Set(input.moving.filter((id) => inFolder.has(id)));
  const index = placeOf(input.target, all, contents, moving);
  if (index === null) return null;
  const stays = (id: string) => !moving.has(id);
  return [
    ...all.slice(0, index).filter(stays),
    ...all.filter((id) => moving.has(id)),
    ...all.slice(index).filter(stays),
  ];
}

function placeOf(
  target: ArrangeTarget,
  all: ReadonlyArray<string>,
  contents: ReadonlyArray<string>,
  moving: ReadonlySet<string>,
): number | null {
  switch (target) {
    case "start":
      return 0;
    case "end":
      return all.length;
    case "earlier": {
      /** The neighbor comes from what the Folder shows, so a step never goes past a hidden Save and looks like nothing. */
      const first = contents.findIndex((id) => moving.has(id));
      const before = contents[first - 1];
      return before === undefined ? 0 : all.indexOf(before);
    }
    case "later": {
      const last = contents.findLastIndex((id) => moving.has(id));
      const after = last < 0 ? undefined : contents[last + 1];
      return after === undefined ? all.length : all.indexOf(after) + 1;
    }
    default: {
      if (!contents.includes(target.id)) return null;
      return all.indexOf(target.id) + (target.place === "after" ? 1 : 0);
    }
  }
}
