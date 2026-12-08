import type {
  AuditEventRow,
  CursorPayload,
  LabelEventRow,
  ReviewEventRow,
  Status,
} from "../types";
import { nowIso } from "../lib/time";
import { all, run } from "./helpers";

export async function insertReviewEvent(
  db: D1Database,
  input: {
    datasetId: string;
    imageId: string;
    userId: string;
    fromStatus: Status;
    toStatus: Status;
    note: string | null;
  },
): Promise<ReviewEventRow> {
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  await run(
    db,
    `INSERT INTO review_events (id, dataset_id, image_id, user_id, from_status, to_status, created_at, note)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    [
      id,
      input.datasetId,
      input.imageId,
      input.userId,
      input.fromStatus,
      input.toStatus,
      createdAt,
      input.note,
    ],
  );
  return {
    id,
    dataset_id: input.datasetId,
    image_id: input.imageId,
    user_id: input.userId,
    from_status: input.fromStatus,
    to_status: input.toStatus,
    created_at: createdAt,
    note: input.note,
  };
}

export async function listReviewEvents(
  db: D1Database,
  imageId: string,
  limit: number,
  cursor: CursorPayload | null,
): Promise<ReviewEventRow[]> {
  const bindings: (string | number | null)[] = [imageId];
  let cursorClause = "";
  if (cursor) {
    cursorClause = "AND (e.created_at < ?2 OR (e.created_at = ?2 AND e.id < ?3))";
    bindings.push(cursor.key, cursor.id);
  }
  bindings.push(limit);

  return all<ReviewEventRow>(
    db,
    `SELECT e.*, u.name AS user_name, u.email AS user_email
     FROM review_events e JOIN users u ON u.id = e.user_id
     WHERE e.image_id = ?1 ${cursorClause}
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT ?${bindings.length}`,
    bindings,
  );
}

export interface AuditFilters {
  datasetId: string;
  status: Status | null;
  userId: string | null;
  from: string | null;
  to: string | null;
}

function auditWhere(filters: AuditFilters): { clause: string; bindings: string[] } {
  const conditions = ["e.dataset_id = ?"];
  const bindings: string[] = [filters.datasetId];
  if (filters.status) {
    conditions.push("e.to_status = ?");
    bindings.push(filters.status);
  }
  if (filters.userId) {
    conditions.push("e.user_id = ?");
    bindings.push(filters.userId);
  }
  if (filters.from) {
    conditions.push("e.created_at >= ?");
    bindings.push(filters.from);
  }
  if (filters.to) {
    conditions.push("e.created_at < ?");
    bindings.push(filters.to);
  }
  return { clause: conditions.join(" AND "), bindings };
}

export async function listAuditEvents(
  db: D1Database,
  filters: AuditFilters,
  limit: number,
  cursor: CursorPayload | null,
): Promise<AuditEventRow[]> {
  const { clause, bindings } = auditWhere(filters);
  const values: (string | number)[] = [...bindings];
  let cursorClause = "";
  if (cursor) {
    cursorClause = "AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))";
    values.push(cursor.key, cursor.key, cursor.id);
  }
  values.push(limit);

  return all<AuditEventRow>(
    db,
    `SELECT e.*, u.name AS user_name, u.email AS user_email,
            i.image_url AS image_url, i.image_key AS image_key,
            p.name AS portion_name
     FROM review_events e
     JOIN users u ON u.id = e.user_id
     JOIN images i ON i.id = e.image_id
     LEFT JOIN portions p ON p.id = i.portion_id
     WHERE ${clause} ${cursorClause}
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT ?`,
    values,
  );
}

export async function listLabelEvents(
  db: D1Database,
  imageId: string,
  limit: number,
  cursor: CursorPayload | null,
): Promise<LabelEventRow[]> {
  const bindings: (string | number | null)[] = [imageId];
  let cursorClause = "";
  if (cursor) {
    cursorClause = "AND (e.created_at < ?2 OR (e.created_at = ?2 AND e.id < ?3))";
    bindings.push(cursor.key, cursor.id);
  }
  bindings.push(limit);

  return all<LabelEventRow>(
    db,
    `SELECT e.*, u.name AS user_name, u.email AS user_email
     FROM label_events e JOIN users u ON u.id = e.user_id
     WHERE e.image_id = ?1 ${cursorClause}
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT ?${bindings.length}`,
    bindings,
  );
}
