import { writeFileSync } from "node:fs";
import { OUTPUT, render } from "./kinds.mjs";

writeFileSync(OUTPUT, render());
console.log(`Wrote ${OUTPUT}`);
