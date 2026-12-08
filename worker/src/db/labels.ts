import type { ImageListRow, LabelEventRow } from "../types";
import { nowIso } from "../lib/time";
import { run } from "./helpers";
import { getImageById } from "./images";

export async function updateImageLabels(
  db: D1Database,
  input: {
    imageId: string;
    expectedVersion: number;
    labelsJson: string;
    userId: string;
    now: string;
  },
): Promise<ImageListRow | null> {
  const result = await run(
    db,
    `UPDATE images
     SET labels_json = ?1,
         labels_version = labels_version + 1,
         version = version + 1,
         labels_edited_at = ?2,
         labels_edited_by = ?3,
         updated_at = ?2
     WHERE id = ?4 AND version = ?5`,
    [input.labelsJson, input.now, input.userId, input.imageId, input.expectedVersion],
  );
  // `meta.changes` may include trigger writes; the primary-key WHERE matches
  // at most one row, so 0 means no match.
  if (result.meta.changes === 0) return null;
  return getImageById(db, input.imageId);
}

export async function resetImageLabels(
  db: D1Database,
  input: {
    imageId: string;
    expectedVersion: number;
    now: string;
  },
): Promise<ImageListRow | null> {
  const result = await run(
    db,
    `UPDATE images
     SET labels_json = imported_labels_json,
         labels_version = labels_version + 1,
         version = version + 1,
         labels_edited_at = NULL,
         labels_edited_by = NULL,
         updated_at = ?1
     WHERE id = ?2 AND version = ?3`,
    [input.now, input.imageId, input.expectedVersion],
  );
  // See note above: trigger writes can make this greater than 1.
  if (result.meta.changes === 0) return null;
  return getImageById(db, input.imageId);
}

export async function insertLabelEvent(
  db: D1Database,
  input: {
    datasetId: string;
    imageId: string;
    userId: string;
    action: "save" | "reset" | "import";
    fromLabelsVersion: number;
    toLabelsVersion: number;
    boxCountBefore: number;
    boxCountAfter: number;
    summary?: Record<string, unknown>;
  },
): Promise<LabelEventRow> {
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  const summaryJson = JSON.stringify(input.summary ?? {});
  await run(
    db,
    `INSERT INTO label_events
      (id, dataset_id, image_id, user_id, action, from_labels_version, to_labels_version,
       box_count_before, box_count_after, created_at, summary_json)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    [
      id,
      input.datasetId,
      input.imageId,
      input.userId,
      input.action,
      input.fromLabelsVersion,
      input.toLabelsVersion,
      input.boxCountBefore,
      input.boxCountAfter,
      createdAt,
      summaryJson,
    ],
  );

  return {
    id,
    dataset_id: input.datasetId,
    image_id: input.imageId,
    user_id: input.userId,
    action: input.action,
    from_labels_version: input.fromLabelsVersion,
    to_labels_version: input.toLabelsVersion,
    box_count_before: input.boxCountBefore,
    box_count_after: input.boxCountAfter,
    created_at: createdAt,
    summary_json: summaryJson,
  };
}
