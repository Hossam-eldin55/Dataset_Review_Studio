import type { PortionRow, Role } from "../types";
import { nowIso } from "../lib/time";
import { all, first, run } from "./helpers";

export interface PortionSummary extends PortionRow {
  is_assigned: number;
  member_count: number;
  pending_count: number;
  accepted_count: number;
  rejected_count: number;
  skipped_count: number;
}

export async function listPortions(
  db: D1Database,
  input: {
    datasetId: string;
    userId: string;
    role: Role;
    scope: "mine" | "all";
    limit: number;
  },
): Promise<PortionSummary[]> {
  const mineClause =
    input.scope === "mine" && input.role !== "admin"
      ? "AND EXISTS (SELECT 1 FROM portion_members pm2 WHERE pm2.portion_id = p.id AND pm2.user_id = ?2)"
      : "";

  const bindings = [input.datasetId, input.userId, input.limit];

  // Counters live in portion_stats and are maintained by triggers, so this is
  // one indexed join instead of six correlated COUNT(*) scans over every image.
  try {
    return await all<PortionSummary>(
      db,
      `SELECT p.id, p.dataset_id, p.name, p.slug, p.ordinal, p.start_index, p.end_index,
         COALESCE(ps.pending, 0) + COALESCE(ps.accepted, 0)
           + COALESCE(ps.rejected, 0) + COALESCE(ps.skipped, 0) AS image_count,
         p.is_active, p.created_at, p.updated_at,
         EXISTS(SELECT 1 FROM portion_members pm WHERE pm.portion_id = p.id AND pm.user_id = ?2) AS is_assigned,
         (SELECT COUNT(*) FROM portion_members pm3 WHERE pm3.portion_id = p.id) AS member_count,
         COALESCE(ps.pending, 0) AS pending_count,
         COALESCE(ps.accepted, 0) AS accepted_count,
         COALESCE(ps.rejected, 0) AS rejected_count,
         COALESCE(ps.skipped, 0) AS skipped_count
       FROM portions p
       LEFT JOIN portion_stats ps ON ps.portion_id = p.id
       WHERE p.dataset_id = ?1 ${mineClause}
       ORDER BY p.ordinal ASC
       LIMIT ?3`,
      bindings,
    );
  } catch {
    // Counter tables missing (migration not applied): use the live aggregate.
    return all<PortionSummary>(
      db,
      `SELECT p.id, p.dataset_id, p.name, p.slug, p.ordinal, p.start_index, p.end_index,
         (SELECT COUNT(*) FROM images i WHERE i.portion_id = p.id) AS image_count,
         p.is_active, p.created_at, p.updated_at,
         EXISTS(SELECT 1 FROM portion_members pm WHERE pm.portion_id = p.id AND pm.user_id = ?2) AS is_assigned,
         (SELECT COUNT(*) FROM portion_members pm3 WHERE pm3.portion_id = p.id) AS member_count,
         (SELECT COUNT(*) FROM images i2 WHERE i2.portion_id = p.id AND i2.status = 'pending') AS pending_count,
         (SELECT COUNT(*) FROM images i3 WHERE i3.portion_id = p.id AND i3.status = 'accepted') AS accepted_count,
         (SELECT COUNT(*) FROM images i4 WHERE i4.portion_id = p.id AND i4.status = 'rejected') AS rejected_count,
         (SELECT COUNT(*) FROM images i5 WHERE i5.portion_id = p.id AND i5.status = 'skipped') AS skipped_count
       FROM portions p
       WHERE p.dataset_id = ?1 ${mineClause}
       ORDER BY p.ordinal ASC
       LIMIT ?3`,
      bindings,
    );
  }
}

export async function getPortion(db: D1Database, id: string): Promise<PortionRow | null> {
  return first<PortionRow>(db, "SELECT * FROM portions WHERE id = ?1", [id]);
}

export async function assignedPortionIds(db: D1Database, userId: string): Promise<Set<string>> {
  const rows = await all<{ portion_id: string }>(
    db,
    "SELECT portion_id FROM portion_members WHERE user_id = ?1",
    [userId],
  );
  return new Set(rows.map((row) => row.portion_id));
}

export async function portionMembers(
  db: D1Database,
  portionId: string,
): Promise<Array<{ id: string; email: string; name: string; role: Role }>> {
  return all<{ id: string; email: string; name: string; role: Role }>(
    db,
    `SELECT u.id, u.email, u.name, u.role
     FROM portion_members pm JOIN users u ON u.id = pm.user_id
     WHERE pm.portion_id = ?1 ORDER BY u.email ASC`,
    [portionId],
  );
}

export async function renamePortion(
  db: D1Database,
  id: string,
  name: string,
): Promise<PortionRow | null> {
  await run(db, "UPDATE portions SET name = ?1, updated_at = ?2 WHERE id = ?3", [name, nowIso(), id]);
  return getPortion(db, id);
}

export async function replacePortionMembers(
  db: D1Database,
  portionId: string,
  userIds: string[],
  assignedBy: string,
): Promise<void> {
  const now = nowIso();
  const statements: D1PreparedStatement[] = [
    db.prepare("DELETE FROM portion_members WHERE portion_id = ?1").bind(portionId),
  ];
  for (const userId of userIds) {
    statements.push(
      db
        .prepare(
          "INSERT INTO portion_members (portion_id, user_id, assigned_by, created_at) VALUES (?1, ?2, ?3, ?4)",
        )
        .bind(portionId, userId, assignedBy, now),
    );
  }
  await db.batch(statements);
}

export async function createPortion(
  db: D1Database,
  input: {
    datasetId: string;
    name: string;
    slug: string;
    ordinal: number;
    startIndex: number;
    endIndex: number;
    imageCount: number;
  },
): Promise<PortionRow> {
  const existing = await first<PortionRow>(
    db,
    "SELECT * FROM portions WHERE dataset_id = ?1 AND ordinal = ?2",
    [input.datasetId, input.ordinal],
  );
  if (existing) return existing;
  const id = crypto.randomUUID();
  const now = nowIso();
  await run(
    db,
    `INSERT INTO portions (id, dataset_id, name, slug, ordinal, start_index, end_index, image_count, is_active, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, ?9)`,
    [
      id,
      input.datasetId,
      input.name,
      input.slug,
      input.ordinal,
      input.startIndex,
      input.endIndex,
      input.imageCount,
      now,
    ],
  );
  const row = await getPortion(db, id);
  if (!row) throw new Error("Failed to create portion");
  return row;
}
