import { expect, it } from "vitest";
import { googleDriveClient } from "./google-drive";
import { RemoteFolderError } from "./types";
import type { RemoteFetch } from "./types";

const FOLDER = "application/vnd.google-apps.folder";

function drive(
  answer: (url: URL, token: string) => Response,
  tokens = ["token"],
) {
  const asked: Array<{ fresh: boolean }> = [];
  const urls: Array<string> = [];
  const fetcher: RemoteFetch = async (url, init) => {
    urls.push(url);
    return answer(
      new URL(url),
      (init?.headers?.["Authorization"] ?? "").replace("Bearer ", ""),
    );
  };
  const client = googleDriveClient(
    { folder: "root" },
    {
      async accessToken(options) {
        asked.push({ fresh: options?.fresh === true });
        return (options?.fresh ? tokens[1] : tokens[0]) ?? "token";
      },
    },
    fetcher,
  );
  return { client, asked, urls };
}

function children(url: URL): string {
  return /^'(.+)' in parents/.exec(url.searchParams.get("q") ?? "")?.[1] ?? "";
}

it("lists the files in a folder and the folders inside it", async () => {
  const { client } = drive((url) => {
    if (url.pathname.endsWith("/files/root")) {
      return Response.json({
        id: "root",
        name: "Screenshots",
        mimeType: FOLDER,
      });
    }
    if (children(url) === "root") {
      return url.searchParams.get("pageToken")
        ? Response.json({
            files: [{ id: "sub", name: "2026", mimeType: FOLDER }],
          })
        : Response.json({
            nextPageToken: "more",
            files: [
              {
                id: "a",
                name: "one.png",
                mimeType: "image/png",
                md5Checksum: "md5-a",
              },
              {
                id: "doc",
                name: "Notes",
                mimeType: "application/vnd.google-apps.document",
              },
            ],
          });
    }
    return Response.json({
      files: [
        {
          id: "b",
          name: "two/..:.mov",
          mimeType: "video/quicktime",
          modifiedTime: "2026-12-01T00:00:00Z",
        },
      ],
    });
  });

  const listing = await client.list();

  expect(listing.name).toBe("Screenshots");
  expect(
    listing.items.map(({ id, version, name }) => ({ id, version, name })),
  ).toEqual([
    { id: "a", version: "md5-a", name: "one.png" },
    { id: "b", version: "2026-12-01T00:00:00Z", name: "two_.._.mov" },
  ]);
  expect(await listing.items[0]?.download()).toEqual({
    url: "https://www.googleapis.com/drive/v3/files/a?alt=media&supportsAllDrives=true",
    hosts: expect.any(RegExp),
    headers: { Authorization: "Bearer token" },
  });
});

it("asks for a new token once when Google refuses the one it has", async () => {
  const { client, asked } = drive(
    (_url, token) =>
      token === "new"
        ? Response.json({ id: "root", name: "Shots", mimeType: FOLDER })
        : new Response("", { status: 401 }),
    ["old", "new"],
  );

  expect(await client.describe()).toEqual({ name: "Shots" });
  expect(asked).toEqual([{ fresh: false }, { fresh: true }]);
});

interface DriveFileAnswer {
  id?: string;
  name?: string;
  mimeType?: string;
}

async function problemOf(
  status: number,
  body: DriveFileAnswer = {},
): Promise<string> {
  try {
    await drive(() => Response.json(body, { status })).client.describe();
  } catch (error) {
    return error instanceof RemoteFolderError ? error.problem : "other";
  }
  return "none";
}

it("says why a folder can't be read", async () => {
  expect(await problemOf(401)).toBe("signed-out");
  expect(await problemOf(404)).toBe("not-found");
  expect(await problemOf(403)).toBe("not-public");
  expect(await problemOf(500)).toBe("unreachable");
  expect(
    await problemOf(200, { id: "root", name: "A file", mimeType: "image/png" }),
  ).toBe("not-found");
});
