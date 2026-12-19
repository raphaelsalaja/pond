/**
 * Seeds video-download failure rows straight into the index, then shows what Library Health makes of them:
 * one oversized skip the raised cap now covers, one terminal dead end, one interrupted download that ran out of retries.
 * The rail keeps one genuinely dead Save so the downloads dot reads negative with nothing moving.
 */
const { readdirSync, statSync } = require("node:fs");
const path = require("node:path");

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    try {
      if (statSync(file).isDirectory()) yield* walk(file);
      else yield file;
    } catch {
      /* transient files */
    }
  }
}

function openIndexDb(sandbox) {
  const candidates = [...walk(sandbox)].filter(
    (file) => file.endsWith(".db") && !file.endsWith("global.db"),
  );
  let sqlite;
  try {
    /** The desktop app aliases better-sqlite3 to the multiple-ciphers build. */
    sqlite = require("better-sqlite3");
  } catch {
    sqlite = require(
      path.join(
        __dirname,
        "../../../../node_modules/.pnpm/better-sqlite3-multiple-ciphers@13.0.3/node_modules/better-sqlite3-multiple-ciphers",
      ),
    );
  }
  for (const file of candidates) {
    try {
      const db = sqlite(file);
      db.pragma("busy_timeout = 5000");
      db.prepare("SELECT 1 FROM tasks LIMIT 1").get();
      return db;
    } catch {
      /* not the index */
    }
  }
  throw new Error(`No index db under ${sandbox}`);
}

let sequence = 0;
function id() {
  sequence += 1;
  return `01PROOFHEALTH0000000000000${String(sequence).padStart(2, "0")}`;
}

function insertSave(db, save) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO saves (id, source, source_id, url, title, description, author, media_type, raw_json, files, width, height, status, saved_at, created_at)
     VALUES (@id, 'youtube', @sourceId, @url, @title, @description, @author, 'video', @rawJson, @files, 1280, 720, @status, @now, @now)`,
  ).run({
    sourceId: save.videoId,
    url: `https://www.youtube.com/watch?v=${save.videoId}`,
    rawJson: JSON.stringify({
      capture: {
        id: save.videoId,
        source: "youtube",
        url: `https://www.youtube.com/watch?v=${save.videoId}`,
        title: save.title,
        media: [
          {
            url: `https://www.youtube.com/watch?v=${save.videoId}`,
            type: "video",
            posterUrl: `https://i.ytimg.com/vi/${save.videoId}/maxresdefault.jpg`,
          },
        ],
      },
      extractorId: "youtube",
      extractedAt: new Date(now).toISOString(),
    }),
    files: JSON.stringify([
      {
        kind: "poster",
        path: "poster-1.jpg",
        sha256: "0".repeat(64),
        size: 175_738,
        mimeType: "image/jpeg",
        width: 1280,
        height: 720,
      },
    ]),
    now,
    ...save,
  });
}

function insertVideoTask(db, saveId, task) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO tasks (id, save_id, source, op, status, attempts, max_attempts, last_error, failed_at, completed_at, created_at, updated_at)
     VALUES (@taskId, @saveId, 'youtube', 'fetch_video_ytdlp', 'done', @attempts, 3, @error, @now, @now, @now, @now)`,
  ).run({ taskId: id(), saveId, now, ...task });
}

module.exports.run = async (ctx) => {
  const db = openIndexDb(ctx.sandbox);
  /** Seed ingestion keeps working in the background; settle it so the queue reads idle. */
  db.prepare(
    "UPDATE tasks SET status = 'done', completed_at = ? WHERE status NOT IN ('done', 'cancelled')",
  ).run(Date.now());
  db.prepare(
    "UPDATE saves SET status = 'complete' WHERE status != 'complete'",
  ).run();

  const oversized = id();
  insertSave(db, {
    id: oversized,
    videoId: "RwXkCSsHP10",
    title: "My Dream Tech Closet: How I Organize ALL of My Gear!",
    description: "A full tour of one very organised tech closet.",
    author: "Jake Tropy",
    status: "complete",
  });
  insertVideoTask(db, oversized, {
    attempts: 1,
    error: `OversizedVideoError: fetch-video-ytdlp: video is over the 100 MB size limit for ${oversized}`,
  });

  const terminal = id();
  insertSave(db, {
    id: terminal,
    videoId: "LOEWExxxxx1",
    title: "LOEWE Fall 2025 Runway Show",
    description: "The full runway video.",
    author: "LOEWE",
    status: "complete",
  });
  insertVideoTask(db, terminal, {
    attempts: 1,
    error: `TerminalError: fetch-video-ytdlp: no video link in the capture for ${terminal}`,
  });

  const interrupted = id();
  insertSave(db, {
    id: interrupted,
    videoId: "aqz-KE-bpKQ",
    title: "Big Buck Bunny 1080p",
    description: "Open movie, ten minutes long.",
    author: "Blender Foundation",
    status: "complete",
  });
  insertVideoTask(db, interrupted, {
    attempts: 3,
    error: `TransientError: fetch-video-ytdlp: no video produced for ${interrupted}`,
  });

  /** One dead Save keeps the rail dot honest: work remains, nothing is moving. */
  const stuck = id();
  insertSave(db, {
    id: stuck,
    videoId: "GONExxxxxxx2",
    title: "Deleted behind the scenes reel",
    description: "The post is gone.",
    author: "studio",
    status: "failed",
  });
  const now = Date.now();
  db.prepare(
    `INSERT INTO tasks (id, save_id, source, op, status, attempts, max_attempts, last_error, failed_at, created_at, updated_at)
     VALUES (?, ?, 'youtube', 'fetch_video_ytdlp', 'dead', 1, 3, ?, ?, ?, ?)`,
  ).run(
    id(),
    stuck,
    `ExtractorError: fetch-video-ytdlp: video unavailable for ${stuck}`,
    now,
    now,
    now,
  );
  db.close();

  /* The rail badge polls every 2 s; give it a cycle before framing the library. */
  await ctx.wait(3200);
  await ctx.navigate("/");
  await ctx.waitFor(async () => {
    const summary = await ctx.query("queue.summary", {});
    return summary.actionable > 0 && summary.running === 0;
  }, 15_000);
  await ctx.shot(`01-rail-negative-${ctx.theme}`, {
    crop: { selector: 'button[aria-label^="Downloads"]', padding: 100 },
  });

  await ctx.navigate("/settings/health");
  await ctx.waitFor(async () => {
    const overview = await ctx.query("libraryHealth.overview", {});
    return (overview.missingVideos?.length ?? 0) >= 3;
  }, 15_000);
  await ctx.wait(1200);
  /** The overview poll refreshes every 5 s; wait until the categories actually list the entries. */
  await ctx.waitFor(async () => {
    const text = await ctx.eval(`document.body.innerText`);
    return text.includes("1 blocked");
  }, 25_000);
  await ctx.eval(
    `document.querySelector('button[aria-label="Review Downloads"]').scrollIntoView({ block: "center" })`,
  );
  await ctx.wait(400);
  await ctx.shot(`02-health-categories-${ctx.theme}`);
  await ctx.click('button[aria-label="Review Downloads"]');
  await ctx.wait(800);
  await ctx.shot(`03-drilldown-${ctx.theme}`);

  /* Expanding a row shows why it is there and what its button does. */
  await ctx.click(
    'ul[aria-label="Affected Saves"] > li:nth-child(2) button[aria-expanded]',
  );
  await ctx.click(
    'ul[aria-label="Affected Saves"] > li:nth-child(3) button[aria-expanded]',
  );
  await ctx.wait(600);
  await ctx.shot(`04-drilldown-expanded-${ctx.theme}`);
};
