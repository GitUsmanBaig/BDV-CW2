/** Bar with a 4px rounded data-end and a square baseline (grows upwards). */
export function barPathUp(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Bar hanging downwards from a baseline (rounded at the bottom data-end). */
export function barPathDown(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0 || w <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

export const AXIS_TEXT = "fill-[var(--ink-3)] text-[10px] tabular";
export const LABEL_TEXT = "fill-[var(--ink-2)] text-[10px]";
/** A surface-coloured outline that keeps a label readable where data passes behind it. */
export const HALO = { paintOrder: "stroke", stroke: "var(--surface)", strokeWidth: 4, strokeLinejoin: "round" } as const;
