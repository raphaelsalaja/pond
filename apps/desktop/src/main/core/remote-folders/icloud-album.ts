import { z } from "zod";
import {
  RemoteFolderError,
  remoteParse,
  remoteRequest,
  safeFileName,
} from "./types";
import type { RemoteFetch, RemoteFolderClient, RemoteItem } from "./types";

/**
 * iCloud Shared Albums read by their link, with no Apple Account. Apple
 * documents neither way, so both follow what its own web page does and can
 * stop working when Apple changes that page.
 *
 * An album from iOS 27 or later lives in CloudKit: `records/resolve` turns the
 * link's id into the album's zone, its server and a short-lived token, given
 * only when anyone with the link may open the album. `records/query` then
 * lists the album a page at a time, two records to a photo: a `CPLMaster`
 * (the file as it was taken) and a `CPLAsset` pointing at it, which holds the
 * edited file once the photo was edited.
 *
 * An album from before iOS 27 with Public Website on is on the "sharedstreams"
 * servers: `webstream` lists it and `webasseturls` gives a download address.
 */

const RESOLVER = "https://ckdatabasews.icloud.com";
const DATABASE = "/database/1/com.apple.photos.cloud/production";
/** The query Apple's page lists an album with. */
const ALBUM_QUERY = "CPLAssetAndMasterByAssetDateWithoutHiddenOrDeleted";
const PAGE_RECORDS = 200;
const MAX_PAGES = 100;
const MAX_ITEMS = 5000;
const MAX_HOST_MOVES = 3;

const ICLOUD_HOST = /^(?:[a-z0-9-]+\.)*icloud\.com$/i;
const DOWNLOAD_HOST = /^(?:[a-z0-9-]+\.)+icloud-content\.com$/i;
const RENDITION = /^res(.+)Res$/;

/** Apple's names for the kinds of file Pond imports, and the extension each gets. */
const IMAGE_TYPES = new Map([
  ["public.jpeg", "jpg"],
  ["public.png", "png"],
  ["public.heic", "heic"],
  ["public.heif", "heif"],
  ["com.compuserve.gif", "gif"],
  ["public.tiff", "tiff"],
  ["org.webmproject.webp", "webp"],
]);
const VIDEO_TYPES = new Map([
  ["com.apple.quicktime-movie", "mov"],
  ["public.mpeg-4", "mp4"],
  ["com.apple.m4v-video", "m4v"],
]);

const JSON_HEADERS = {
  "Content-Type": "application/json",
  Origin: "https://www.icloud.com",
};

const Zone = z.record(z.string(), z.union([z.string(), z.number()]));

const ResolveAnswer = z.object({
  results: z
    .array(
      z.object({
        serverErrorCode: z.string().optional(),
        zoneID: Zone.optional().catch(undefined),
        anonymousPublicAccess: z
          .object({
            token: z.string().min(1),
            databasePartition: z.string(),
          })
          .optional()
          .catch(undefined),
        share: z
          .object({
            fields: z.object({
              "cloudkit.title": z.object({ value: z.string() }),
            }),
          })
          .optional()
          .catch(undefined),
      }),
    )
    .min(1),
});

/** A file in a record: its checksum and where to download it for the next few minutes. */
const FileValue = z.object({
  fileChecksum: z.string().min(1),
  downloadURL: z.string().min(1),
});
const ReferenceValue = z.object({ recordName: z.string().min(1) });
const TextValue = z.string();
const NumberValue = z.number();

/** A record's fields by name. What a field holds depends on the field, so each is read as it is used. */
const Fields = z.record(
  z.string(),
  z
    .object({
      value: z
        .union([TextValue, NumberValue, FileValue, ReferenceValue])
        .nullable()
        .catch(null),
    })
    .catch({ value: null }),
);
type Fields = z.infer<typeof Fields>;

const AlbumRecord = z.object({
  recordName: z.string().min(1),
  recordType: z.string(),
  fields: Fields.catch({}),
});
type AlbumRecord = z.infer<typeof AlbumRecord>;

const QueryAnswer = z.object({
  records: z.array(z.unknown()),
  continuationMarker: z.string().optional().catch(undefined),
});

function textField(fields: Fields, name: string): string {
  const text = TextValue.safeParse(fields[name]?.value);
  return text.success ? text.data : "";
}

function numberField(fields: Fields, name: string): number {
  const number = NumberValue.safeParse(fields[name]?.value);
  return number.success ? number.data : 0;
}

/** A field Apple marks encrypted, which in an album open to anyone is only base64. */
function encodedField(fields: Fields, name: string): string {
  return Buffer.from(textField(fields, name), "base64").toString("utf8");
}

async function post<Schema extends z.ZodType>(
  fetcher: RemoteFetch,
  url: string,
  body: string,
  schema: Schema,
): Promise<z.output<Schema>> {
  const response = await remoteRequest(fetcher, url, ICLOUD_HOST, {
    method: "POST",
    headers: JSON_HEADERS,
    body,
  });
  if (response.status === 401 || response.status === 403) {
    throw new RemoteFolderError("not-public");
  }
  if (response.status === 404) throw new RemoteFolderError("not-found");
  if (!response.ok) throw new RemoteFolderError("unreachable");
  return remoteParse(response, schema);
}

interface ResolvedAlbum {
  name: string | null;
  zone: z.infer<typeof Zone>;
  server: string;
  token: string;
}

function resolvedAlbum(answer: z.infer<typeof ResolveAnswer>): ResolvedAlbum {
  const [result] = answer.results;
  if (!result) throw new RemoteFolderError("unreadable");
  if (result.serverErrorCode === "NOT_FOUND") {
    throw new RemoteFolderError("not-found");
  }
  const access = result.anonymousPublicAccess;
  if (result.serverErrorCode || !access || !result.zoneID) {
    throw new RemoteFolderError("not-public");
  }
  if (!URL.canParse(access.databasePartition)) {
    throw new RemoteFolderError("unreadable");
  }
  const server = new URL(access.databasePartition);
  if (server.protocol !== "https:" || !ICLOUD_HOST.test(server.hostname)) {
    throw new RemoteFolderError("unreadable");
  }
  return {
    name: result.share?.fields["cloudkit.title"].value.trim() || null,
    zone: result.zoneID,
    server: `https://${server.hostname}`,
    token: access.token,
  };
}

interface Rendition {
  size: string;
  checksum: string;
  url: string;
  extension: string;
  area: number;
}

/** The files in a record Pond can import, of the kind asked for. */
function renditions(
  fields: Fields,
  types: ReadonlyMap<string, string>,
): Array<Rendition> {
  const found: Array<Rendition> = [];
  for (const name of Object.keys(fields)) {
    const size = RENDITION.exec(name)?.[1];
    if (!size) continue;
    const file = FileValue.safeParse(fields[name]?.value);
    const extension = types.get(textField(fields, `res${size}FileType`));
    if (!file.success || !extension) continue;
    if (!URL.canParse(file.data.downloadURL)) continue;
    const url = new URL(file.data.downloadURL);
    if (url.protocol !== "https:" || !DOWNLOAD_HOST.test(url.hostname)) {
      continue;
    }
    found.push({
      size,
      checksum: file.data.fileChecksum,
      url: file.data.downloadURL,
      extension,
      area:
        numberField(fields, `res${size}Width`) *
        numberField(fields, `res${size}Height`),
    });
  }
  return found;
}

/** The original when there is one, else the largest. */
function bestRendition(found: ReadonlyArray<Rendition>): Rendition | null {
  let best: Rendition | null = null;
  for (const rendition of found) {
    if (
      !best ||
      rendition.area > best.area ||
      (rendition.area === best.area && rendition.size === "Original")
    ) {
      best = rendition;
    }
  }
  return best;
}

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function albumItem(
  id: string,
  asset: Fields,
  master: Fields,
): RemoteItem | null {
  /** A video lasts some time. A Live Photo doesn't: its motion is a file of its own beside the still. */
  const video =
    numberField(asset, "duration") > 0 ||
    VIDEO_TYPES.has(textField(master, "resOriginalFileType"));
  const types = video ? VIDEO_TYPES : IMAGE_TYPES;
  /** An edited photo keeps its files on the asset; the master still holds the one from before the edit. */
  const edited = renditions(asset, types);
  const best = bestRendition(
    edited.length > 0 ? edited : renditions(master, types),
  );
  if (!best) return null;
  const original = stem(encodedField(master, "filenameEnc"));
  const name = safeFileName(
    `${original || `IMG_${id.slice(0, 8)}`}.${best.extension}`,
    `${id.slice(0, 8)}.${best.extension}`,
  );
  return {
    id,
    version: best.checksum,
    name,
    /** Apple leaves the file's name in the address for the reader to fill in. */
    download: async () => ({
      url: best.url.replace("${f}", encodeURIComponent(name)),
      hosts: DOWNLOAD_HOST,
    }),
  };
}

/** The album's photos and videos from its records, in Apple's order. */
function albumItems(records: ReadonlyArray<AlbumRecord>): Array<RemoteItem> {
  const masters = new Map<string, Fields>();
  for (const record of records) {
    if (record.recordType === "CPLMaster") {
      masters.set(record.recordName, record.fields);
    }
  }
  const items: Array<RemoteItem> = [];
  for (const record of records) {
    if (record.recordType !== "CPLAsset") continue;
    const reference = ReferenceValue.safeParse(
      record.fields["masterRef"]?.value,
    );
    const master = reference.success
      ? masters.get(reference.data.recordName)
      : undefined;
    const item = master
      ? albumItem(record.recordName, record.fields, master)
      : null;
    if (item) items.push(item);
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

function albumClient(album: string, fetcher: RemoteFetch): RemoteFolderClient {
  async function resolve(): Promise<ResolvedAlbum> {
    return resolvedAlbum(
      await post(
        fetcher,
        `${RESOLVER}${DATABASE}/public/records/resolve?remapEnums=true`,
        JSON.stringify({ shortGUIDs: [{ value: album }] }),
        ResolveAnswer,
      ),
    );
  }
  return {
    async describe() {
      return { name: (await resolve()).name };
    },
    async list() {
      const { name, zone, server, token } = await resolve();
      const url = `${server}${DATABASE}/shared/records/query?remapEnums=true&publicAccessAuthToken=${encodeURIComponent(token)}`;
      const query = {
        query: {
          recordType: ALBUM_QUERY,
          filterBy: [
            {
              fieldName: "direction",
              comparator: "EQUALS",
              fieldValue: { value: "ASCENDING", type: "STRING" },
            },
          ],
        },
        zoneID: zone,
        resultsLimit: PAGE_RECORDS,
      };
      /** A photo's two records can land on different pages, so they are paired at the end. */
      const records: Array<AlbumRecord> = [];
      let marker: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const answer = await post(
          fetcher,
          url,
          JSON.stringify(
            marker ? { ...query, continuationMarker: marker } : query,
          ),
          QueryAnswer,
        );
        for (const entry of answer.records) {
          const record = AlbumRecord.safeParse(entry);
          if (record.success) records.push(record.data);
        }
        marker = answer.continuationMarker;
        if (!marker || answer.records.length === 0) break;
      }
      return { name, items: albumItems(records) };
    },
  };
}

const BASE_62 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function base62(text: string): number {
  let value = 0;
  for (const letter of text) value = value * 62 + BASE_62.indexOf(letter);
  return value;
}

/** The server an older album starts on, which its token names. */
export function legacyAlbumHost(token: string): string {
  const partition =
    token[0] === "A" ? base62(token.slice(1, 2)) : base62(token.slice(1, 3));
  return `p${String(partition).padStart(2, "0")}-sharedstreams.icloud.com`;
}

/** Apple writes these numbers as text. */
const Count = z.coerce.number().catch(0);

const StreamAnswer = z.object({
  streamName: z.string().optional().catch(undefined),
  photos: z.array(z.unknown()),
});

const StreamPhoto = z.object({
  photoGuid: z.string().min(1),
  mediaAssetType: z.string().optional().catch(undefined),
  derivatives: z.record(
    z.string(),
    z.object({
      checksum: z.string().min(1),
      width: Count,
      height: Count,
      fileSize: Count,
    }),
  ),
});

const AssetAddresses = z.object({
  items: z.record(
    z.string(),
    z.object({ url_location: z.string(), url_path: z.string() }),
  ),
});

const MovedAnswer = z.object({ "X-Apple-MMe-Host": z.string() });

function legacyClient(token: string, fetcher: RemoteFetch): RemoteFolderClient {
  let host = legacyAlbumHost(token);

  /** Apple answers 330 with the server the album moved to. */
  async function call<Schema extends z.ZodType>(
    endpoint: string,
    body: string,
    schema: Schema,
  ): Promise<z.output<Schema>> {
    for (let move = 0; move <= MAX_HOST_MOVES; move += 1) {
      const response = await remoteRequest(
        fetcher,
        `https://${host}/${token}/sharedstreams/${endpoint}`,
        ICLOUD_HOST,
        {
          method: "POST",
          headers: {
            "Content-Type": "text/plain",
            Origin: "https://www.icloud.com",
          },
          body,
        },
      );
      if (response.status === 330) {
        const next =
          response.headers.get("X-Apple-MMe-Host") ??
          (await remoteParse(response, MovedAnswer))["X-Apple-MMe-Host"];
        if (!ICLOUD_HOST.test(next)) throw new RemoteFolderError("unreadable");
        host = next;
        continue;
      }
      if (response.status === 404) throw new RemoteFolderError("not-found");
      if (response.status === 401 || response.status === 403) {
        throw new RemoteFolderError("not-public");
      }
      if (!response.ok) throw new RemoteFolderError("unreachable");
      return remoteParse(response, schema);
    }
    throw new RemoteFolderError("unreadable");
  }

  async function downloadAddress(guid: string, checksum: string) {
    const answer = await call(
      "webasseturls",
      JSON.stringify({ photoGuids: [guid] }),
      AssetAddresses,
    );
    const file = answer.items[checksum];
    if (
      !file ||
      !DOWNLOAD_HOST.test(file.url_location) ||
      !file.url_path.startsWith("/")
    ) {
      throw new RemoteFolderError("unreadable");
    }
    const url = `https://${file.url_location}${file.url_path}`;
    const fileName = decodeURIComponent(
      file.url_path.split("?")[0]?.split("/").pop() ?? "",
    );
    return fileName.includes(".")
      ? { url, hosts: DOWNLOAD_HOST, name: safeFileName(fileName, guid) }
      : { url, hosts: DOWNLOAD_HOST };
  }

  async function stream() {
    const answer = await call(
      "webstream",
      JSON.stringify({ streamCtag: null }),
      StreamAnswer,
    );
    return { name: answer.streamName?.trim() || null, photos: answer.photos };
  }

  return {
    async describe() {
      return { name: (await stream()).name };
    },
    async list() {
      const { name, photos } = await stream();
      const items: Array<RemoteItem> = [];
      for (const entry of photos.slice(0, MAX_ITEMS)) {
        const photo = StreamPhoto.safeParse(entry);
        if (!photo.success) continue;
        const guid = photo.data.photoGuid;
        const video = photo.data.mediaAssetType === "video";
        /** A video's files carry no size in pixels worth comparing, so the heaviest is the best. */
        const best = Object.entries(photo.data.derivatives)
          .filter(([key]) => key !== "PosterFrame")
          .map(([, file]) => file)
          .toSorted((a, b) =>
            video
              ? b.fileSize - a.fileSize
              : b.width * b.height - a.width * a.height,
          )[0];
        if (!best) continue;
        items.push({
          id: guid,
          version: best.checksum,
          name: `${guid.slice(0, 8)}.${video ? "mp4" : "jpg"}`,
          download: () => downloadAddress(guid, best.checksum),
        });
      }
      return { name, items };
    },
  };
}

export function icloudAlbumClient(
  target: { album: string; legacy: boolean },
  fetcher: RemoteFetch = fetch,
): RemoteFolderClient {
  return target.legacy
    ? legacyClient(target.album, fetcher)
    : albumClient(target.album, fetcher);
}
