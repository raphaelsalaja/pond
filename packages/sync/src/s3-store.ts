import { AwsClient } from "aws4fetch";
import type { RemoteStore } from "./remote";

export interface S3StoreOptions {
  /** Such as `https://<account>.r2.cloudflarestorage.com`. Leave out for Amazon S3. */
  endpoint?: string;
  /** `auto` for Cloudflare R2. */
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The folder inside the bucket that holds the Library. */
  prefix?: string;
}

/** Thrown when the bucket answers with an error, such as wrong keys or a missing bucket. */
export class S3Error extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "S3Error";
  }
}

const XML_ENTITIES = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
]);

function unescapeXml(text: string): string {
  return text.replaceAll(
    /&(?:amp|lt|gt|quot|apos);/g,
    (entity) => XML_ENTITIES.get(entity) ?? entity,
  );
}

function tag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return match?.[1] === undefined ? null : unescapeXml(match[1]);
}

async function failure(response: Response): Promise<S3Error> {
  const body = await response.text().catch(() => "");
  return new S3Error(
    response.status,
    tag(body, "Code") ?? String(response.status),
    tag(body, "Message") ?? `The bucket answered ${response.status}.`,
  );
}

/** A `RemoteStore` over any S3-compatible API: Amazon S3, Cloudflare R2, Backblaze B2 or MinIO. */
export function createS3Store(options: S3StoreOptions): RemoteStore {
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: "s3",
    region: options.region,
  });
  const prefix = options.prefix?.replaceAll(/^\/+|\/+$/g, "") ?? "pond-sync";
  const base = options.endpoint
    ? `${options.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(options.bucket)}`
    : `https://${options.bucket}.s3.${options.region}.amazonaws.com`;
  const fullKey = (key: string) => (prefix ? `${prefix}/${key}` : key);
  const objectUrl = (key: string) =>
    `${base}/${fullKey(key).split("/").map(encodeURIComponent).join("/")}`;

  return {
    async get(key) {
      const response = await client.fetch(objectUrl(key));
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response);
      return new Uint8Array(await response.arrayBuffer());
    },
    async put(key, body) {
      const response = await client.fetch(objectUrl(key), {
        method: "PUT",
        body: new Uint8Array(body).buffer,
        headers: { "content-type": "application/octet-stream" },
      });
      if (!response.ok) throw await failure(response);
    },
    async exists(key) {
      const response = await client.fetch(objectUrl(key), { method: "HEAD" });
      if (response.status === 404) return false;
      if (!response.ok) throw await failure(response);
      return true;
    },
    async listFolders(folder) {
      const full = fullKey(folder);
      const names: Array<string> = [];
      let token: string | null = null;
      do {
        const query = new URLSearchParams({
          "list-type": "2",
          prefix: full,
          delimiter: "/",
        });
        if (token) query.set("continuation-token", token);
        const response = await client.fetch(`${base}/?${query.toString()}`);
        if (!response.ok) throw await failure(response);
        const xml = await response.text();
        for (const match of xml.matchAll(
          /<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g,
        )) {
          const found = tag(match[1] ?? "", "Prefix");
          if (found?.startsWith(full))
            names.push(found.slice(full.length).replace(/\/$/, ""));
        }
        token =
          tag(xml, "IsTruncated") === "true"
            ? tag(xml, "NextContinuationToken")
            : null;
      } while (token);
      return names.filter(Boolean).sort();
    },
  };
}
