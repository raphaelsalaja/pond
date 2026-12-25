import { readFileSync } from "node:fs";
import { compileTokenizer } from "./tokenizer";

/** Runs as a plain Node child of whichever process opens the model, and ends once its answer is sent. */
const [, , jsonPath] = process.argv;
if (!jsonPath) throw new Error("the tokenizer compiler needs a path");
process.send?.(compileTokenizer(readFileSync(jsonPath, "utf8")), () =>
  process.disconnect(),
);
