import { IconTrash, IconUndo, IconUpload, IconXmark } from "@pond/icons";
import { Button, Input, Toolbar, Tooltip } from "@pond/ui";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Silhouette } from "@/features/explore/lib/figures";
import styles from "./styles.module.css";

/** The mask's side in px, and the brush's width as a share of it. */
const SIZE = 128;
const BRUSH = 0.09;
/** An uploaded picture with no see-through parts is read as its darker parts. */
const DARK = 0.6;

type Point = readonly [number, number];

/** Reads a canvas's pixels as a mask: opaque where drawn or, for a solid picture, where it's dark. */
function maskOf(context: OffscreenCanvasRenderingContext2D): Uint8Array {
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  let clear = false;
  for (let i = 3; i < data.length; i += 4) {
    if ((data[i] ?? 0) < 250) {
      clear = true;
      break;
    }
  }
  const inside = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const r = (data[i * 4] ?? 0) / 255;
    const g = (data[i * 4 + 1] ?? 0) / 255;
    const b = (data[i * 4 + 2] ?? 0) / 255;
    const a = (data[i * 4 + 3] ?? 0) / 255;
    const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < DARK;
    inside[i] = a > 0.5 && (clear || dark) ? 1 : 0;
  }
  return inside;
}

/** Where a pointer is over the pad, 0–1 across and down. */
function at(event: React.PointerEvent<HTMLCanvasElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  return [
    (event.clientX - rect.left) / rect.width,
    (event.clientY - rect.top) / rect.height,
  ];
}

/** Paints strokes, 0–1 across and down, onto a `SIZE` canvas with the brush. */
function paint(
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  strokes: ReadonlyArray<ReadonlyArray<Point>>,
  ink: string,
): void {
  context.strokeStyle = ink;
  context.lineWidth = SIZE * BRUSH;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const stroke of strokes) {
    const [first, ...rest] = stroke;
    if (!first) continue;
    context.beginPath();
    context.moveTo(first[0] * SIZE, first[1] * SIZE);
    for (const [px, py] of rest.length > 0 ? rest : [first]) {
      context.lineTo(px * SIZE, py * SIZE);
    }
    context.stroke();
  }
}

/** The mask of a picture fitted into the pad, the earlier silhouette and the strokes. */
function silhouetteOf(
  picture: ImageBitmap | null,
  base: Silhouette | null,
  strokes: ReadonlyArray<ReadonlyArray<Point>>,
): Uint8Array {
  const work = new OffscreenCanvas(SIZE, SIZE).getContext("2d", {
    willReadFrequently: true,
  });
  if (!work) return new Uint8Array(SIZE * SIZE);
  let fromPicture: Uint8Array = new Uint8Array(SIZE * SIZE);
  if (picture) {
    const scale = Math.min(SIZE / picture.width, SIZE / picture.height);
    const w = picture.width * scale;
    const h = picture.height * scale;
    work.drawImage(picture, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    fromPicture = maskOf(work);
    work.clearRect(0, 0, SIZE, SIZE);
  }
  paint(work, strokes, "#000");
  const drawn = work.getImageData(0, 0, SIZE, SIZE).data;
  return fromPicture.map((value, i) =>
    value || (base?.inside[i] ?? 0) || (drawn[i * 4 + 3] ?? 0) > 127 ? 1 : 0,
  );
}

/**
 * The custom figure's editor: draw a silhouette with the pointer, or upload a picture whose see-through or dark parts
 * become one, then Use Shape. Undo takes back the last stroke and Clear starts over. `title` heads the view, with
 * those two and Close at the end of a row like the ones in the Organize panel it takes over.
 */
export function SilhouetteCreator({
  title,
  initial,
  onUse,
  onBack,
}: {
  title: ReactNode;
  initial: Silhouette | null;
  onUse: (drawn: Silhouette) => void;
  onBack: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [strokes, setStrokes] = useState<ReadonlyArray<ReadonlyArray<Point>>>(
    [],
  );
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [base, setBase] = useState<Silhouette | null>(initial);
  const drawing = useRef<Array<Point> | null>(null);
  const mask = useMemo(
    () => silhouetteOf(picture, base, strokes),
    [picture, base, strokes],
  );

  /** Shows the mask, and the stroke being drawn over it. */
  function show(): void {
    const canvas = canvasRef.current;
    const view = canvas?.getContext("2d");
    if (!canvas || !view) return;
    const ink = getComputedStyle(canvas).color;
    view.clearRect(0, 0, SIZE, SIZE);
    view.fillStyle = ink;
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (mask[i]) view.fillRect(i % SIZE, Math.floor(i / SIZE), 1, 1);
    }
    if (drawing.current) paint(view, [drawing.current], ink);
  }

  const repaint = useEffectEvent(show);
  useEffect(() => {
    repaint();
  }, [mask]);

  const empty = !mask.some(Boolean);
  return (
    <>
      <div className={styles.body}>
        <div className={styles.header}>
          {title}
          <Toolbar.Root aria-label="Shape" className={styles.edits}>
            <Tooltip label="Undo">
              <Toolbar.Button
                render={
                  <Button icon size="sm" variant="ghost" aria-label="Undo" />
                }
                disabled={strokes.length === 0}
                onClick={() => setStrokes((list) => list.slice(0, -1))}
              >
                <IconUndo />
              </Toolbar.Button>
            </Tooltip>
            <Tooltip label="Clear">
              <Toolbar.Button
                render={
                  <Button icon size="sm" variant="ghost" aria-label="Clear" />
                }
                disabled={empty}
                onClick={() => {
                  setStrokes([]);
                  setPicture(null);
                  setBase(null);
                }}
              >
                <IconTrash />
              </Toolbar.Button>
            </Tooltip>
          </Toolbar.Root>
          <Tooltip label="Close">
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Close Shape Creator"
              className={styles.close}
              onClick={onBack}
            >
              <IconXmark />
            </Button>
          </Tooltip>
        </div>
        <div className={styles.frame}>
          <canvas
            ref={canvasRef}
            width={SIZE}
            height={SIZE}
            className={styles.pad}
            aria-label="Draw a shape"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              drawing.current = [at(event)];
              show();
            }}
            onPointerMove={(event) => {
              if (!drawing.current) return;
              drawing.current.push(at(event));
              show();
            }}
            onPointerUp={() => {
              const stroke = drawing.current;
              drawing.current = null;
              if (stroke) setStrokes((list) => [...list, stroke]);
            }}
          />
          {empty ? (
            <p className={styles.hint}>Draw a shape, or upload an image.</p>
          ) : null}
        </div>
        <Input.Field
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          aria-label="Upload Image"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            void createImageBitmap(file).then((bitmap) => {
              setPicture(bitmap);
              setBase(null);
              setStrokes([]);
            });
          }}
        />
      </div>
      <div className={styles.footer}>
        <Button
          size="sm"
          variant="secondary"
          width="full"
          onClick={() => inputRef.current?.click()}
        >
          <IconUpload size={12} />
          Upload Image
        </Button>
        <Button
          size="sm"
          variant="primary"
          width="full"
          disabled={empty}
          onClick={() => {
            onUse({ size: SIZE, inside: mask });
          }}
        >
          Use Shape
        </Button>
      </div>
    </>
  );
}
