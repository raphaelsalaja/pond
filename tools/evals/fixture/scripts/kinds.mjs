import { readFileSync } from "node:fs";

const SOURCE = "packages/schema/src/kinds.ts";
export const OUTPUT = "packages/schema/generated/kinds.json";

export function render() {
  const source = readFileSync(SOURCE, "utf8");
  const kinds = [...source.matchAll(/^ {2}"(\w+)",$/gm)].map((match) => match[1]);
  return `${JSON.stringify({ kinds }, null, 2)}\n`;
}
