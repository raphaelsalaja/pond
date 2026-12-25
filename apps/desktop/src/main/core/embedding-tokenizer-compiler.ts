import { readFileSync } from "node:fs";
import { compileTokenizer } from "./embedding-tokenizer";

/** Runs as a plain Node child of whichever process opens the model. */
const [, , jsonPath] = process.argv;
if (!jsonPath) throw new Error("the tokenizer compiler needs a path");
process.stdout.write(compileTokenizer(readFileSync(jsonPath, "utf8")));
