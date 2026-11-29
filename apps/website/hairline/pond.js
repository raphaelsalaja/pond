/**
 * Pond: the Pond mark as a low slab, its four round lobes around a square well,
 * and the well holding a 5 × 5 field of pillars, the Saves. The pointer is
 * projected onto the slab's top, and each pillar rises by its distance to it,
 * on its own spring. At rest the pillars form a low dune with a 3 × 3 dot mark
 * on the highest; pillars above half height take the bright stroke. The slider
 * is the reach, in cells.
 *
 * The slab's outline is the union of four circles and a square, read by a ray
 * from the centre, so it is drawn by hand: its fill, the bright edge where it
 * meets the ground in front, the bright top edge behind, and a dim crease in
 * front.
 */
const {
  Cam,
  clamp,
  facing,
  fit,
  prism,
  proj,
  rings,
  rrect,
  unproj,
  spring,
  stepS,
  flatDot,
  mk,
  place,
  pointer,
  put,
  register,
  disposer,
  solid,
  open,
  poly,
  ringAt,
} = globalThis.HL; // The Hairline page this figure is built into defines HL and hairline.

const LOBE = 30,
  OFF = 32,
  BAR = 45,
  SLAB = 6;
const N = 5,
  CELL = 12,
  FOOT = 9,
  HALF = (N * CELL) / 2,
  HMAX = 34;

/** Where a ray from the centre at angle a leaves the mark: four lobes and the square that joins them. */
function reach(a) {
  const dx = Math.cos(a),
    dy = Math.sin(a);
  let t = Math.min(
    BAR / Math.max(Math.abs(dx), 1e-6),
    BAR / Math.max(Math.abs(dy), 1e-6),
  );
  for (const [cx, cy] of [
    [-OFF, -OFF],
    [OFF, -OFF],
    [OFF, OFF],
    [-OFF, OFF],
  ]) {
    const b = dx * cx + dy * cy,
      disc = b * b - (cx * cx + cy * cy) + LOBE * LOBE;
    if (disc >= 0) t = Math.max(t, b + Math.sqrt(disc));
  }
  return t;
}

/** The mark's outline as ring samples {u, v, nu, nv}, outward normals from the neighbours. */
function outline(n) {
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2,
      r = reach(a);
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n],
      b = pts[(i + 1) % n];
    let nu = b[1] - a[1],
      nv = -(b[0] - a[0]);
    const len = Math.hypot(nu, nv) || 1;
    nu /= len;
    nv /= len;
    if (nu * p[0] + nv * p[1] < 0) {
      nu = -nu;
      nv = -nv;
    }
    return { u: p[0], v: p[1], nu, nv };
  });
}

/** The share of full height at u reaches from the pointer: 1 → .31 at 42% → .09 at the edge and beyond. */
const falloff = (u) =>
  u <= 0
    ? 1
    : u <= 0.417
      ? 1 - (u / 0.417) * 0.6875
      : u <= 1
        ? 0.3125 - ((u - 0.417) / 0.583) * 0.2185
        : 0.094;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  const C = Cam(45, 0.5, 1.95);
  const E = OFF + LOBE;
  fit(
    C,
    [
      [-E, -E, 0],
      [E, E, 0],
      [E, -E, 0],
      [-E, E, 0],
      [0, 0, SLAB + HMAX * 0.8],
    ],
    200,
    166,
  );
  const P = proj(C),
    front = facing(C);
  let R = value * CELL,
    over = null;
  const g = mk("g", {}, svg);

  // The slab: its fill, the front half of its foot, then its top over it.
  const ring = outline(180);
  const base = ringAt(P, ring, 0),
    top = ringAt(P, ring, SLAB);
  const sides = mk("g", {}, g);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    mk(
      "path",
      { class: "fo", d: poly([base[i], base[j], top[j], top[i]]) },
      sides,
    );
  }
  // Each piece of the outline faces the camera or not by its own outward normal, so none is left out.
  const faces = ring.map((a, k) => {
    const b = ring[(k + 1) % ring.length];
    let nu = b.v - a.v,
      nv = -(b.u - a.u);
    if (nu * (a.u + b.u) + nv * (a.v + b.v) < 0) {
      nu = -nu;
      nv = -nv;
    }
    return front({ u: (a.u + b.u) / 2, v: (a.v + b.v) / 2, nu, nv });
  });
  const edge = (pts, keep) => {
    let d = "";
    for (let k = 0; k < ring.length; k++) {
      if (keep(faces[k])) d += open([pts[k], pts[(k + 1) % ring.length]]);
    }
    return d;
  };
  mk("path", { class: "sil nf", d: edge(base, (f) => f) }, g);
  mk("path", { class: "fo", d: poly(top) }, g);
  mk("path", { class: "sil nf", d: edge(top, (f) => !f) }, g);
  mk("path", { class: "lo nf", d: edge(top, (f) => f) }, g);

  // The well's rim: the mark's inner square, as a dim line on the slab's top.
  const rim = rrect(-HALF - 1, -HALF - 1, HALF + 1, HALF + 1, 10, 4);
  mk("path", { class: "lo nf", d: poly(ringAt(P, rim, SLAB)) }, g);

  // The Saves: a 5 × 5 field of pillars, painted diagonal by diagonal from the far corner.
  const cols = [];
  for (let s = 0; s <= 2 * (N - 1); s++)
    for (let i = 0; i < N; i++) {
      const j = s - i;
      if (j < 0 || j >= N) continue;
      const u = i / (N - 1),
        v = j / (N - 1);
      const h0 =
        3 +
        13 * Math.exp(-((u - 0.25) ** 2 + (v - 0.7) ** 2) / 0.09) +
        7 * Math.exp(-((u - 0.78) ** 2 + (v - 0.3) ** 2) / 0.05);
      const x0 = -HALF + i * CELL + (CELL - FOOT) / 2,
        y0 = -HALF + j * CELL + (CELL - FOOT) / 2;
      const [r0, inner] = rings(x0, y0, x0 + FOOT, y0 + FOOT, 2.2, 0.8);
      cols.push({
        i,
        j,
        h0,
        ring: r0,
        inner,
        sp: spring(h0, { eps: 0.04 }),
        el: solid(g),
        drawn: Number.NaN,
      });
    }

  const mark = mk("g", {}, g),
    md = [];
  for (let k = 0; k < 9; k++)
    md.push(flatDot(mark, C, 0.5, k === 4 ? "dot" : "dot m"));
  const peak = cols.reduce((a, b) => (b.h0 > a.h0 ? b : a));
  const byCell = new Map(cols.map((c) => [c.i + "," + c.j, c]));
  let mc = null,
    want = peak;

  function drawMark() {
    if (want !== mc) {
      mc = want;
      mc.el.g.after(mark);
    }
    const cx = -HALF + (mc.i + 0.5) * CELL,
      cy = -HALF + (mc.j + 0.5) * CELL,
      h = SLAB + Math.max(0.6, mc.sp.x);
    md.forEach((el, k) =>
      place(el, P(cx + ((k % 3) - 1) * 2, cy + (Math.floor(k / 3) - 1) * 2, h)),
    );
  }
  function drawCol(c) {
    const h = Math.max(0.6, c.sp.x);
    if (h === c.drawn) return;
    c.drawn = h;
    put(c.el, prism(P, front, c.ring, c.inner, SLAB, SLAB + h));
    c.el.sil.classList.toggle("hi", h > HMAX * 0.5);
  }

  const B = register(stage, (dt) => {
    let m = false;
    for (const c of cols) {
      if (stepS(c.sp, dt)) m = true;
      drawCol(c);
    }
    drawMark();
    return m;
  });
  bag.add(B.unregister);

  function retarget() {
    for (const c of cols) {
      if (!over) {
        c.sp.t = c.h0;
        continue;
      }
      const dx = -HALF + (c.i + 0.5) * CELL - over[0],
        dy = -HALF + (c.j + 0.5) * CELL - over[1];
      c.sp.t = HMAX * falloff(Math.hypot(dx, dy) / R);
    }
    if (over) {
      const i = clamp(Math.floor((over[0] + HALF) / CELL), 0, N - 1),
        j = clamp(Math.floor((over[1] + HALF) / CELL), 0, N - 1);
      want = byCell.get(i + "," + j);
      read.textContent = `save ${i + 1}·${j + 1}`;
    } else {
      want = peak;
      read.textContent = "rest";
    }
    B.wake();
  }

  bag.add(
    pointer(stage, {
      move: (p) => {
        over = unproj(C, p[0], p[1], SLAB);
        retarget();
      },
      leave: () => {
        over = null;
        retarget();
      },
    }),
  );
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => {
      R = v * CELL;
      if (over) retarget();
    },
    destroy: bag.dispose,
  };
}

globalThis.hairline({
  name: "pond",
  means:
    "The Pond mark holds its Saves in its well; they rise under the pointer and fall off with distance.",
  rules: [1, 3, 5, 9],
  range: [1.4, 2.8, 4],
  tour: [[170, 150], [232, 152], [200, 184], null],
  mount,
});
