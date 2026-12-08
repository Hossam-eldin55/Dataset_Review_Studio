import { describe, expect, it } from "vitest";
import {
  api,
  assignPortion,
  bootstrapAdmin,
  changeStatus,
  createDataset,
  createImage,
  createPortion,
  createUser,
  loginUser,
  responseJson,
  testEnv,
} from "./helpers/testEnv";

interface Stats {
  total: number;
  pending: number;
  accepted: number;
  rejected: number;
  skipped: number;
  reviewed: number;
}

interface PortionCounts {
  id: string;
  image_count: number;
  pending_count: number;
  accepted_count: number;
  rejected_count: number;
  skipped_count: number;
}

async function imagesStats(
  cookie: string,
  query: Record<string, string>,
): Promise<Stats> {
  const params = new URLSearchParams({ limit: "50", ...query });
  const res = await api(`/api/images?${params.toString()}`, { cookie });
  expect(res.status).toBe(200);
  const body = await responseJson<{ stats: Stats }>(res);
  return body.stats;
}

async function portionCounts(
  cookie: string,
  datasetId: string,
  scope: "mine" | "all",
): Promise<PortionCounts[]> {
  const res = await api(`/api/portions?dataset_id=${datasetId}&scope=${scope}&limit=50`, {
    cookie,
  });
  expect(res.status).toBe(200);
  const body = await responseJson<{ items: PortionCounts[] }>(res);
  return body.items;
}

describe("materialized stats counters", () => {
  it("scopes stats to the assigned portions for reviewers", async () => {
    const admin = await bootstrapAdmin();
    const reviewer = await createUser({ role: "reviewer" });
    const reviewerCookie = await loginUser(reviewer.email, reviewer.password);
    const dataset = await createDataset();
    const assigned = await createPortion({ datasetId: dataset.id, ordinal: 0 });
    const other = await createPortion({ datasetId: dataset.id, ordinal: 1 });
    await assignPortion(assigned.id, reviewer.id, admin.userId);

    const base = { datasetId: dataset.id, datasetSlug: dataset.slug };
    await createImage({ ...base, portionId: assigned.id, key: "mine/pending.jpg", status: "pending" });
    await createImage({ ...base, portionId: assigned.id, key: "mine/accepted.jpg", status: "accepted" });
    await createImage({ ...base, portionId: other.id, key: "other/rejected.jpg", status: "rejected" });
    await createImage({ ...base, portionId: null, key: "loose/skipped.jpg", status: "skipped" });

    await expect(
      imagesStats(reviewerCookie, { dataset_id: dataset.id, scope: "mine" }),
    ).resolves.toMatchObject({
      total: 2,
      pending: 1,
      accepted: 1,
      rejected: 0,
      skipped: 0,
      reviewed: 1,
    });

    await expect(
      imagesStats(admin.cookie, { dataset_id: dataset.id, scope: "all" }),
    ).resolves.toMatchObject({
      total: 4,
      pending: 1,
      accepted: 1,
      rejected: 1,
      skipped: 1,
      reviewed: 3,
    });

    // A reviewer asking about a portion they are not assigned to sees nothing.
    await expect(
      imagesStats(reviewerCookie, {
        dataset_id: dataset.id,
        scope: "mine",
        portion_id: other.id,
      }),
    ).resolves.toMatchObject({ total: 0, pending: 0, accepted: 0, rejected: 0, skipped: 0 });

    // Admins can still read any portion regardless of assignment.
    await expect(
      imagesStats(admin.cookie, {
        dataset_id: dataset.id,
        scope: "all",
        portion_id: other.id,
      }),
    ).resolves.toMatchObject({ total: 1, rejected: 1 });
  });

  it("keeps portion counts and stats in sync after a status change", async () => {
    const admin = await bootstrapAdmin();
    const dataset = await createDataset();
    const portion = await createPortion({ datasetId: dataset.id, ordinal: 0 });
    const base = { datasetId: dataset.id, datasetSlug: dataset.slug, portionId: portion.id };

    const first = await createImage({ ...base, key: "c/01.jpg", status: "pending" });
    await createImage({ ...base, key: "c/02.jpg", status: "pending" });
    await createImage({ ...base, key: "c/03.jpg", status: "accepted" });

    const before = await portionCounts(admin.cookie, dataset.id, "all");
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({
      id: portion.id,
      image_count: 3,
      pending_count: 2,
      accepted_count: 1,
      rejected_count: 0,
      skipped_count: 0,
    });

    const edit = await changeStatus(admin.cookie, first.imageUrl, "accepted");
    expect(edit.status).toBe(200);

    const after = await portionCounts(admin.cookie, dataset.id, "all");
    expect(after[0]).toMatchObject({
      image_count: 3,
      pending_count: 1,
      accepted_count: 2,
    });

    await expect(
      imagesStats(admin.cookie, { dataset_id: dataset.id, scope: "all" }),
    ).resolves.toMatchObject({ total: 3, pending: 1, accepted: 2, reviewed: 2 });
  });

  it("reads the counter tables rather than scanning images", async () => {
    const admin = await bootstrapAdmin();
    const dataset = await createDataset();
    const portion = await createPortion({ datasetId: dataset.id, ordinal: 0 });
    await createImage({
      datasetId: dataset.id,
      datasetSlug: dataset.slug,
      portionId: portion.id,
      key: "sentinel/one.jpg",
      status: "pending",
    });

    // Deliberately desync the counters from the images table. If either
    // endpoint falls back to a live aggregate, these sentinels will not show.
    await testEnv.DRS_DB.prepare("UPDATE dataset_stats SET pending = 42 WHERE dataset_id = ?")
      .bind(dataset.id)
      .run();
    await testEnv.DRS_DB.prepare("UPDATE portion_stats SET pending = 42 WHERE portion_id = ?")
      .bind(portion.id)
      .run();

    await expect(
      imagesStats(admin.cookie, { dataset_id: dataset.id, scope: "all" }),
    ).resolves.toMatchObject({ total: 42, pending: 42 });

    const portions = await portionCounts(admin.cookie, dataset.id, "all");
    expect(portions[0]).toMatchObject({ image_count: 42, pending_count: 42 });
  });
});
