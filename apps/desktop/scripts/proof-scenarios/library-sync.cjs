/**
 * Sets up Library sync from Settings against a local S3-style bucket, then checks the bucket holds only sealed objects.
 * With `POND_PROOF_BUCKET_DUMP=<folder>`, it also writes every object there, for `apps/ios/scripts/local-bucket.mjs` to serve to the iPhone app.
 * With `POND_IPHONE=1`, it then shows the Add iPhone code. `POND_PROOF_PAIRING_LINK=<file>` writes the link the code holds, and
 * `POND_PROOF_BUCKET_PORT` fixes the bucket's port, so the iPhone app can pair with the served dump.
 */
const { mkdirSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");

/** Just enough of the S3 API for Library sync: GET, PUT and HEAD on objects, and ListObjectsV2 with a delimiter. */
function startBucket() {
  const objects = new Map();
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://bucket");
    const [, bucket, ...rest] = url.pathname.split("/");
    const key = rest.map(decodeURIComponent).join("/");
    if (bucket !== "pond") {
      response.writeHead(404, { "content-type": "application/xml" });
      response.end(
        "<Error><Code>NoSuchBucket</Code><Message>No such bucket.</Message></Error>",
      );
      return;
    }
    if (request.method === "GET" && !key) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const folders = new Set();
      for (const name of objects.keys()) {
        if (!name.startsWith(prefix)) continue;
        const slash = name.indexOf("/", prefix.length);
        if (slash !== -1) folders.add(name.slice(0, slash + 1));
      }
      const prefixes = [...folders]
        .map(
          (folder) =>
            `<CommonPrefixes><Prefix>${folder}</Prefix></CommonPrefixes>`,
        )
        .join("");
      response.writeHead(200, { "content-type": "application/xml" });
      response.end(
        `<ListBucketResult><IsTruncated>false</IsTruncated>${prefixes}</ListBucketResult>`,
      );
      return;
    }
    if (request.method === "PUT") {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        objects.set(key, Buffer.concat(chunks));
        response.writeHead(200);
        response.end();
      });
      return;
    }
    const body = objects.get(key);
    if (!body) {
      response.writeHead(404, { "content-type": "application/xml" });
      response.end(
        "<Error><Code>NoSuchKey</Code><Message>No such key.</Message></Error>",
      );
      return;
    }
    response.writeHead(200, { "content-length": body.length });
    response.end(request.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve) => {
    server.listen(
      Number(process.env.POND_PROOF_BUCKET_PORT ?? 0),
      "127.0.0.1",
      () => {
        process.once("exit", () => server.close());
        resolve({ objects, port: server.address().port });
      },
    );
  });
}

const button = (label) =>
  `[...document.querySelectorAll("button")].find((entry) => entry.textContent === ${JSON.stringify(label)})`;

async function press(ctx, label) {
  await ctx.waitFor(() => ctx.eval(`Boolean(${button(label)})`), 15_000);
  await ctx.eval(`${button(label)}.click()`);
  await ctx.wait(400);
}

async function fill(ctx, label, text) {
  await ctx.eval(`(() => {
    const label = [...document.querySelectorAll("label")].find((entry) => entry.textContent === ${JSON.stringify(label)});
    const input = document.getElementById(label.htmlFor);
    input.focus();
    input.select();
  })()`);
  await ctx.type(text);
}

const dialog = { selector: '[role="dialog"]', padding: 64 };
const page = { selector: "main", padding: 0 };

exports.run = async (ctx) => {
  const bucket = await startBucket();
  await ctx.navigate("/settings/sync");
  await ctx.waitFor(
    () => ctx.eval(`Boolean(${button("Set Up Sync")})`),
    20_000,
  );
  await ctx.wait(600);
  await ctx.shot("01-off", { crop: page });

  await press(ctx, "Set Up Sync");
  await fill(ctx, "Endpoint", `http://127.0.0.1:${bucket.port}`);
  await fill(ctx, "Bucket", "pond");
  await fill(ctx, "Access Key ID", "proof-key");
  await fill(ctx, "Secret Access Key", "proof-secret");
  await ctx.eval("document.activeElement?.blur()");
  await ctx.wait(300);
  await ctx.shot("02-bucket", { crop: dialog });

  await press(ctx, "Connect");
  await ctx.waitFor(
    () => ctx.eval(`Boolean(${button("Turn On Sync")})`),
    15_000,
  );
  await fill(ctx, "Sync Password", "correct horse battery");
  await press(ctx, "Turn On Sync");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `Boolean(document.querySelector('[aria-label="Recovery Code"]'))`,
      ),
    30_000,
  );
  await ctx.eval("document.activeElement?.blur()");
  await ctx.wait(300);
  await ctx.shot("03-recovery-code", { crop: dialog });

  await press(ctx, "Done");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `document.body.textContent.includes("Synced") && !document.body.textContent.includes("Not synced yet")`,
      ),
    60_000,
  );
  await ctx.wait(600);
  await ctx.shot("04-synced", { crop: page });

  const keys = [...bucket.objects.keys()];
  const plain = [...bucket.objects.values()].filter((body) =>
    body.includes("info.json"),
  );
  if (
    keys.length < 3 ||
    plain.length > 0 ||
    keys.some((key) => key.includes(".info"))
  ) {
    throw new Error(
      `library-sync: expected sealed objects only, saw ${keys.length} keys, ${plain.length} readable`,
    );
  }
  const bytes = [...bucket.objects.values()].reduce(
    (sum, body) => sum + body.length,
    0,
  );
  console.log(
    `library-sync: bucket holds ${keys.length} sealed objects, ${bytes} bytes`,
  );
  const dump = process.env.POND_PROOF_BUCKET_DUMP;
  if (dump) {
    for (const [key, body] of bucket.objects) {
      const file = path.join(dump, "pond", key);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, body);
    }
    console.log(`library-sync: wrote the bucket to ${dump}`);
  }

  if (!process.env.POND_IPHONE) return;
  await press(ctx, "Show Code");
  await ctx.waitFor(
    () =>
      ctx.eval(
        `Boolean(document.querySelector('[aria-label="Pairing Code"] path'))`,
      ),
    15_000,
  );
  await ctx.wait(400);
  await ctx.shot("05-add-iphone", { crop: dialog });
  const pairing = await ctx.eval(
    `window.pond.query("librarySync.pairing", {})`,
  );
  if (!pairing?.ok || !pairing.link.startsWith("pond://pair?c=")) {
    throw new Error("library-sync: Add iPhone showed no pairing link");
  }
  const linkFile = process.env.POND_PROOF_PAIRING_LINK;
  if (linkFile) {
    writeFileSync(linkFile, `${pairing.link}\n`);
    console.log(`library-sync: wrote the pairing link to ${linkFile}`);
  }
};
