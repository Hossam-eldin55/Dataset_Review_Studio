import { describe, expect, it } from "vitest";
import {
  api,
  assignPortion,
  bootstrapAdmin,
  createDataset,
  createUser,
  loginUser,
  responseJson,
  testEnv,
} from "./helpers/testEnv";

/**
 * Regression guard for the one-portion list query.
 *
 * With the old many-to-many membership check the plan walked
 * `(dataset_id, image_key)` and evaluated an EXISTS per row, so a reviewer
 * whose portion sat mid-order read thousands of images to fill a 50-row page
 * (~5,153 rows in a 10k dataset). The equality + index added in 0005 keeps it
 * to about one index entry plus one table row per result.
 */
const PORTIONS = 100;
const PER_PORTION = 100;
const TOTAL = PORTIONS * PER_PORTION;

const LIST_SQL = `SELECT i.*, p.name AS portion_name
  FROM images i
  LEFT JOIN portions p ON p.id = i.portion_id
  WHERE i.dataset_id = ?1 AND i.portion_id = ?2 AND i.status = 'pending'
  ORDER BY i.image_key ASC, i.id ASC
  LIMIT ?3`;

async function seed(db: D1Database, datasetId: string): Promise<void> {
  await db
    .prepare(
      `WITH RECURSIVE seq(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM seq WHERE x < ?2 - 1)
       INSERT INTO portions
         (id,dataset_id,name,slug,ordinal,start_index,end_index,image_count,is_active,created_at,updated_at)
       SELECT 'por-'||printf('%03d',x), ?1, 'p'||x, 'p'||x, x, x*?3, x*?3+?3-1, ?3, 1,
              '2026-01-01T00:00:00Z','2026-01-01T00:00:00Z'
       FROM seq`,
    )
    .bind(datasetId, PORTIONS, PER_PORTION)
    .run();

  await db
    .prepare(
      `WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM seq WHERE x < ?2)
       INSERT INTO images
         (id,dataset_id,portion_id,image_key,image_url,thumb_url,r2_original_key,r2_thumb_key,r2_label_key,
          source_relative_path,filename,width,height,bytes,mime_type,status,labels_json,imported_labels_json,
          labels_version,labels_source,labels_edited_at,labels_edited_by,version,last_reviewed_at,last_reviewed_by,
          created_at,updated_at)
       SELECT 'img-'||printf('%06d',x), ?1, 'por-'||printf('%03d',(x-1)/?3),
              'img/'||printf('%06d',x), 'https://perf.test/'||x||'.jpg',
              NULL, 'perf/'||x, NULL, NULL, 'perf/'||printf('%06d',x)||'.jpg',
              printf('%06d',x)||'.jpg', 100, 100, 1000, 'image/jpeg', 'pending',
              '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
              1, 'yolo', NULL, NULL, 1, NULL, NULL,
              '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
       FROM seq`,
    )
    .bind(datasetId, TOTAL, PER_PORTION)
    .run();
}

describe("one-portion list query", () => {
  it("reads about one page instead of scanning the dataset", async () => {
    const admin = await bootstrapAdmin();
    const reviewer = await createUser({ role: "reviewer" });
    const reviewerCookie = await loginUser(reviewer.email, reviewer.password);
    const dataset = await createDataset();
    await seed(testEnv.DRS_DB, dataset.id);
    // A portion in the middle of the image_key order is the worst case.
    await assignPortion("por-050", reviewer.id, admin.userId);

    const plan = await testEnv.DRS_DB.prepare(`EXPLAIN QUERY PLAN ${LIST_SQL}`)
      .bind(dataset.id, "por-050", 51)
      .all<{ detail: string }>();
    expect(plan.results.some((row) => row.detail.includes("idx_images_dataset_portion_status_key"))).toBe(
      true,
    );

    const direct = await testEnv.DRS_DB.prepare(LIST_SQL)
      .bind(dataset.id, "por-050", 51)
      .all();
    expect(direct.results).toHaveLength(51);
    expect(direct.meta.rows_read).toBeLessThanOrEqual(200);

    const res = await api(
      `/api/images?dataset_id=${dataset.id}&scope=mine&status=pending&limit=50`,
      { cookie: reviewerCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{ can_edit: boolean }>;
      stats: { total: number; pending: number };
    }>(res);
    expect(body.items).toHaveLength(50);
    expect(body.items.every((item) => item.can_edit)).toBe(true);
    expect(body.stats).toMatchObject({ total: PER_PORTION, pending: PER_PORTION });
  }, 120_000);
});
