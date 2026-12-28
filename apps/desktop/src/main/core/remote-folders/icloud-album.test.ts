import { expect, it } from "vitest";
import { icloudAlbumClient, legacyAlbumHost } from "./icloud-album";
import { RemoteFolderError } from "./types";
import type { RemoteFetch } from "./types";

const ALBUM = "0a1B2c3D4e5F6g7H8i9J0k1L2";
const LEGACY = "B0aG6XBubG3Rt2Z";

interface Field {
  value: string | number | { [key: string]: string };
}

/** What `records/resolve` answers for one album: only the parts these tests vary. */
interface Resolved {
  results?: Array<{
    serverErrorCode?: string;
    zoneID?: { [key: string]: string };
    anonymousPublicAccess?: { token: string; databasePartition: string };
    share?: { fields: { "cloudkit.title": { value: string } } };
  }>;
}

interface AlbumPage {
  records: Array<ReturnType<typeof master> | ReturnType<typeof asset>>;
  continuationMarker?: string;
}

interface AlbumAnswers {
  resolved: Resolved;
  pages?: Array<AlbumPage>;
}

function text(value: string): Field {
  return { value: Buffer.from(value).toString("base64") };
}

function file(checksum: string): Field {
  return {
    value: {
      fileChecksum: checksum,
      downloadURL: `https://cvws.icloud-content.com/B/${checksum}/\${f}?o=1`,
    },
  };
}

function master(name: string, fields: { [name: string]: Field }) {
  return { recordName: name, recordType: "CPLMaster", fields };
}

function asset(
  name: string,
  masterName: string,
  fields: { [name: string]: Field } = {},
) {
  return {
    recordName: name,
    recordType: "CPLAsset",
    fields: { masterRef: { value: { recordName: masterName } }, ...fields },
  };
}

const RESOLVED = {
  results: [
    {
      zoneID: { zoneName: "Zone", ownerRecordName: "_owner" },
      anonymousPublicAccess: {
        token: "public token",
        databasePartition: "https://p123-ckdatabasews.icloud.com:443",
      },
      share: { fields: { "cloudkit.title": { value: " Screenshots " } } },
    },
  ],
};

/** An album from iOS 27 or later that answers as Apple's servers would. */
function album({ resolved, pages = [] }: AlbumAnswers) {
  const calls: Array<{ url: string; body: string }> = [];
  let page = 0;
  const fetcher: RemoteFetch = async (url, init) => {
    calls.push({ url, body: init?.body ?? "" });
    if (url.includes("/public/records/resolve")) {
      return Response.json(resolved);
    }
    const answer = pages[page] ?? { records: [] };
    page += 1;
    return Response.json(answer);
  };
  return {
    client: icloudAlbumClient({ album: ALBUM, legacy: false }, fetcher),
    calls,
  };
}

async function problemOf(reading: Promise<object>): Promise<string> {
  try {
    await reading;
  } catch (error) {
    return error instanceof RemoteFolderError ? error.problem : "other";
  }
  return "none";
}

function describeProblem(resolved: Resolved): Promise<string> {
  return problemOf(album({ resolved }).client.describe());
}

async function missingAlbum(): Promise<Response> {
  return new Response("", { status: 404 });
}

it("reads an album's name, and its server and token for the list", async () => {
  const { client, calls } = album({ resolved: RESOLVED });

  expect(await client.describe()).toEqual({ name: "Screenshots" });
  expect(JSON.parse(calls[0]?.body ?? "")).toEqual({
    shortGUIDs: [{ value: ALBUM }],
  });

  await client.list();
  expect(calls.at(-1)?.url).toBe(
    "https://p123-ckdatabasews.icloud.com/database/1/com.apple.photos.cloud/production/shared/records/query?remapEnums=true&publicAccessAuthToken=public%20token",
  );
  expect(JSON.parse(calls.at(-1)?.body ?? "")).toMatchObject({
    zoneID: { zoneName: "Zone", ownerRecordName: "_owner" },
  });
});

it("says why an album can't be read", async () => {
  expect(
    await describeProblem({ results: [{ serverErrorCode: "NOT_FOUND" }] }),
  ).toBe("not-found");
  expect(
    await describeProblem({ results: [{ zoneID: { zoneName: "Zone" } }] }),
  ).toBe("not-public");
  expect(await describeProblem({})).toBe("unreadable");
  expect(
    await describeProblem({
      results: [
        {
          zoneID: { zoneName: "Zone" },
          anonymousPublicAccess: {
            token: "t",
            databasePartition: "https://icloud.com.evil.example",
          },
        },
      ],
    }),
  ).toBe("unreadable");
});

it("takes each photo's original, an edit over it, and videos as videos", async () => {
  const { client } = album({
    resolved: RESOLVED,
    pages: [
      {
        records: [
          master("m1", {
            filenameEnc: text("IMG_0001.HEIC"),
            resOriginalRes: file("original-1"),
            resOriginalFileType: { value: "public.heic" },
            resOriginalWidth: { value: 4000 },
            resOriginalHeight: { value: 3000 },
            resJPEGMedRes: file("medium-1"),
            resJPEGMedFileType: { value: "public.jpeg" },
            resJPEGMedWidth: { value: 2000 },
            resJPEGMedHeight: { value: 1500 },
            /** A Live Photo's motion sits beside the still and is not the photo. */
            resOriginalVidComplRes: file("motion-1"),
            resOriginalVidComplFileType: { value: "com.apple.quicktime-movie" },
            resOriginalVidComplWidth: { value: 9000 },
            resOriginalVidComplHeight: { value: 9000 },
          }),
          asset("a1", "m1"),
          master("m2", {
            filenameEnc: text("IMG_0002.PNG"),
            resOriginalRes: file("original-2"),
            resOriginalFileType: { value: "public.png" },
            resOriginalWidth: { value: 1179 },
            resOriginalHeight: { value: 2556 },
          }),
          asset("a2", "m2", {
            resJPEGFullRes: file("edited-2"),
            resJPEGFullFileType: { value: "public.jpeg" },
            resJPEGFullWidth: { value: 1000 },
            resJPEGFullHeight: { value: 2000 },
          }),
          master("m3", {
            filenameEnc: text("RPReplay.MP4"),
            resOriginalRes: file("video-3"),
            resOriginalFileType: { value: "public.mpeg-4" },
            resOriginalWidth: { value: 1920 },
            resOriginalHeight: { value: 1080 },
            resJPEGMedRes: file("poster-3"),
            resJPEGMedFileType: { value: "public.jpeg" },
          }),
          asset("a3", "m3", { duration: { value: 12 } }),
          asset("a4", "missing"),
        ],
      },
    ],
  });

  const { name, items } = await client.list();

  expect(name).toBe("Screenshots");
  expect(items.map(({ id, version, name }) => ({ id, version, name }))).toEqual(
    [
      { id: "a1", version: "original-1", name: "IMG_0001.heic" },
      { id: "a2", version: "edited-2", name: "IMG_0002.jpg" },
      { id: "a3", version: "video-3", name: "RPReplay.mp4" },
    ],
  );
  expect((await items[0]?.download())?.url).toBe(
    "https://cvws.icloud-content.com/B/original-1/IMG_0001.heic?o=1",
  );
});

it("skips files whose download address isn't Apple's", async () => {
  const { client } = album({
    resolved: RESOLVED,
    pages: [
      {
        records: [
          master("m1", {
            resOriginalRes: {
              value: {
                fileChecksum: "c",
                downloadURL: "https://icloud-content.com.evil.example/x",
              },
            },
            resOriginalFileType: { value: "public.jpeg" },
          }),
          asset("a1", "m1"),
        ],
      },
    ],
  });

  expect((await client.list()).items).toEqual([]);
});

it("pairs a photo's records across pages", async () => {
  const { client, calls } = album({
    resolved: RESOLVED,
    pages: [
      {
        records: [
          master("m1", {
            resOriginalRes: file("one"),
            resOriginalFileType: { value: "public.png" },
          }),
        ],
        continuationMarker: "next",
      },
      { records: [asset("a1", "m1")] },
    ],
  });

  const listing = await client.list();

  expect(listing.items.map((item) => item.version)).toEqual(["one"]);
  expect(JSON.parse(calls.at(-1)?.body ?? "")).toMatchObject({
    continuationMarker: "next",
  });
});

it("finds an older album's first server from its token", () => {
  expect(legacyAlbumHost(LEGACY)).toBe("p36-sharedstreams.icloud.com");
  expect(legacyAlbumHost("A5xyz")).toBe("p05-sharedstreams.icloud.com");
});

it("follows an older album to the server Apple moved it to", async () => {
  const calls: Array<{ url: string; body: string }> = [];
  const fetcher: RemoteFetch = async (url, init) => {
    calls.push({ url, body: init?.body ?? "" });
    if (url.startsWith("https://p36-")) {
      return new Response("{}", {
        status: 330,
        headers: { "X-Apple-MMe-Host": "p42-sharedstreams.icloud.com" },
      });
    }
    if (url.endsWith("/webstream")) {
      return Response.json({
        streamName: "Trip",
        photos: [
          {
            photoGuid: "GUID-PHOTO",
            derivatives: {
              "342": { checksum: "small", width: "342", height: "256" },
              "2049": { checksum: "large", width: "2049", height: "1536" },
            },
          },
          {
            photoGuid: "GUID-VIDEO",
            mediaAssetType: "video",
            derivatives: {
              PosterFrame: { checksum: "poster", fileSize: "9999999" },
              "360p": { checksum: "low", fileSize: "1000" },
              "720p": { checksum: "high", fileSize: "5000" },
            },
          },
        ],
      });
    }
    return Response.json({
      items: {
        large: {
          url_location: "cvws.icloud-content.com",
          url_path: "/S/abc/IMG_0042.JPG?o=1&e=2",
        },
      },
    });
  };

  const listing = await icloudAlbumClient(
    { album: LEGACY, legacy: true },
    fetcher,
  ).list();

  expect(listing.name).toBe("Trip");
  expect(listing.items.map(({ id, version }) => ({ id, version }))).toEqual([
    { id: "GUID-PHOTO", version: "large" },
    { id: "GUID-VIDEO", version: "high" },
  ]);
  expect(await listing.items[0]?.download()).toEqual({
    url: "https://cvws.icloud-content.com/S/abc/IMG_0042.JPG?o=1&e=2",
    hosts: expect.any(RegExp),
    name: "IMG_0042.JPG",
  });
  expect(calls[1]?.url).toBe(
    `https://p42-sharedstreams.icloud.com/${LEGACY}/sharedstreams/webstream`,
  );
  expect(JSON.parse(calls.at(-1)?.body ?? "")).toEqual({
    photoGuids: ["GUID-PHOTO"],
  });
});

it("reads a missing older album as not found", async () => {
  expect(
    await problemOf(
      icloudAlbumClient({ album: LEGACY, legacy: true }, missingAlbum).list(),
    ),
  ).toBe("not-found");
});
