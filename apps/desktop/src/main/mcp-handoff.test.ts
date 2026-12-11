import { describe, expect, it } from "vitest";
import { mcpHandoffTarget } from "./mcp-handoff";
import type { McpHandoffInput } from "./mcp-handoff";

const RESOURCES = "/Applications/Pond.app/Contents/Resources";
const LAUNCHER = `${RESOURCES}/pond-mcp`;

function input(overrides: Partial<McpHandoffInput> = {}): McpHandoffInput {
  return {
    argv: ["/Applications/Pond.app/Contents/MacOS/Pond", "--mcp"],
    platform: "darwin",
    packaged: true,
    resourcesPath: RESOURCES,
    canExec: true,
    hasLauncher: (path) => path === LAUNCHER,
    ...overrides,
  };
}

describe("mcpHandoffTarget", () => {
  it("hands a packaged macOS `Pond --mcp` to the pond-mcp launcher", () => {
    expect(mcpHandoffTarget(input())).toBe(LAUNCHER);
  });

  it("leaves Pond alone when it was not started with --mcp", () => {
    expect(
      mcpHandoffTarget(
        input({ argv: ["/Applications/Pond.app/Contents/MacOS/Pond"] }),
      ),
    ).toBeNull();
  });

  it("lets server mode report --server with --mcp", () => {
    expect(
      mcpHandoffTarget(
        input({
          argv: [
            "/Applications/Pond.app/Contents/MacOS/Pond",
            "--server",
            "--mcp",
          ],
        }),
      ),
    ).toBeNull();
  });

  it("serves inside Electron on Windows and Linux", () => {
    expect(mcpHandoffTarget(input({ platform: "win32" }))).toBeNull();
    expect(mcpHandoffTarget(input({ platform: "linux" }))).toBeNull();
  });

  it("serves inside Electron in development builds", () => {
    expect(mcpHandoffTarget(input({ packaged: false }))).toBeNull();
  });

  it("serves inside Electron when the bundle has no launcher", () => {
    expect(mcpHandoffTarget(input({ hasLauncher: () => false }))).toBeNull();
    expect(mcpHandoffTarget(input({ resourcesPath: "" }))).toBeNull();
  });

  it("serves inside Electron when the runtime cannot exec", () => {
    expect(mcpHandoffTarget(input({ canExec: false }))).toBeNull();
  });
});
