import type { BrowserCommand } from "vitest/node";

/** Playwright keeps the pointer where the last test file left it, so a fresh render can open hovered. */
export const parkPointer: BrowserCommand<[]> = async (context) => {
  if (context.provider.name !== "playwright") return;
  await context.page.mouse.move(-1, -1);
};

declare module "vitest/browser" {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
  }
}
