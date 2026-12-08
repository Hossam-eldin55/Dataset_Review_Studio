import type { Category, NormalizedBox, NormalizedLabels } from "../api/types";

export const MIN_BOX_SIZE = 0.002;

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boxToRect(box: Pick<NormalizedBox, "cx" | "cy" | "w" | "h">): NormalizedRect {
  return {
    x: box.cx - box.w / 2,
    y: box.cy - box.h / 2,
    w: box.w,
    h: box.h,
  };
}

export function rectToBox(
  rect: NormalizedRect,
  id: string,
  categoryId: number,
  categoryName?: string,
): NormalizedBox {
  return {
    id,
    category_id: categoryId,
    ...(categoryName ? { category_name: categoryName } : {}),
    cx: round6(rect.x + rect.w / 2),
    cy: round6(rect.y + rect.h / 2),
    w: round6(rect.w),
    h: round6(rect.h),
  };
}

export function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeRect(ax: number, ay: number, bx: number, by: number): NormalizedRect {
  const x1 = clamp(Math.min(ax, bx), 0, 1);
  const y1 = clamp(Math.min(ay, by), 0, 1);
  const x2 = clamp(Math.max(ax, bx), 0, 1);
  const y2 = clamp(Math.max(ay, by), 0, 1);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Keep a rectangle inside the image while preserving its size. */
export function moveRect(rect: NormalizedRect, dx: number, dy: number): NormalizedRect {
  return {
    x: clamp(rect.x + dx, 0, 1 - rect.w),
    y: clamp(rect.y + dy, 0, 1 - rect.h),
    w: rect.w,
    h: rect.h,
  };
}

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Resize a rectangle by dragging one of its eight handles. */
export function resizeRect(
  rect: NormalizedRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
): NormalizedRect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;

  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN_BOX_SIZE);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN_BOX_SIZE, 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN_BOX_SIZE);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN_BOX_SIZE, 1);

  return { x: left, y: top, w: right - left, h: bottom - top };
}

export function emptyLabels(imageWidth?: number, imageHeight?: number): NormalizedLabels {
  return {
    format: "normalized_v1",
    ...(imageWidth ? { image_width: imageWidth } : {}),
    ...(imageHeight ? { image_height: imageHeight } : {}),
    boxes: [],
  };
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

export function labelsEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export function nextBoxId(boxes: Array<Pick<NormalizedBox, "id">>): string {
  let max = -1;
  for (const box of boxes) {
    const match = /^b_(\d+)$/.exec(box.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `b_${max + 1}`;
}

const FALLBACK_PALETTE = [
  "#e4572e",
  "#17bebb",
  "#ffc914",
  "#2e282a",
  "#76b041",
  "#5c6bc0",
  "#d81b60",
  "#8d6e63",
  "#00acc1",
  "#7cb342",
];

export function categoryColor(categories: Category[], categoryId: number): string {
  const category = categories.find((item) => item.id === categoryId);
  if (category?.color) return category.color;
  return FALLBACK_PALETTE[Math.abs(categoryId) % FALLBACK_PALETTE.length];
}

export function categoryName(categories: Category[], categoryId: number): string | undefined {
  return categories.find((item) => item.id === categoryId)?.name;
}
