/** A worker whose Vitest process was killed otherwise runs its test forever. Vitest replaces `process.exit`. */
process.once("disconnect", () => process.kill(process.pid, "SIGKILL"));
