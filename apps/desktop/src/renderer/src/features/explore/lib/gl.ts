import { HOVER_GROW, LIFT_ORDER, NEAREST, PASSING, Z_ORDER } from "./lens";
import type { LensSetting } from "./lens";

/** CSS px of the white frame round the hovered card. */
const HOVER_FRAME = 2.5;
/** CSS px of the accent ring round a card the lasso caught. */
const SELECTED_FRAME = 3;

/**
 * The WebGL2 side of Explore: one program, two instance buffers and one texture per atlas page. Instances are in world
 * units and the camera is a uniform, so the buffer of every card is written once and a zoomed-out map of any size is one
 * draw with no work per card. Closer in, the scene stages only the cards in view, grouped by page, one draw per group.
 */

/**
 * Floats per instance: rect (x, y, w, h in world units), uv (u0, v0, u1, v1), r, g and b, how far the card has faded,
 * 0 bright to 1 gone (around a focus, or when a filter leaves it out), its height out of the map, -1 to 1, and 1 when
 * the lasso has caught it.
 */
export const FLOATS = 14;

/** A float GLSL accepts, from a constant this file shares with the hit tests. */
function glsl(value: number): string {
  return value.toFixed(4);
}

const VERTEX = `#version 300 es
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_rect;
layout(location = 2) in vec4 a_uv;
layout(location = 3) in vec3 a_rgb;
layout(location = 4) in float a_fade;
layout(location = 5) in float a_z;
layout(location = 6) in float a_selected;
uniform vec2 u_view;
uniform vec2 u_origin;
uniform float u_zoom;
// x, y: the lens's centre in CSS px; z: its strength, 0–1.
uniform vec3 u_lens;
// The lens's radius in CSS px, how much a card at its centre grows, and how far cards lean out.
uniform vec3 u_lensSetting;
// x, y: the hovered card's corner in world units; z: how far it has risen, 0–1.
uniform vec3 u_hover;
// The world box the lens works in, min x, min y, max x, max y.
uniform vec4 u_lensBox;
// CSS px a card at height 1 stands out of the map, and the eye's distance from it in CSS px.
uniform float u_depth;
uniform float u_focal;
out vec2 v_uv;
out vec2 v_local;
flat out vec2 v_size;
flat out vec3 v_rgb;
flat out float v_fade;
flat out float v_hover;
flat out float v_selected;
const float PI = 3.14159265;
void main() {
  vec2 size = a_rect.zw * u_zoom;
  vec2 centre = (a_rect.xy - u_origin) * u_zoom + size * 0.5;
  // Depth: seen from u_focal px away, a card nearer the eye is larger and further from the middle, as perspective() in
  // lens.ts has it, and one about to pass the eye fades.
  float rise = a_z * u_depth;
  float persp = u_focal / max(u_focal - rise, u_focal * ${glsl(NEAREST)});
  vec2 middle = u_view * 0.5;
  centre = middle + (centre - middle) * persp;
  size *= persp;
  float passing = smoothstep(${glsl(PASSING[0])}, ${glsl(PASSING[1])}, rise / u_focal);
  float scale = 1.0;
  float lift = 0.0;
  // The lens: the same falloffs as bulge() in lens.ts, on the cards in its box.
  vec2 d = centre - u_lens.xy;
  float k = length(d) / u_lensSetting.x;
  vec2 mid = a_rect.xy + a_rect.zw * 0.5;
  bool boxed = all(greaterThanEqual(mid, u_lensBox.xy)) && all(lessThanEqual(mid, u_lensBox.zw));
  if (u_lens.z > 0.0 && u_lensSetting.y > 0.0 && k < 1.0 && boxed) {
    float move = (cos(k * k * PI) + 1.0) * 0.5;
    float grow = (cos(k * k * k * PI) + 1.0) * 0.5;
    centre += d * move * u_lensSetting.z * u_lens.z;
    scale = 1.0 + grow * u_lensSetting.y * u_lens.z;
    lift = grow * u_lens.z;
  }
  float hovered = all(lessThan(abs(a_rect.xy - u_hover.xy), vec2(0.001))) ? u_hover.z : 0.0;
  scale *= 1.0 + hovered * ${glsl(HOVER_GROW)};
  size *= scale;
  vec2 p = centre - size * 0.5 + a_corner * size;
  vec2 clip = p / u_view * 2.0 - 1.0;
  // Nearer is on top: the hovered card above all, then the cards the lens raised most, then the nearest; height() in
  // lens.ts orders hit tests the same way.
  float depth = hovered > 0.0 ? -0.99 : -${glsl(LIFT_ORDER)} * lift - ${glsl(Z_ORDER)} * a_z * step(0.0001, u_depth);
  gl_Position = vec4(clip.x, -clip.y, depth, 1.0);
  v_uv = mix(a_uv.xy, a_uv.zw, a_corner);
  v_local = a_corner * size;
  v_size = size;
  v_rgb = a_rgb;
  v_fade = 1.0 - (1.0 - a_fade) * (1.0 - passing);
  v_hover = hovered;
  v_selected = a_selected;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform bool u_textured;
uniform sampler2D u_page;
uniform float u_dpr;
uniform float u_radius;
in vec2 v_uv;
in vec2 v_local;
flat in vec2 v_size;
flat in vec3 v_rgb;
flat in float v_fade;
flat in float v_hover;
flat in float v_selected;
uniform vec3 u_accent;
out vec4 color;
void main() {
  vec4 fill = u_textured ? texture(u_page, v_uv) : vec4(v_rgb, 1.0);
  vec2 q = abs(v_local - v_size * 0.5) - (v_size * 0.5 - u_radius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_radius;
  // The hovered card's white frame, inside its edge.
  if (v_hover > 0.0 && d > -${glsl(HOVER_FRAME)}) fill = mix(fill, vec4(1.0), v_hover);
  // A caught card's accent ring, inside its edge.
  if (v_selected > 0.0 && d > -${glsl(SELECTED_FRAME)}) fill = vec4(u_accent, 1.0);
  float cover = clamp(0.5 - d * u_dpr, 0.0, 1.0);
  color = fill * cover * (1.0 - v_fade);
  // An edge pixel mostly outside the card, or a card mostly faded, mustn't hide a lower card's picture behind it.
  gl_FragDepth = cover < 0.5 || v_fade > 0.5 ? 1.0 : gl_FragCoord.z;
}`;

export const PAGE_SIZE = 2048;

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGL2 couldn't create a shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "Shader didn't compile");
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? "Program didn't link");
  }
  return program;
}

/** A run of instances drawn from one page, or as swatches when `page` is -1. */
export interface DrawGroup {
  page: number;
  first: number;
  count: number;
}

/**
 * What a frame shows: the view in CSS px, the world point at its top-left, CSS px per world unit and the card corner,
 * the lens's centre in CSS px, strength and the world box it works in, the hovered card's corner in world units and how
 * far it has risen, then how far in CSS px a card at height 1 stands out and how far away the eye is.
 */
export interface View {
  width: number;
  height: number;
  dpr: number;
  x0: number;
  y0: number;
  zoom: number;
  radius: number;
  lensX: number;
  lensY: number;
  lens: number;
  hoverX: number;
  hoverY: number;
  hover: number;
  lensBox: [number, number, number, number];
  lensSetting: LensSetting;
  /** The ring colour of cards the lasso caught, 0–1. */
  accent: readonly [number, number, number];
  depth: number;
  focal: number;
}

export function createGl(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: true,
    stencil: false,
    powerPreference: "high-performance",
  });
  if (!context) throw new Error("WebGL2 isn't available");
  const gl: WebGL2RenderingContext = context;
  const program = compile(gl);
  gl.useProgram(program);
  const uView = gl.getUniformLocation(program, "u_view");
  const uOrigin = gl.getUniformLocation(program, "u_origin");
  const uZoom = gl.getUniformLocation(program, "u_zoom");
  const uRadius = gl.getUniformLocation(program, "u_radius");
  const uTextured = gl.getUniformLocation(program, "u_textured");
  const uDpr = gl.getUniformLocation(program, "u_dpr");
  const uLens = gl.getUniformLocation(program, "u_lens");
  const uHover = gl.getUniformLocation(program, "u_hover");
  const uLensBox = gl.getUniformLocation(program, "u_lensBox");
  const uLensSetting = gl.getUniformLocation(program, "u_lensSetting");
  const uAccent = gl.getUniformLocation(program, "u_accent");
  const uDepth = gl.getUniformLocation(program, "u_depth");
  const uFocal = gl.getUniformLocation(program, "u_focal");
  gl.uniform1i(gl.getUniformLocation(program, "u_page"), 0);
  gl.enable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  /** Cards at the same height draw in order, the later on top, as they did before the lens. */
  gl.depthFunc(gl.LEQUAL);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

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
  for (const location of [1, 2, 3, 4, 5, 6]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribDivisor(location, 1);
  }

  /** Every card as a swatch, written once and patched when a card's shape changes. */
  const all = gl.createBuffer();
  let allCount = 0;
  /** The cards in view this frame; grows to the most a frame has needed. */
  const staged = gl.createBuffer();
  let stagedCapacity = 0;
  const textures: Array<WebGLTexture> = [];

  function bindInstances(buffer: WebGLBuffer, first: number): void {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const stride = FLOATS * 4;
    for (const [location, size, offset] of [
      [1, 4, 0],
      [2, 4, 16],
      [3, 3, 32],
      [4, 1, 44],
      [5, 1, 48],
      [6, 1, 52],
    ] as const) {
      gl.vertexAttribPointer(
        location,
        size,
        gl.FLOAT,
        false,
        stride,
        first * stride + offset,
      );
    }
  }

  /** Sets the frame's uniforms; `clear` starts a new frame rather than drawing over the last pass. */
  function begin(view: View, clear: boolean): void {
    if (clear) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    gl.uniform2f(uView, view.width, view.height);
    gl.uniform2f(uOrigin, view.x0, view.y0);
    gl.uniform1f(uZoom, view.zoom);
    gl.uniform1f(uRadius, view.radius);
    gl.uniform1f(uDpr, view.dpr);
    gl.uniform3f(uLens, view.lensX, view.lensY, view.lens);
    gl.uniform3f(uAccent, view.accent[0], view.accent[1], view.accent[2]);
    gl.uniform3f(
      uLensSetting,
      view.lensSetting.radius,
      view.lensSetting.grow,
      view.lensSetting.push,
    );
    gl.uniform3f(uHover, view.hoverX, view.hoverY, view.hover);
    gl.uniform4f(
      uLensBox,
      view.lensBox[0],
      view.lensBox[1],
      view.lensBox[2],
      view.lensBox[3],
    );
    gl.uniform1f(uDepth, view.depth);
    gl.uniform1f(uFocal, view.focal);
    gl.bindVertexArray(vao);
  }

  return {
    /** Allocates the page's texture the first time the atlas hands it out. */
    ensurePage(page: number): void {
      if (textures[page]) return;
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, PAGE_SIZE, PAGE_SIZE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textures[page] = texture;
    },
    upload(page: number, x: number, y: number, image: ImageBitmap): void {
      gl.bindTexture(gl.TEXTURE_2D, textures[page] ?? null);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        x,
        y,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image,
      );
    },
    /** Writes every card's swatch instance. */
    setCards(data: Float32Array): void {
      allCount = data.length / FLOATS;
      gl.bindBuffer(gl.ARRAY_BUFFER, all);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    },
    /** Rewrites cards `first` to `end` (exclusive) from the same array `setCards` took. */
    patchCards(data: Float32Array, first: number, end: number): void {
      gl.bindBuffer(gl.ARRAY_BUFFER, all);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        first * FLOATS * 4,
        data,
        first * FLOATS,
        (end - first) * FLOATS,
      );
    },
    /** Draws every card as a swatch in one call. */
    drawAll(view: View): number {
      begin(view, true);
      if (allCount === 0) return 0;
      gl.uniform1i(uTextured, 0);
      bindInstances(all, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, allCount);
      return 1;
    },
    /** Draws staged instances, one call per group; with `over`, on top of what this frame already drew. */
    draw(
      view: View,
      data: Float32Array,
      count: number,
      groups: ReadonlyArray<DrawGroup>,
      over = false,
    ): number {
      begin(view, !over);
      if (count === 0) return 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, staged);
      if (count > stagedCapacity) {
        stagedCapacity = data.length / FLOATS;
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * FLOATS);
      let calls = 0;
      for (const group of groups) {
        if (group.count === 0) continue;
        gl.uniform1i(uTextured, group.page < 0 ? 0 : 1);
        if (group.page >= 0) {
          gl.bindTexture(gl.TEXTURE_2D, textures[group.page] ?? null);
        }
        bindInstances(staged, group.first);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, group.count);
        calls++;
      }
      return calls;
    },
    destroy(): void {
      for (const texture of textures) gl.deleteTexture(texture);
      textures.length = 0;
      gl.deleteBuffer(corners);
      gl.deleteBuffer(all);
      gl.deleteBuffer(staged);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}

export type Gl = ReturnType<typeof createGl>;
