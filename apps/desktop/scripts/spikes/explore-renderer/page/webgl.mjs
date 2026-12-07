/**
 * WebGL2 renderer: decoded thumbnails live in 2048² atlas pages, each page holding square slots of one tier, so a slot is
 * reused in place and eviction never fragments. The total number of pages is the decoded-texture byte budget.
 * Visible cards become instances sorted by page: one instanced draw for swatches, then one per page in use.
 */
import { TIERS } from "./thumbnails.mjs";

const PAGE = 2048;
const PAGE_BYTES = PAGE * PAGE * 4;
const FLOATS = 8;
/** Uploads are spread over frames so a burst of finished decodes never costs one long frame. */
const UPLOAD_BYTES_PER_FRAME = 6 * 1024 * 1024;

const VERTEX = `#version 300 es
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_rect;
layout(location = 2) in vec4 a_uv;
uniform vec2 u_view;
out vec2 v_uv;
out vec3 v_color;
void main() {
  vec2 p = a_rect.xy + a_corner * a_rect.zw;
  vec2 clip = p / u_view * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = mix(a_uv.xy, a_uv.zw, a_corner);
  v_color = a_uv.xyz;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform bool u_textured;
uniform sampler2D u_page;
in vec2 v_uv;
in vec3 v_color;
out vec4 color;
void main() {
  color = u_textured ? texture(u_page, v_uv) : vec4(v_color, 1.0);
}`;

function compile(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "shader failed");
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? "link failed");
  }
  return program;
}

function slotSide(tier) {
  return TIERS[tier];
}

export function createWebGL(canvas, { cards, pool, budgetBytes }) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("WebGL2 unavailable");
  const program = compile(gl);
  gl.useProgram(program);
  const uView = gl.getUniformLocation(program, "u_view");
  const uTextured = gl.getUniformLocation(program, "u_textured");
  gl.uniform1i(gl.getUniformLocation(program, "u_page"), 0);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const instances = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  gl.bufferData(gl.ARRAY_BUFFER, cards.count * FLOATS * 4, gl.DYNAMIC_DRAW);
  for (const [location, offset] of [
    [1, 0],
    [2, 16],
  ]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, FLOATS * 4, offset);
    gl.vertexAttribDivisor(location, 1);
  }

  const maxPages = Math.max(TIERS.length, Math.floor(budgetBytes / PAGE_BYTES));
  /** { texture, tier, keys: Int32Array, used: Int32Array, free: number[], hand } */
  const pages = [];
  /** key = card * 8 + tier → page index * 65536 + slot */
  const slots = new Map();
  const loaded = new Uint8Array(cards.count);
  const uploads = [];

  /** Staging: instances in visit order with their page, then sorted into `sorted` by page. -1 is a swatch. */
  const staged = new Float32Array(cards.count * FLOATS);
  const stagedPage = new Int16Array(cards.count);
  const sorted = new Float32Array(cards.count * FLOATS);
  let stagedCount = 0;
  let frame = 0;
  let width = 0;
  let height = 0;

  const stats = {
    decodedBytes: 0,
    decodedBytesPeak: 0,
    pages: 0,
    evictions: 0,
    pageSteals: 0,
    rejected: 0,
    uploadBytes: 0,
    drawCalls: 0,
    textured: 0,
    swatches: 0,
  };

  function newPage(tier) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, PAGE, PAGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const count = (PAGE / slotSide(tier)) ** 2;
    const page = {
      texture,
      tier,
      keys: new Int32Array(count).fill(-1),
      used: new Int32Array(count),
      free: Array.from({ length: count }, (_, i) => count - 1 - i),
      hand: 0,
    };
    pages.push(page);
    stats.pages = pages.length;
    return page;
  }

  function release(pageIndex, slot) {
    const page = pages[pageIndex];
    const key = page.keys[slot];
    if (key < 0) return;
    slots.delete(key);
    loaded[Math.floor(key / 8)] &= ~(1 << (key % 8));
    page.keys[slot] = -1;
    stats.decodedBytes -= slotSide(page.tier) ** 2 * 4;
    stats.evictions++;
  }

  /** A free slot of this tier, else a new page, else the clock hand's first slot not drawn last frame, else a stale page from another tier. */
  function allocate(tier) {
    for (const [index, page] of pages.entries()) {
      if (page.tier === tier && page.free.length > 0)
        return [index, page.free.pop()];
    }
    if (pages.length < maxPages) {
      newPage(tier);
      const index = pages.length - 1;
      return [index, pages[index].free.pop()];
    }
    for (const [index, page] of pages.entries()) {
      if (page.tier !== tier) continue;
      for (let step = 0; step < page.keys.length; step++) {
        const slot = page.hand;
        page.hand = (page.hand + 1) % page.keys.length;
        if (page.used[slot] < frame - 1) {
          release(index, slot);
          return [index, slot];
        }
      }
    }
    let stale = -1;
    let staleUse = frame - 30;
    for (const [index, page] of pages.entries()) {
      if (page.tier === tier) continue;
      let newest = 0;
      for (let slot = 0; slot < page.used.length; slot++) {
        if (page.keys[slot] >= 0) newest = Math.max(newest, page.used[slot]);
      }
      if (newest < staleUse) {
        staleUse = newest;
        stale = index;
      }
    }
    if (stale < 0) return null;
    const page = pages[stale];
    for (let slot = 0; slot < page.keys.length; slot++) release(stale, slot);
    const count = (PAGE / slotSide(tier)) ** 2;
    page.tier = tier;
    page.keys = new Int32Array(count).fill(-1);
    page.used = new Int32Array(count);
    page.free = Array.from({ length: count }, (_, i) => count - 1 - i);
    page.hand = 0;
    stats.pageSteals++;
    return [stale, page.free.pop()];
  }

  function accept(card, tier, bitmap) {
    uploads.push([card, tier, bitmap]);
  }

  function upload() {
    let budget = UPLOAD_BYTES_PER_FRAME;
    while (uploads.length > 0 && budget > 0) {
      const [card, tier, bitmap] = uploads.shift();
      const key = card * 8 + tier;
      if (slots.has(key)) {
        bitmap.close();
        continue;
      }
      const place = allocate(tier);
      if (!place) {
        bitmap.close();
        stats.rejected++;
        continue;
      }
      const [pageIndex, slot] = place;
      const page = pages[pageIndex];
      const side = slotSide(tier);
      const perRow = PAGE / side;
      gl.bindTexture(gl.TEXTURE_2D, page.texture);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        (slot % perRow) * side,
        Math.floor(slot / perRow) * side,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bitmap,
      );
      budget -= bitmap.width * bitmap.height * 4;
      stats.uploadBytes += bitmap.width * bitmap.height * 4;
      page.keys[slot] = key;
      page.used[slot] = frame;
      slots.set(key, {
        page: pageIndex,
        slot,
        w: bitmap.width,
        h: bitmap.height,
      });
      bitmap.close();
      loaded[card] |= 1 << tier;
      stats.decodedBytes += side * side * 4;
      stats.decodedBytesPeak = Math.max(
        stats.decodedBytesPeak,
        stats.decodedBytes,
      );
    }
  }

  function begin(frameNumber, viewWidth, viewHeight) {
    frame = frameNumber;
    width = viewWidth;
    height = viewHeight;
    stagedCount = 0;
    stats.textured = 0;
    stats.swatches = 0;
    upload();
  }

  function stage(x, y, w, h, a, b, c, d, page) {
    const o = stagedCount * FLOATS;
    staged[o] = x;
    staged[o + 1] = y;
    staged[o + 2] = w;
    staged[o + 3] = h;
    staged[o + 4] = a;
    staged[o + 5] = b;
    staged[o + 6] = c;
    staged[o + 7] = d;
    stagedPage[stagedCount++] = page;
  }

  function drawCard(card, x, y, w, h, tier) {
    const mask = tier < 0 ? 0 : loaded[card];
    if (mask !== 0) {
      let found = -1;
      for (let t = tier; t >= 0 && found < 0; t--)
        if (mask & (1 << t)) found = t;
      for (let t = tier + 1; t < TIERS.length && found < 0; t++) {
        if (mask & (1 << t)) found = t;
      }
      if (found >= 0) {
        const entry = slots.get(card * 8 + found);
        const page = pages[entry.page];
        page.used[entry.slot] = frame;
        const side = slotSide(found);
        const perRow = PAGE / side;
        /** Half a texel in from the image edge so linear filtering never samples a neighbour slot. */
        const u0 = ((entry.slot % perRow) * side + 0.5) / PAGE;
        const v0 = (Math.floor(entry.slot / perRow) * side + 0.5) / PAGE;
        stage(
          x,
          y,
          w,
          h,
          u0,
          v0,
          u0 + (entry.w - 1) / PAGE,
          v0 + (entry.h - 1) / PAGE,
          entry.page,
        );
        stats.textured++;
        return found >= tier;
      }
    }
    const [r, g, b] = pool[cards.pool[card]].rgb;
    stage(x, y, w, h, r, g, b, 0, -1);
    stats.swatches++;
    return tier < 0;
  }

  function end() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.063, 0.063, 0.071, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uView, width, height);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);

    /** Counting sort by page: swatches first, then page 0, 1, … */
    const counts = new Int32Array(pages.length + 1);
    for (let k = 0; k < stagedCount; k++) counts[stagedPage[k] + 1]++;
    const starts = new Int32Array(pages.length + 2);
    for (let p = 0; p <= pages.length; p++)
      starts[p + 1] = starts[p] + counts[p];
    const cursor = starts.slice();
    for (let k = 0; k < stagedCount; k++) {
      const at = cursor[stagedPage[k] + 1]++;
      sorted.set(staged.subarray(k * FLOATS, k * FLOATS + FLOATS), at * FLOATS);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sorted, 0, stagedCount * FLOATS);

    stats.drawCalls = 0;
    for (let p = 0; p <= pages.length; p++) {
      const count = counts[p];
      if (count === 0) continue;
      const first = starts[p];
      gl.uniform1i(uTextured, p === 0 ? 0 : 1);
      if (p > 0) gl.bindTexture(gl.TEXTURE_2D, pages[p - 1].texture);
      /** Instanced attributes start at `first`; rebinding the pointers is cheaper than a base-instance extension. */
      gl.vertexAttribPointer(
        1,
        4,
        gl.FLOAT,
        false,
        FLOATS * 4,
        first * FLOATS * 4,
      );
      gl.vertexAttribPointer(
        2,
        4,
        gl.FLOAT,
        false,
        FLOATS * 4,
        first * FLOATS * 4 + 16,
      );
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      stats.drawCalls++;
    }
  }

  function describe() {
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      context: "webgl2",
      gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unknown",
      maxPages,
      pageMB: PAGE_BYTES / 1024 / 1024,
    };
  }

  return {
    name: "webgl",
    begin,
    drawCard,
    end,
    accept,
    idle: () => uploads.length === 0,
    stats,
    describe,
  };
}
