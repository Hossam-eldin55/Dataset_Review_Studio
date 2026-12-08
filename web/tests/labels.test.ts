import { describe, expect, it } from "vitest";
import {
  boxToRect,
  categoryColor,
  labelsEqual,
  moveRect,
  nextBoxId,
  normalizeRect,
  rectToBox,
  resizeRect,
  stableStringify,
} from "../src/lib/labels";

describe("label geometry", () => {
  it("converts between boxes and rects", () => {
    const rect = boxToRect({ cx: 0.5, cy: 0.4, w: 0.2, h: 0.1 });
    expect(rect.x).toBeCloseTo(0.4);
    expect(rect.y).toBeCloseTo(0.35);
    expect(rect.w).toBeCloseTo(0.2);
    expect(rect.h).toBeCloseTo(0.1);
    const box = rectToBox(rect, "b_0", 2, "moth");
    expect(box).toMatchObject({ id: "b_0", category_id: 2, category_name: "moth" });
    expect(box.cx).toBeCloseTo(0.5);
    expect(box.cy).toBeCloseTo(0.4);
  });

  it("normalizes drag points in any direction", () => {
    const rect = normalizeRect(0.8, 0.9, 0.2, 0.1);
    expect(rect.x).toBeCloseTo(0.2);
    expect(rect.y).toBeCloseTo(0.1);
    expect(rect.w).toBeCloseTo(0.6);
    expect(rect.h).toBeCloseTo(0.8);
  });

  it("clamps drag points to the image", () => {
    expect(normalizeRect(-0.5, -0.2, 1.4, 1.2)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("moves a box without leaving the image", () => {
    const moved = moveRect({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 0.9, -0.5);
    expect(moved.x).toBeCloseTo(0.8);
    expect(moved.y).toBeCloseTo(0);
    expect(moved.w).toBeCloseTo(0.2);
    expect(moved.h).toBeCloseTo(0.2);
  });

  it("resizes from handles and enforces a minimum size", () => {
    const base = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const east = resizeRect(base, "e", 0.1, 0);
    expect(east.w).toBeCloseTo(0.5);
    const west = resizeRect(base, "w", 0.1, 0);
    expect(west.x).toBeCloseTo(0.3);
    expect(west.w).toBeCloseTo(0.3);
    const tiny = resizeRect(base, "e", -10, 0);
    expect(tiny.w).toBeGreaterThan(0);
  });
});

describe("label helpers", () => {
  it("compares labels independent of key order", () => {
    const a = { format: "normalized_v1", boxes: [{ id: "b_0", cx: 0.5, cy: 0.5 }] };
    const b = { boxes: [{ cy: 0.5, cx: 0.5, id: "b_0" }], format: "normalized_v1" };
    expect(labelsEqual(a, b)).toBe(true);
    expect(stableStringify(a)).toBe(stableStringify(b));
  });

  it("generates the next stable box id", () => {
    expect(nextBoxId([])).toBe("b_0");
    expect(nextBoxId([{ id: "b_0" }, { id: "b_4" }, { id: "uuid" }])).toBe("b_5");
  });

  it("uses category colors with a deterministic fallback", () => {
    const categories = [{ id: 0, name: "beetle", color: "#123456" }];
    expect(categoryColor(categories, 0)).toBe("#123456");
    expect(categoryColor(categories, 7)).toBe(categoryColor(categories, 7));
  });
});
