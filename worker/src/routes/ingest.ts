import type { Env } from "../env";
import type { Category } from "../types";
import { getDatasetBySlug, parseCategoriesJson } from "../db/datasets";
import { first } from "../db/helpers";
import {
  countImagesBefore,
  ensurePortion,
  getImageByKey,
  upsertDataset,
  upsertImage,
} from "../db/ingest";
import { insertLabelEvent } from "../db/labels";
import { requireAdminOrAutomation } from "../lib/automation";
import { ApiError, json, readJson } from "../lib/http";
import { countBoxes, parseStoredLabels, validateLabels } from "../lib/labels";
import { nowIso } from "../lib/time";
import { assertInteger, requireString } from "../lib/validation";

const MAX_BATCH_IMAGES = 500;
const LABEL_SOURCES = new Set(["yolo", "coco", "unknown"]);

interface ParsedImage {
  imageKey: string;
  imageUrl: string;
  thumbUrl: string | null;
  r2OriginalKey: string;
  r2ThumbKey: string | null;
  r2LabelKey: string | null;
  sourceRelativePath: string;
  filename: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  mimeType: string | null;
  labelsSource: "yolo" | "coco" | "unknown";
  labelsJson: string;
  importedLabelsJson: string;
  portionOrdinal: number | null;
  warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableString(value: unknown, field: string, maxLength = 2000): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requireString(value, field, maxLength);
}

function optionalInteger(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  return assertInteger(value, field, 0);
}

export function normalizeImageKey(value: unknown): string {
  const raw = requireString(value, "image_key", 2000).replace(/\\/g, "/");
  const parts = raw
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0) {
    throw new ApiError(400, "INVALID_REQUEST", "image_key is required.");
  }
  if (parts.some((part) => part === "..")) {
    throw new ApiError(400, "INVALID_REQUEST", "image_key must not contain '..'.");
  }
  return parts.join("/");
}

function parseCategoriesInput(value: unknown, fallback: Category[]): Category[] {
  if (value === undefined || value === null) return fallback;
  if (!Array.isArray(value)) {
    throw new ApiError(400, "INVALID_REQUEST", "categories must be an array.");
  }
  const seen = new Set<number>();
  const categories: Category[] = [];
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) {
      throw new ApiError(400, "INVALID_REQUEST", `categories[${index}] must be an object.`);
    }
    const id = assertInteger(item.id, `categories[${index}].id`, 0);
    if (seen.has(id)) {
      throw new ApiError(400, "INVALID_REQUEST", `categories[${index}].id ${id} is duplicated.`);
    }
    seen.add(id);
    categories.push({
      id,
      name: requireString(item.name, `categories[${index}].name`, 200),
      color: typeof item.color === "string" && item.color.trim() ? item.color.trim() : "#888888",
    });
  }
  return categories;
}

function parseImage(item: unknown, index: number, categories: Category[]): ParsedImage {
  if (!isRecord(item)) {
    throw new ApiError(400, "INVALID_REQUEST", `images[${index}] must be an object.`);
  }
  const prefix = `images[${index}]`;
  const imageKey = normalizeImageKey(item.image_key);
  const imageUrl = requireString(item.image_url, `${prefix}.image_url`, 2000);
  const r2OriginalKey = requireString(item.r2_original_key, `${prefix}.r2_original_key`, 2000);
  const sourceRelativePath =
    nullableString(item.source_relative_path, `${prefix}.source_relative_path`) ?? imageKey;
  const filename =
    nullableString(item.filename, `${prefix}.filename`, 500) ??
    imageKey.split("/").pop() ??
    imageKey;

  const labelsSourceRaw = item.labels_source ?? "unknown";
  if (typeof labelsSourceRaw !== "string" || !LABEL_SOURCES.has(labelsSourceRaw)) {
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      `${prefix}.labels_source must be one of yolo, coco, unknown.`,
    );
  }

  const labelsInput = item.labels_json ?? item.imported_labels_json ?? {
    format: "normalized_v1",
    boxes: [],
  };
  const importedInput = item.imported_labels_json ?? item.labels_json ?? labelsInput;

  const labelsResult = validateLabels(labelsInput, categories, "import");
  const importedResult = validateLabels(importedInput, categories, "import");

  const portionOrdinal =
    item.portion_ordinal === undefined || item.portion_ordinal === null
      ? null
      : assertInteger(item.portion_ordinal, `${prefix}.portion_ordinal`, 0);

  return {
    imageKey,
    imageUrl,
    thumbUrl: nullableString(item.thumb_url, `${prefix}.thumb_url`),
    r2OriginalKey,
    r2ThumbKey: nullableString(item.r2_thumb_key, `${prefix}.r2_thumb_key`),
    r2LabelKey: nullableString(item.r2_label_key, `${prefix}.r2_label_key`),
    sourceRelativePath,
    filename,
    width: optionalInteger(item.width, `${prefix}.width`),
    height: optionalInteger(item.height, `${prefix}.height`),
    bytes: optionalInteger(item.bytes, `${prefix}.bytes`),
    mimeType: nullableString(item.mime_type, `${prefix}.mime_type`, 200),
    labelsSource: labelsSourceRaw as "yolo" | "coco" | "unknown",
    labelsJson: JSON.stringify(labelsResult.labels),
    importedLabelsJson: JSON.stringify(importedResult.labels),
    portionOrdinal,
    warnings: [...labelsResult.warnings, ...importedResult.warnings],
  };
}

export async function handleIngestImages(request: Request, env: Env): Promise<Response> {
  const actorUserId = await requireAdminOrAutomation(request, env);

  const body = await readJson<{
    dataset?: unknown;
    portion_size?: unknown;
    categories?: unknown;
    images?: unknown;
  }>(request);

  if (!isRecord(body.dataset)) {
    throw new ApiError(400, "INVALID_REQUEST", "dataset must be an object.");
  }
  const slug = requireString(body.dataset.slug, "dataset.slug", 200);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new ApiError(400, "INVALID_REQUEST", "dataset.slug must be lowercase alphanumeric with dashes.");
  }
  const name = requireString(body.dataset.name, "dataset.name", 200);
  const description = nullableString(body.dataset.description, "dataset.description", 2000);

  if (!Array.isArray(body.images)) {
    throw new ApiError(400, "INVALID_REQUEST", "images must be an array.");
  }
  if (body.images.length === 0) {
    throw new ApiError(400, "INVALID_REQUEST", "images must not be empty.");
  }
  if (body.images.length > MAX_BATCH_IMAGES) {
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      `images must contain at most ${MAX_BATCH_IMAGES} items per batch.`,
    );
  }

  const db = env.DRS_DB;
  const existingDatasetRow = await getDatasetBySlug(db, slug);
  const fallbackCategories = existingDatasetRow
    ? parseCategoriesJson(existingDatasetRow.categories_json)
    : [];
  const categories = parseCategoriesInput(body.categories, fallbackCategories);

  const portionSize =
    body.portion_size === undefined || body.portion_size === null
      ? (existingDatasetRow?.default_portion_size ?? 1000)
      : assertInteger(body.portion_size, "portion_size", 1);
  if (portionSize < 1) {
    throw new ApiError(400, "INVALID_REQUEST", "portion_size must be greater than 0.");
  }

  const parsedImages = body.images.map((item, index) => parseImage(item, index, categories));
  parsedImages.sort((a, b) => (a.imageKey < b.imageKey ? -1 : a.imageKey > b.imageKey ? 1 : 0));

  // Reject the whole batch before creating/updating the dataset if a URL is owned
  // by a different image. image_url is the status-update key and is globally unique.
  for (const image of parsedImages) {
    const urlOwner = await first<{ id: string; dataset_id: string; image_key: string }>(
      db,
      "SELECT id, dataset_id, image_key FROM images WHERE image_url = ?1",
      [image.imageUrl],
    );
    const sameImage =
      urlOwner &&
      existingDatasetRow &&
      urlOwner.dataset_id === existingDatasetRow.id &&
      urlOwner.image_key === image.imageKey;
    if (urlOwner && !sameImage) {
      throw new ApiError(
        400,
        "IMAGE_URL_CONFLICT",
        "image_url is already used by a different image.",
        {
          image_key: image.imageKey,
          existing_dataset_id: urlOwner.dataset_id,
          existing_image_key: urlOwner.image_key,
        },
      );
    }
  }

  const { dataset, created: datasetCreated } = await upsertDataset(db, {
    slug,
    name,
    description,
    categories,
    defaultPortionSize: portionSize,
  });

  const now = nowIso();
  const warnings: string[] = [];
  const seenKeys = new Set<string>();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let portionsCreated = 0;

  for (const image of parsedImages) {
    if (seenKeys.has(image.imageKey)) {
      skipped += 1;
      warnings.push(`${image.imageKey} appears more than once in the batch; kept the first.`);
      continue;
    }
    seenKeys.add(image.imageKey);

    const urlOwner = await first<{ id: string; dataset_id: string; image_key: string }>(
      db,
      "SELECT id, dataset_id, image_key FROM images WHERE image_url = ?1",
      [image.imageUrl],
    );
    if (urlOwner && (urlOwner.dataset_id !== dataset.id || urlOwner.image_key !== image.imageKey)) {
      throw new ApiError(
        400,
        "IMAGE_URL_CONFLICT",
        "image_url is already used by a different image.",
        {
          image_key: image.imageKey,
          existing_dataset_id: urlOwner.dataset_id,
          existing_image_key: urlOwner.image_key,
        },
      );
    }

    const existing = await getImageByKey(db, dataset.id, image.imageKey);
    let portionId = existing?.portion_id ?? null;
    if (!portionId) {
      let ordinal = image.portionOrdinal;
      if (ordinal === null) {
        const globalIndex = await countImagesBefore(db, dataset.id, image.imageKey);
        ordinal = Math.floor(globalIndex / portionSize);
      }
      const portion = await ensurePortion(db, {
        datasetId: dataset.id,
        ordinal,
        portionSize,
      });
      if (portion.created) portionsCreated += 1;
      portionId = portion.portion.id;
    }

    const result = await upsertImage(db, {
      datasetId: dataset.id,
      portionId,
      imageKey: image.imageKey,
      imageUrl: image.imageUrl,
      thumbUrl: image.thumbUrl,
      r2OriginalKey: image.r2OriginalKey,
      r2ThumbKey: image.r2ThumbKey,
      r2LabelKey: image.r2LabelKey,
      sourceRelativePath: image.sourceRelativePath,
      filename: image.filename,
      width: image.width,
      height: image.height,
      bytes: image.bytes,
      mimeType: image.mimeType,
      labelsSource: image.labelsSource,
      labelsJson: image.labelsJson,
      importedLabelsJson: image.importedLabelsJson,
      now,
    });

    if (result.created) created += 1;
    else updated += 1;

    if (result.labelChanged && actorUserId && existing) {
      await insertLabelEvent(db, {
        datasetId: dataset.id,
        imageId: result.row.id,
        userId: actorUserId,
        action: "import",
        fromLabelsVersion: existing.labels_version,
        toLabelsVersion: result.row.labels_version,
        boxCountBefore: countBoxes(parseStoredLabels(existing.labels_json)),
        boxCountAfter: countBoxes(parseStoredLabels(image.labelsJson)),
        summary: { source: image.labelsSource },
      });
    }

    warnings.push(...image.warnings.map((warning) => `${image.imageKey}: ${warning}`));
  }

  return json({
    dataset_id: dataset.id,
    dataset_created: datasetCreated,
    upserted: created + updated,
    created,
    updated,
    skipped,
    portions_created: portionsCreated,
    warnings,
  });
}
