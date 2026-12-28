/**
 * Whether the main process runs the text model, and so builds Save text vectors, on this
 * computer. ONNX Runtime has no build for Intel Macs, so there the window's own worker does it.
 */
export function mainEmbedsSaveText(platform: string, arch: string): boolean {
  return platform !== "darwin" || arch !== "x64";
}
