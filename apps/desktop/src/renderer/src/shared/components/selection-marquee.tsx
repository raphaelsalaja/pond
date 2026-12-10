export interface SelectionRectangle {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function SelectionMarquee({
  rectangle,
  zIndex = 10,
}: {
  rectangle: SelectionRectangle;
  zIndex?: number;
}) {
  return (
    <div
      aria-hidden="true"
      data-selection-marquee=""
      style={{
        position: "fixed",
        pointerEvents: "none",
        zIndex,
        border: "1px solid var(--ds-accent)",
        background: "color-mix(in srgb, var(--ds-accent) 15%, transparent)",
        ...rectangle,
      }}
    />
  );
}
