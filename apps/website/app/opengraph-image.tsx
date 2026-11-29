import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Pond";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The wordmark's own proportions, 331.21 by 100, drawn 112 tall. */
const HEIGHT = 112;
const WIDTH = Math.round((HEIGHT * 331.21) / 100);

/** Pond's wordmark, centred on white: the mark and the name, the same file the site uses. */
export default async function OpengraphImage() {
  const svg = await readFile(
    join(process.cwd(), "public/brand/pond-wordmark.svg"),
  );
  const src = `data:image/svg+xml;base64,${svg.toString("base64")}`;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#ffffff",
      }}
    >
      <img src={src} width={WIDTH} height={HEIGHT} alt="Pond" />
    </div>,
    size,
  );
}
