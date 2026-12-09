/**
 * The WebGL2 side of Explore: one program, two instance buffers and one texture per atlas page. Instances are in world
 * units and the camera is a uniform, so the buffer of every card is written once and a zoomed-out map of any size is one
 * draw with no work per card. Closer in, the scene stages only the cards in view, grouped by page, one draw per group.
 */

/**
 * Floats per instance: rect (x, y, w, h in world units), uv (u0, v0, u1, v1), r, g and b, then how far the card fades
 * while the map is dimmed around a focus (0 stays bright).
 */
export const FLOATS = 12;

const VERTEX = `#version 300 es
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_rect;
layout(location = 2) in vec4 a_uv;
layout(location = 3) in vec3 a_rgb;
layout(location = 4) in float a_fade;
uniform vec2 u_view;
uniform vec2 u_origin;
uniform float u_zoom;
out vec2 v_uv;
out vec2 v_local;
flat out vec2 v_size;
flat out vec3 v_rgb;
flat out float v_fade;
void main() {
  vec2 size = a_rect.zw * u_zoom;
  vec2 p = (a_rect.xy - u_origin) * u_zoom + a_corner * size;
  vec2 clip = p / u_view * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = mix(a_uv.xy, a_uv.zw, a_corner);
  v_local = a_corner * size;
  v_size = size;
  v_rgb = a_rgb;
  v_fade = a_fade;
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform bool u_textured;
uniform sampler2D u_page;
uniform float u_dpr;
uniform float u_radius;
uniform float u_dim;
in vec2 v_uv;
in vec2 v_local;
flat in vec2 v_size;
flat in vec3 v_rgb;
flat in float v_fade;
out vec4 color;
void main() {
  vec4 fill = u_textured ? texture(u_page, v_uv) : vec4(v_rgb, 1.0);
  if (u_radius > 0.0) {
    vec2 q = abs(v_local - v_size * 0.5) - (v_size * 0.5 - u_radius);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_radius;
    fill *= clamp(0.5 - d * u_dpr, 0.0, 1.0);
  }
  color = fill * (1.0 - u_dim * v_fade);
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
 * What a frame shows: the view in CSS px, the world point at its top-left, CSS px per world unit, the card corner, and how
 * far dimmed cards have faded, 0 to 1.
 */
export interface View {
  width: number;
  height: number;
  dpr: number;
  x0: number;
  y0: number;
  zoom: number;
  radius: number;
  dim: number;
}

export function createGl(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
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
  const uDim = gl.getUniformLocation(program, "u_dim");
  gl.uniform1i(gl.getUniformLocation(program, "u_page"), 0);
  gl.enable(gl.BLEND);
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
  for (const location of [1, 2, 3, 4]) {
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

  function begin(view: View): void {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uView, view.width, view.height);
    gl.uniform2f(uOrigin, view.x0, view.y0);
    gl.uniform1f(uZoom, view.zoom);
    gl.uniform1f(uRadius, view.radius);
    gl.uniform1f(uDpr, view.dpr);
    gl.uniform1f(uDim, view.dim);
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
      begin(view);
      if (allCount === 0) return 0;
      gl.uniform1i(uTextured, 0);
      bindInstances(all, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, allCount);
      return 1;
    },
    /** Draws staged instances, one call per group. */
    draw(
      view: View,
      data: Float32Array,
      count: number,
      groups: ReadonlyArray<DrawGroup>,
    ): number {
      begin(view);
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
