import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { PondOperation } from "./core/agent/operations";
import {
  SERVER_OPERATIONS,
  serverOperationRefusal,
  serverOperations,
} from "./server-operations";

function operation(name: string): PondOperation {
  return {
    name,
    description: name,
    access: "review",
    inputSchema: z.object({}),
    execute: async () => null,
  };
}

describe("server operations", () => {
  it("offers only operations that organize a Library and delete no Save or file for good", () => {
    expect(SERVER_OPERATIONS.length).toBeGreaterThan(0);
    for (const name of SERVER_OPERATIONS) {
      expect(serverOperationRefusal(name)).toBeNull();
    }
  });

  it("refuses settings, other Libraries, the server's disk and permanent deletes", () => {
    for (const name of [
      "settings.setPrefs",
      "library.switchTo",
      "library.createAt",
      "reset.factory",
      "conversion.compressVideos",
      "saves.emptyTrash",
      "saves.bulkEdit",
      "apiTokens.create",
    ] as const) {
      expect(serverOperationRefusal(name)).not.toBeNull();
      expect(() => serverOperations([operation(name)], [name])).toThrow(
        "A Pond server can't offer this",
      );
    }
  });

  it("leaves out everything the list doesn't name", () => {
    const picked = serverOperations(
      ["folders.create", "folders.createBatch", "settings.setPrefs"].map(
        operation,
      ),
    );
    expect(picked.map((entry) => entry.name)).toEqual(["folders.create"]);
  });
});
