import { encodeCursor } from "../lib/cursor";
import type {
  Category,
  CursorPayload,
  ImageDetail,
  ImageListItem,
  ImageListRow,
  Role,
  Stats,
  Status,
} from "../types";
import { all, first, run } from "./helpers";
import { getDataset, parseCategories } from "./datasets";

export interface ImageFilters {
  datasetId: string;
  userId: string;
  role: Role;
  scope: "mine" | "all";
  status: Status | null;
  portionId: string | null;
  /** The single portion assigned to the viewer (null for admins/unassigned). */
  userPortionId: string | null;
  q: string | null;
  updatedFrom: string | null;
  updatedTo: string | null;
}

interface WhereParts {
  clause: string;
  bindings: (string | number | null)[];
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function buildBaseWhere(filters: ImageFilters, includeStatus: boolean): WhereParts {
  const where: string[] = ["i.dataset_id = ?"];
  const bindings: (string | number | null)[] = [filters.datasetId];

  if (filters.scope === "mine" && filters.role !== "admin") {
    // One portion per reviewer: an equality instead of a membership EXISTS,
    // so the planner can use (dataset_id, portion_id, status, image_key).
    if (filters.userPortionId) {
      where.push("i.portion_id = ?");
      bindings.push(filters.userPortionId);
    } else {
      where.push("1 = 0");
    }
  }
  if (filters.portionId) {
    where.push("i.portion_id = ?");
    bindings.push(filters.portionId);
  }
  if (filters.q) {
    const like = `%${escapeLike(filters.q)}%`;
    where.push("(i.filename LIKE ? ESCAPE '\\' OR i.image_key LIKE ? ESCAPE '\\')");
    bindings.push(like, like);
  }
  if (filters.updatedFrom) {
    where.push("i.updated_at >= ?");
    bindings.push(filters.updatedFrom);
  }
  if (filters.updatedTo) {
    where.push("i.updated_at < ?");
    bindings.push(filters.updatedTo);
  }
  if (includeStatus && filters.status) {
    where.push("i.status = ?");
    bindings.push(filters.status);
  }

  return { clause: where.join(" AND "), bindings };
}

export async function listImages(
  db: D1Database,
  filters: ImageFilters,
  sort: "path" | "updated",
  limit: number,
  cursor: CursorPayload | null,
  secret: string,
): Promise<{ rows: ImageListRow[]; nextCursor: string | null }> {
  const base = buildBaseWhere(filters, true);
  const bindings = [...base.bindings];
  let cursorClause = "";

  if (cursor) {
    if (sort === "path") {
      cursorClause = "AND (i.image_key > ? OR (i.image_key = ? AND i.id > ?))";
      bindings.push(cursor.key, cursor.key, cursor.id);
    } else {
      cursorClause = "AND (i.updated_at < ? OR (i.updated_at = ? AND i.id < ?))";
      bindings.push(cursor.key, cursor.key, cursor.id);
    }
  }

  bindings.push(limit + 1);
  const order = sort === "path" ? "i.image_key ASC, i.id ASC" : "i.updated_at DESC, i.id DESC";

  const rows = await all<ImageListRow>(
    db,
    `SELECT i.*, p.name AS portion_name
     FROM images i LEFT JOIN portions p ON p.id = i.portion_id
     WHERE ${base.clause} ${cursorClause}
     ORDER BY ${order}
     LIMIT ?`,
    bindings,
  );

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last
      ? await encodeCursor(
          {
            sort,
            key: sort === "path" ? last.image_key : last.updated_at,
            id: last.id,
          },
          secret,
        )
      : null;

  return { rows: items, nextCursor };
}

export async function listImagesForExport(
  db: D1Database,
  filters: ImageFilters,
  sort: "path" | "updated",
  limit: number,
  cursor: CursorPayload | null,
  secret: string,
): Promise<{ items: ImageDetail[]; nextCursor: string | null }> {
  const result = await listImages(db, filters, sort, limit, cursor, secret);
  const items: ImageDetail[] = [];
  for (const row of result.rows) {
    const dataset = await getDataset(db, row.dataset_id);
    const categories = dataset ? parseCategories(dataset) : [];
    items.push(toImageDetail(row, categories, true));
  }
  return { items, nextCursor: result.nextCursor };
}

interface CounterRow {
  pending: number;
  accepted: number;
  rejected: number;
  skipped: number;
}

function emptyCounts(): Record<Status, number> {
  return { pending: 0, accepted: 0, rejected: 0, skipped: 0 };
}

function counterCounts(row: CounterRow): Record<Status, number> {
  return {
    pending: Number(row.pending),
    accepted: Number(row.accepted),
    rejected: Number(row.rejected),
    skipped: Number(row.skipped),
  };
}

/**
 * Read the materialized counters when the request does not depend on a
 * dimension they do not track. `q` and the `updated_at` window still need the
 * live scan, so those requests get `null` and fall back to `scanStatusCounts`.
 *
 * Returns `null` when the counter tables are unavailable (migration not applied)
 * so the caller can fall back instead of failing.
 */
async function readCounterCounts(
  db: D1Database,
  filters: ImageFilters,
): Promise<Record<Status, number> | null> {
  if (filters.q || filters.updatedFrom || filters.updatedTo) return null;

  const scopeMine = filters.scope === "mine" && filters.role !== "admin";

  try {
    if (scopeMine) {
      // One portion per reviewer: a single counter row, no membership joins.
      if (!filters.userPortionId) return emptyCounts();
      // A specific portion only makes sense if it is the viewer's own.
      if (filters.portionId && filters.portionId !== filters.userPortionId) {
        return emptyCounts();
      }
      const row = await first<CounterRow>(
        db,
        `SELECT ps.pending, ps.accepted, ps.rejected, ps.skipped
         FROM portion_stats ps
         JOIN portions p ON p.id = ps.portion_id
         WHERE ps.portion_id = ?1 AND p.dataset_id = ?2`,
        [filters.userPortionId, filters.datasetId],
      );
      return row ? counterCounts(row) : emptyCounts();
    }

    if (filters.portionId) {
      const row = await first<CounterRow>(
        db,
        `SELECT ps.pending, ps.accepted, ps.rejected, ps.skipped
         FROM portion_stats ps
         JOIN portions p ON p.id = ps.portion_id
         WHERE ps.portion_id = ?1 AND p.dataset_id = ?2`,
        [filters.portionId, filters.datasetId],
      );
      return row ? counterCounts(row) : emptyCounts();
    }

    const row = await first<CounterRow>(
      db,
      `SELECT pending, accepted, rejected, skipped
       FROM dataset_stats
       WHERE dataset_id = ?1`,
      [filters.datasetId],
    );
    return row ? counterCounts(row) : emptyCounts();
  } catch {
    return null;
  }
}

async function scanStatusCounts(
  db: D1Database,
  filters: ImageFilters,
): Promise<Record<Status, number>> {
  const base = buildBaseWhere(filters, false);
  const rows = await all<{ status: Status; n: number }>(
    db,
    `SELECT i.status, COUNT(*) AS n FROM images i WHERE ${base.clause} GROUP BY i.status`,
    base.bindings,
  );

  const counts = emptyCounts();
  for (const row of rows) {
    counts[row.status] = Number(row.n);
  }
  return counts;
}

export async function getImageStats(db: D1Database, filters: ImageFilters): Promise<Stats> {
  const counts = (await readCounterCounts(db, filters)) ?? (await scanStatusCounts(db, filters));

  const total = counts.pending + counts.accepted + counts.rejected + counts.skipped;

  return {
    total,
    pending: counts.pending,
    accepted: counts.accepted,
    rejected: counts.rejected,
    skipped: counts.skipped,
    reviewed: counts.accepted + counts.rejected + counts.skipped,
    scope: filters.scope,
    portion_id: filters.portionId,
    updated_from: filters.updatedFrom,
    updated_to: filters.updatedTo,
  };
}

export async function getImageByUrl(db: D1Database, imageUrl: string): Promise<ImageListRow | null> {
  return first<ImageListRow>(
    db,
    `SELECT i.*, p.name AS portion_name
     FROM images i LEFT JOIN portions p ON p.id = i.portion_id
     WHERE i.image_url = ?1`,
    [imageUrl],
  );
}

export async function getImageById(db: D1Database, id: string): Promise<ImageListRow | null> {
  return first<ImageListRow>(
    db,
    `SELECT i.*, p.name AS portion_name
     FROM images i LEFT JOIN portions p ON p.id = i.portion_id
     WHERE i.id = ?1`,
    [id],
  );
}

export async function updateImageStatus(
  db: D1Database,
  input: {
    imageId: string;
    currentStatus: Status;
    currentVersion: number;
    nextStatus: Status;
    userId: string;
    now: string;
  },
): Promise<boolean> {
  const result = await run(
    db,
    `UPDATE images
     SET status = ?1,
         version = version + 1,
         updated_at = ?2,
         last_reviewed_at = ?2,
         last_reviewed_by = ?3
     WHERE id = ?4 AND status = ?5 AND version = ?6`,
    [
      input.nextStatus,
      input.now,
      input.userId,
      input.imageId,
      input.currentStatus,
      input.currentVersion,
    ],
  );

  // D1's `meta.changes` also counts rows written by triggers (the stats
  // counters), so a successful single-row update reports more than 1 here.
  // The WHERE matches at most one row by primary key, so any match is >= 1.
  return result.meta.changes !== 0;
}

export function toImageListItem(row: ImageListRow, canEdit: boolean): ImageListItem {
  return {
    id: row.id,
    dataset_id: row.dataset_id,
    portion_id: row.portion_id,
    portion_name: row.portion_name,
    image_key: row.image_key,
    image_url: row.image_url,
    thumb_url: row.thumb_url,
    filename: row.filename,
    status: row.status,
    version: row.version,
    labels_version: row.labels_version,
    labels_edited_at: row.labels_edited_at,
    updated_at: row.updated_at,
    last_reviewed_at: row.last_reviewed_at,
    can_edit: canEdit,
  };
}

function parseLabels(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return { format: "normalized_v1", boxes: [] };
  }
}

export function toImageDetail(
  row: ImageListRow,
  categories: Category[],
  canEdit: boolean,
): ImageDetail {
  return {
    ...toImageListItem(row, canEdit),
    labels_json: parseLabels(row.labels_json),
    imported_labels_json: parseLabels(row.imported_labels_json),
    labels_source: row.labels_source,
    width: row.width,
    height: row.height,
    bytes: row.bytes,
    mime_type: row.mime_type,
    categories,
  };
}
