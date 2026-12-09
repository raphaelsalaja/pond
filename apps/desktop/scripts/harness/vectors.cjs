/** Synthetic embeddings for harness Libraries, which are built without the embedding models. */
const { readdirSync } = require("node:fs");
const nodePath = require("node:path");

function hashTopic(id) {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  return Math.abs(hash);
}

/**
 * Bench Libraries are built without the embedding models, so no Save has a vector. This writes made-up ones straight into
 * the sandbox index, the way the pipeline stores them: 768-d text and image vectors around 80 random topics, under the
 * models the map is keyed by. Saves already given one are skipped, so a second theme's run finds everything in place.
 * `share` picks which Saves get theirs now: holding some back times the path that places arrivals. `topicOf` picks each
 * Save's topic, 0 to 79; by default a hash of its id, so a topic doesn't follow the order Saves were made in.
 */
function seedVectors(userData, version, share, topicOf = hashTopic) {
  const Database = require("better-sqlite3");
  const { load } = require("sqlite-vec");
  const [, textModel, clipModel] = version.split("|");
  const folder = nodePath.join(userData, "indexes");
  const file = readdirSync(folder).find((name) => name.endsWith(".db"));
  if (!file) throw new Error(`no index in ${folder}`);
  const sqlite = new Database(nodePath.join(folder, file));
  sqlite.pragma("busy_timeout = 30000");
  load(sqlite);
  let state = 1;
  const rng = () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const gaussian = () =>
    Math.sqrt(-2 * Math.log(rng() || 1e-12)) * Math.cos(2 * Math.PI * rng());
  const DIMS = 768;
  const TOPICS = 80;
  const centres = Array.from({ length: TOPICS * 2 }, () =>
    Float32Array.from({ length: DIMS }, gaussian),
  );
  const vector = (centre) => {
    const out = new Float32Array(DIMS);
    for (let j = 0; j < DIMS; j++) out[j] = centre[j] + gaussian() * 1.2;
    return Buffer.from(out.buffer);
  };
  const ids = sqlite
    .prepare(
      "SELECT id FROM saves WHERE deleted_at IS NULL AND (embedding_model IS NOT ? OR embedding IS NULL) ORDER BY id",
    )
    .all(textModel)
    .map((row) => row.id);
  const chosen = ids.filter((_, index) => share(index, ids.length));
  const began = performance.now();
  const textVec = sqlite.prepare(
    "INSERT INTO save_text_vec(save_id, embedding) VALUES (?, ?)",
  );
  const clipVec = sqlite.prepare(
    "INSERT INTO save_clip_vec(save_id, embedding) VALUES (?, ?)",
  );
  const dropText = sqlite.prepare(
    "DELETE FROM save_text_vec WHERE save_id = ?",
  );
  const dropClip = sqlite.prepare(
    "DELETE FROM save_clip_vec WHERE save_id = ?",
  );
  const mark = sqlite.prepare(
    "UPDATE saves SET embedding = '[0]', embedding_model = ?, clip_embedding = '[0]', clip_model = ? WHERE id = ?",
  );
  for (let start = 0; start < chosen.length; start += 5000) {
    sqlite.transaction(() => {
      for (const id of chosen.slice(start, start + 5000)) {
        const topic = topicOf(id) % TOPICS;
        dropText.run(id);
        dropClip.run(id);
        textVec.run(id, vector(centres[topic * 2]));
        clipVec.run(id, vector(centres[topic * 2 + 1]));
        mark.run(textModel, clipModel, id);
      }
    })();
  }
  sqlite.close();
  return { seeded: chosen.length, ms: Math.round(performance.now() - began) };
}

module.exports = { seedVectors };
