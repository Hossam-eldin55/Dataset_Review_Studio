import { describe, expect, it } from "vitest";
import {
  api,
  assignPortion,
  bootstrapAdmin,
  createDataset,
  createPortion,
  createUser,
  loginUser,
  responseJson,
  testEnv,
} from "./helpers/testEnv";

/**
 * The `/api/images` stats lookup used to run
 *   SELECT status, COUNT(*) FROM images WHERE ... GROUP BY status
 * over the whole dataset on every request. In production that statement alone
 * was 47% of reads (~9.24M rows over 470 calls for ~9,710 images).
 *
 * This test seeds a production-sized dataset, calls the same request shape
 * (`scope=mine`, the reviewer flow), and compares D1's reported `rows_read`
 * for the old aggregate vs the materialized counter lookup.
 */
const IMAGE_COUNT = 9_710;

async function seedImages(datasetId: string, portionId: string): Promise<void> {
  // One statement, N rows; the stats triggers fire per row just like ingest.
  await testEnv.DRS_DB.prepare(
    `WITH RECURSIVE seq(x) AS (
       SELECT 1
       UNION ALL
       SELECT x + 1 FROM seq WHERE x < ?3
     )
     INSERT INTO images
       (id, dataset_id, portion_id, image_key, image_url, thumb_url,
        r2_original_key, r2_thumb_key, r2_label_key, source_relative_path,
        filename, width, height, bytes, mime_type, status, labels_json,
        imported_labels_json, labels_version, labels_source, labels_edited_at,
        labels_edited_by, version, last_reviewed_at, last_reviewed_by,
        created_at, updated_at)
     SELECT
       'perf-' || printf('%06d', x),
       ?1, ?2,
       'perf/' || printf('%06d', x) || '.jpg',
       'https://perf.test/' || x || '.jpg',
       NULL,
       'perf/' || x, NULL, NULL,
       'perf/' || printf('%06d', x) || '.jpg',
       printf('%06d', x) || '.jpg',
       100, 100, 1000, 'image/jpeg',
       'pending',
       '{"format":"normalized_v1","boxes":[]}',
       '{"format":"normalized_v1","boxes":[]}',
       1, 'yolo', NULL, NULL, 1, NULL, NULL,
       '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
     FROM seq`,
  )
    .bind(datasetId, portionId, IMAGE_COUNT)
    .run();
}

describe("stats read cost", () => {
  it("reads a constant number of rows instead of scanning the dataset", async () => {
    const admin = await bootstrapAdmin();
    const reviewer = await createUser({ role: "reviewer" });
    const reviewerCookie = await loginUser(reviewer.email, reviewer.password);
    const dataset = await createDataset();
    const portion = await createPortion({ datasetId: dataset.id, ordinal: 0 });
    await assignPortion(portion.id, reviewer.id, admin.userId);

    await seedImages(dataset.id, portion.id);

    // Same request the reviewers hit in production.
    const res = await api(
      `/api/images?dataset_id=${dataset.id}&scope=mine&status=pending&limit=50`,
      { cookie: reviewerCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: unknown[];
      stats: { total: number; pending: number; reviewed: number };
    }>(res);
    expect(body.items).toHaveLength(50);
    expect(body.stats).toMatchObject({
      total: IMAGE_COUNT,
      pending: IMAGE_COUNT,
      reviewed: 0,
    });

    // Cost of the new counter lookup for the same `scope=mine` filters.
    const counter = await testEnv.DRS_DB.prepare(
      `SELECT COALESCE(SUM(ps.pending), 0) AS pending,
              COALESCE(SUM(ps.accepted), 0) AS accepted,
              COALESCE(SUM(ps.rejected), 0) AS rejected,
              COALESCE(SUM(ps.skipped), 0) AS skipped
       FROM portion_members pm
       JOIN portions p ON p.id = pm.portion_id
       JOIN portion_stats ps ON ps.portion_id = pm.portion_id
       WHERE pm.user_id = ?1 AND p.dataset_id = ?2`,
    )
      .bind(reviewer.id, dataset.id)
      .all();

    // Cost of the old stats aggregate over the same corpus.
    const scan = await testEnv.DRS_DB.prepare(
      `SELECT i.status, COUNT(*) AS n
       FROM images i
       WHERE i.dataset_id = ?1
         AND EXISTS (
           SELECT 1 FROM portion_members pm
           WHERE pm.portion_id = i.portion_id AND pm.user_id = ?2
         )
       GROUP BY i.status`,
    )
      .bind(dataset.id, reviewer.id)
      .all();

    const counterRows = counter.meta.rows_read;
    const scanRows = scan.meta.rows_read;

    console.log(
      `[stats perf] images=${IMAGE_COUNT} counter_rows_read=${counterRows} ` +
        `old_scan_rows_read=${scanRows}`,
    );

    expect(counter.results[0]).toMatchObject({
      pending: IMAGE_COUNT,
      accepted: 0,
      rejected: 0,
      skipped: 0,
    });
    // Counter read is O(portions), independent of the image count.
    expect(counterRows).toBeLessThanOrEqual(10);
    // The old aggregate is O(images) and dominates the request.
    expect(scanRows).toBeGreaterThanOrEqual(IMAGE_COUNT);
    expect(scanRows).toBeGreaterThan(counterRows * 100);
  }, 120_000);
});
