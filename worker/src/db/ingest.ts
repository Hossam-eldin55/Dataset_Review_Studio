import type { Category, DatasetRow, ImageListRow, PortionRow } from "../types";
import { nowIso } from "../lib/time";
import { parseStoredLabels, sameLabels } from "../lib/labels";
import { uuidv5 } from "../lib/crypto";
import { first, run } from "./helpers";
import { getDataset, getDatasetBySlug } from "./datasets";

/**
 * Namespace used for deterministic portion UUIDv5 ids.
 * The M4 Python importer MUST use the same namespace + name (`<dataset_id>:<ordinal>`).
 */
export const PORTION_NAMESPACE = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";

export interface IngestImageInput {
  datasetId: string;
  portionId: string | null;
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
  now: string;
}

export async function upsertDataset(
  db: D1Database,
  input: {
    slug: string;
    name: string;
    description: string | null;
    categories: Category[];
    defaultPortionSize: number;
  },
): Promise<{ dataset: DatasetRow; created: boolean }> {
  const existing = await getDatasetBySlug(db, input.slug);
  const now = nowIso();
  if (existing) {
    await run(
      db,
      `UPDATE datasets
       SET name = ?1, description = ?2, categories_json = ?3, default_portion_size = ?4, updated_at = ?5
       WHERE id = ?6`,
      [
        input.name,
        input.description ?? existing.description,
        JSON.stringify(input.categories),
        input.defaultPortionSize,
        now,
        existing.id,
      ],
    );
    const dataset = await getDataset(db, existing.id);
    if (!dataset) throw new Error("Failed to update dataset");
    return { dataset, created: false };
  }

  const id = crypto.randomUUID();
  await run(
    db,
    `INSERT INTO datasets
      (id, name, slug, description, categories_json, default_portion_size, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
    [
      id,
      input.name,
      input.slug,
      input.description,
      JSON.stringify(input.categories),
      input.defaultPortionSize,
      now,
    ],
  );
  const dataset = await getDataset(db, id);
  if (!dataset) throw new Error("Failed to create dataset");
  return { dataset, created: true };
}

export async function ensurePortion(
  db: D1Database,
  input: { datasetId: string; ordinal: number; portionSize: number },
): Promise<{ portion: PortionRow; created: boolean }> {
  const existing = await first<PortionRow>(
    db,
    "SELECT * FROM portions WHERE dataset_id = ?1 AND ordinal = ?2",
    [input.datasetId, input.ordinal],
  );
  if (existing) return { portion: existing, created: false };

  const id = await uuidv5(`${input.datasetId}:${input.ordinal}`, PORTION_NAMESPACE);
  const name = `portion-${String(input.ordinal + 1).padStart(4, "0")}`;
  const startIndex = input.ordinal * input.portionSize;
  const endIndex = startIndex + input.portionSize - 1;
  const now = nowIso();

  await run(
    db,
    `INSERT OR IGNORE INTO portions
      (id, dataset_id, name, slug, ordinal, start_index, end_index, image_count, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, 1, ?8, ?8)`,
    [id, input.datasetId, name, name, input.ordinal, startIndex, endIndex, now],
  );

  const portion = await first<PortionRow>(
    db,
    "SELECT * FROM portions WHERE dataset_id = ?1 AND ordinal = ?2",
    [input.datasetId, input.ordinal],
  );
  if (!portion) throw new Error("Failed to create portion");
  return { portion, created: true };
}

export async function countImagesBefore(
  db: D1Database,
  datasetId: string,
  imageKey: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM images WHERE dataset_id = ?1 AND image_key < ?2",
    [datasetId, imageKey],
  );
  return Number(row?.n ?? 0);
}

export async function getImageByKey(
  db: D1Database,
  datasetId: string,
  imageKey: string,
): Promise<ImageListRow | null> {
  return first<ImageListRow>(
    db,
    `SELECT i.*, p.name AS portion_name
     FROM images i LEFT JOIN portions p ON p.id = i.portion_id
     WHERE i.dataset_id = ?1 AND i.image_key = ?2`,
    [datasetId, imageKey],
  );
}

export async function upsertImage(
  db: D1Database,
  input: IngestImageInput,
): Promise<{ row: ImageListRow; created: boolean; labelChanged: boolean }> {
  const existing = await getImageByKey(db, input.datasetId, input.imageKey);

  if (!existing) {
    const id = crypto.randomUUID();
    await run(
      db,
      `INSERT INTO images
        (id, dataset_id, portion_id, image_key, image_url, thumb_url, r2_original_key, r2_thumb_key,
         r2_label_key, source_relative_path, filename, width, height, bytes, mime_type, status,
         labels_json, imported_labels_json, labels_version, labels_source, labels_edited_at,
         labels_edited_by, version, last_reviewed_at, last_reviewed_by, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
               'pending', ?16, ?17, 1, ?18, NULL, NULL, 1, NULL, NULL, ?19, ?19)`,
      [
        id,
        input.datasetId,
        input.portionId,
        input.imageKey,
        input.imageUrl,
        input.thumbUrl,
        input.r2OriginalKey,
        input.r2ThumbKey,
        input.r2LabelKey,
        input.sourceRelativePath,
        input.filename,
        input.width,
        input.height,
        input.bytes,
        input.mimeType,
        input.labelsJson,
        input.importedLabelsJson,
        input.labelsSource,
        input.now,
      ],
    );
    const row = await getImageByKey(db, input.datasetId, input.imageKey);
    if (!row) throw new Error("Failed to insert image");
    return { row, created: true, labelChanged: false };
  }

  const preserveEdited = existing.labels_edited_at !== null;
  const labelChanged =
    !preserveEdited &&
    !sameLabels(parseStoredLabels(existing.labels_json), parseStoredLabels(input.labelsJson));

  const labelsJson = preserveEdited ? existing.labels_json : input.labelsJson;
  const labelsVersion = preserveEdited
    ? existing.labels_version
    : existing.labels_version + (labelChanged ? 1 : 0);
  const labelsSource = preserveEdited ? existing.labels_source : input.labelsSource;

  await run(
    db,
    `UPDATE images
     SET image_url = ?1,
         thumb_url = ?2,
         r2_original_key = ?3,
         r2_thumb_key = ?4,
         r2_label_key = ?5,
         source_relative_path = ?6,
         filename = ?7,
         width = ?8,
         height = ?9,
         bytes = ?10,
         mime_type = ?11,
         portion_id = ?12,
         labels_json = ?13,
         imported_labels_json = ?14,
         labels_version = ?15,
         labels_source = ?16,
         updated_at = ?17
     WHERE id = ?18`,
    [
      input.imageUrl,
      input.thumbUrl,
      input.r2OriginalKey,
      input.r2ThumbKey,
      input.r2LabelKey,
      input.sourceRelativePath,
      input.filename,
      input.width,
      input.height,
      input.bytes,
      input.mimeType,
      existing.portion_id ?? input.portionId,
      labelsJson,
      input.importedLabelsJson,
      labelsVersion,
      labelsSource,
      input.now,
      existing.id,
    ],
  );

  const row = await getImageByKey(db, input.datasetId, input.imageKey);
  if (!row) throw new Error("Failed to update image");
  return { row, created: false, labelChanged };
}
