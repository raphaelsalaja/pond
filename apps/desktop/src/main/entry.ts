/**
 * Pond's main-process entry. A module's imports run before any of its code, so
 * V8's compile cache is turned on here, before the app's modules load.
 */
import { enableCompileCache } from "node:module";

enableCompileCache();
await import("./index");
