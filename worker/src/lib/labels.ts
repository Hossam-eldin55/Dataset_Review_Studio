import type { Category } from "../types";
import { ApiError } from "./http";

export interface NormalizedBox {
  id: string;
  category_id: number;
  category_name?: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  confidence?: number;
}

export interface NormalizedLabelsV1 {
  format: "normalized_v1";
  image_width?: number;
  image_height?: number;
  boxes: NormalizedBox[];
}

export type LabelMode = "import" | "save";

export interface LabelParseResult {
  labels: NormalizedLabelsV1;
  warnings: string[];
}

export const MAX_BOXES = 500;
export const MAX_LABELS_BYTES = 256 * 1024;

const EPSILON = 1e-6;
const IMPORT_CLAMP_TOLERANCE = 1e-3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function invalid(errors: string[]): never {
  throw new ApiError(400, "INVALID_LABELS", "labels_json is invalid.", {
    errors: errors.slice(0, 20),
  });
}

/**
 * Canonical JSON so semantic comparisons ignore key order and formatting.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

export function parseStoredLabels(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function countBoxes(value: unknown): number {
  if (!isRecord(value) || !Array.isArray(value.boxes)) return 0;
  return value.boxes.length;
}

export function sameLabels(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

/**
 * Validate and normalize normalized_v1 labels.
 *
 * - `save` mode is strict: ids are required, out-of-bounds boxes are rejected.
 * - `import` mode generates deterministic `b_<n>` ids and clamps tiny
 *   out-of-bounds float noise, collecting warnings.
 */
export function validateLabels(
  input: unknown,
  categories: Category[],
  mode: LabelMode,
): LabelParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isRecord(input)) {
    invalid(["labels_json must be an object."]);
  }

  if (JSON.stringify(input).length > MAX_LABELS_BYTES) {
    throw new ApiError(413, "LABELS_TOO_LARGE", "labels_json exceeds the 256 KB limit.");
  }

  if (input.format !== "normalized_v1") {
    errors.push('labels_json.format must be "normalized_v1".');
  }

  let imageWidth: number | undefined;
  let imageHeight: number | undefined;
  for (const key of ["image_width", "image_height"] as const) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value) || (value as number) <= 0) {
      errors.push(`labels_json.${key} must be a positive integer.`);
    } else if (key === "image_width") {
      imageWidth = value as number;
    } else {
      imageHeight = value as number;
    }
  }

  if (!Array.isArray(input.boxes)) {
    errors.push("labels_json.boxes must be an array.");
    invalid(errors);
  }
  if (input.boxes.length > MAX_BOXES) {
    errors.push(`labels_json.boxes must contain at most ${MAX_BOXES} items.`);
  }

  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const seenIds = new Set<string>();
  const boxes: NormalizedBox[] = [];

  for (let index = 0; index < input.boxes.length; index += 1) {
    if (errors.length >= 20) break;
    const prefix = `boxes[${index}]`;
    const raw = input.boxes[index];
    if (!isRecord(raw)) {
      errors.push(`${prefix} must be an object.`);
      continue;
    }

    let id: string;
    if (typeof raw.id === "string" && raw.id.trim()) {
      id = raw.id.trim();
    } else if (mode === "import") {
      id = `b_${index}`;
    } else {
      errors.push(`${prefix}.id is required.`);
      id = `b_${index}`;
    }
    if (seenIds.has(id)) {
      errors.push(`${prefix}.id "${id}" is duplicated.`);
    } else {
      seenIds.add(id);
    }

    const categoryId = raw.category_id;
    let category: Category | undefined;
    if (!Number.isInteger(categoryId) || (categoryId as number) < 0) {
      errors.push(`${prefix}.category_id must be an integer >= 0.`);
    } else {
      category = categoryById.get(categoryId as number);
      if (!category) {
        errors.push(`${prefix}.category_id ${categoryId} does not exist in dataset categories.`);
      }
    }

    const geometry: Record<"cx" | "cy" | "w" | "h", number> = { cx: 0, cy: 0, w: 0, h: 0 };
    let geometryValid = true;
    for (const key of ["cx", "cy", "w", "h"] as const) {
      const value = raw[key];
      if (!isFiniteNumber(value)) {
        errors.push(`${prefix}.${key} must be a finite number.`);
        geometryValid = false;
        continue;
      }
      if (value < 0 || value > 1) {
        errors.push(`${prefix}.${key} must be within [0,1].`);
        geometryValid = false;
        continue;
      }
      geometry[key] = value;
    }
    if (geometry.w <= 0) {
      errors.push(`${prefix}.w must be greater than 0.`);
      geometryValid = false;
    }
    if (geometry.h <= 0) {
      errors.push(`${prefix}.h must be greater than 0.`);
      geometryValid = false;
    }
    if (geometry.w > 1 || geometry.h > 1) {
      errors.push(`${prefix} cannot be larger than the image.`);
      geometryValid = false;
    }

    if (geometryValid) {
      let { cx, cy, w, h } = geometry;
      let left = cx - w / 2;
      let right = cx + w / 2;
      let top = cy - h / 2;
      let bottom = cy + h / 2;
      const outOfBounds =
        left < -EPSILON || top < -EPSILON || right > 1 + EPSILON || bottom > 1 + EPSILON;

      if (outOfBounds) {
        const tolerance = mode === "import" ? IMPORT_CLAMP_TOLERANCE : EPSILON;
        if (
          left < -tolerance ||
          top < -tolerance ||
          right > 1 + tolerance ||
          bottom > 1 + tolerance
        ) {
          errors.push(`${prefix} is outside the image bounds.`);
          geometryValid = false;
        } else {
          left = Math.max(0, left);
          right = Math.min(1, right);
          top = Math.max(0, top);
          bottom = Math.min(1, bottom);
          cx = (left + right) / 2;
          cy = (top + bottom) / 2;
          w = right - left;
          h = bottom - top;
          warnings.push(`${prefix} was clamped to the image bounds.`);
        }
      }

      if (geometryValid) {
        geometry.cx = cx;
        geometry.cy = cy;
        geometry.w = w;
        geometry.h = h;
      }
    }

    let confidence: number | undefined;
    if (raw.confidence !== undefined && raw.confidence !== null) {
      if (!isFiniteNumber(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) {
        errors.push(`${prefix}.confidence must be a finite number within [0,1].`);
      } else {
        confidence = raw.confidence;
      }
    }

    if (!geometryValid || !category) continue;

    const box: NormalizedBox = {
      id,
      category_id: category.id,
      category_name: category.name,
      cx: round6(geometry.cx),
      cy: round6(geometry.cy),
      w: round6(geometry.w),
      h: round6(geometry.h),
    };
    if (confidence !== undefined) box.confidence = confidence;
    boxes.push(box);
  }

  if (errors.length > 0) invalid(errors);

  const labels: NormalizedLabelsV1 = { format: "normalized_v1", boxes };
  if (imageWidth !== undefined) labels.image_width = imageWidth;
  if (imageHeight !== undefined) labels.image_height = imageHeight;
  return { labels, warnings };
}
