import { createPostRenderer } from "@pond/render";
import type { PostRenderer, PostRendererConfig } from "@pond/render";
import { PostRenderRequestSchema } from "./contract";
import type { PostRenderRequest, PostRenderResponse } from "./contract";

/** Runs in a utility process; main kills it to release the wasm memory. */
const [wasmPath, fontsDir, cacheDir] = process.argv.slice(2);

let renderer: Promise<PostRenderer> | null = null;

function getRenderer(): Promise<PostRenderer> {
  if (!wasmPath || !fontsDir) {
    return Promise.reject(
      new Error("post render worker started without paths"),
    );
  }
  if (!renderer) {
    const config: PostRendererConfig = { wasmPath, fontsDir };
    if (cacheDir) config.cacheDir = cacheDir;
    renderer = createPostRenderer(config);
  }
  return renderer;
}

async function draw(
  engine: PostRenderer,
  request: PostRenderRequest,
): Promise<PostRenderResponse> {
  try {
    const rendered =
      request.source === "twitter"
        ? await engine.render("twitter", request.post, request.options)
        : request.source === "bluesky"
          ? await engine.render("bluesky", request.post, request.options)
          : await engine.render("threads", request.post, request.options);
    return {
      id: request.id,
      status: "rendered",
      png: new Uint8Array(rendered.png),
      width: rendered.width,
      height: rendered.height,
      warnings: rendered.warnings,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { id: request.id, status: "failed", error: reason };
  }
}

/** One request at a time: main sends the next only after this one answers. */
async function handle(request: PostRenderRequest): Promise<PostRenderResponse> {
  let engine: PostRenderer;
  try {
    engine = await getRenderer();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { id: request.id, status: "unavailable", error: reason };
  }
  return draw(engine, request);
}

process.parentPort.on("message", (event) => {
  const parsed = PostRenderRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  void handle(parsed.data).then((response) => {
    process.parentPort.postMessage(response);
  });
});
