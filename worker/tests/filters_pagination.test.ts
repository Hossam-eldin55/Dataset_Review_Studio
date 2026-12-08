import { describe, expect, it } from "vitest";
import {
  api,
  assignPortion,
  bootstrapAdmin,
  createDataset,
  createImage,
  createPortion,
  createUser,
  loginUser,
  responseJson,
  testEnv,
  type TestImage,
} from "./helpers/testEnv";
import type { Status } from "../src/types";

interface ListFixture {
  adminCookie: string;
  adminId: string;
  datasetId: string;
  portionId: string;
  images: TestImage[];
  timestamps: string[];
}

async function setupListFixture(): Promise<ListFixture> {
  const admin = await bootstrapAdmin();
  const dataset = await createDataset();
  const portion = await createPortion({ datasetId: dataset.id, ordinal: 0 });
  const statuses: Status[] = [
    "pending",
    "accepted",
    "rejected",
    "skipped",
    "pending",
    "accepted",
    "rejected",
  ];
  const images: TestImage[] = [];
  const timestamps: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const timestamp = `2026-02-0${i + 1}T00:00:00.000Z`;
    timestamps.push(timestamp);
    images.push(
      await createImage({
        datasetId: dataset.id,
        datasetSlug: dataset.slug,
        portionId: portion.id,
        key: `img/${String(i).padStart(2, "0")}.jpg`,
        status: statuses[i],
        updatedAt: timestamp,
      }),
    );
  }
  return {
    adminCookie: admin.cookie,
    adminId: admin.userId,
    datasetId: dataset.id,
    portionId: portion.id,
    images,
    timestamps,
  };
}

describe("filters, stats and pagination", () => {
  it("images_pagination_cursor_stable", async () => {
    const fx = await setupListFixture();
    const collected: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({
        dataset_id: fx.datasetId,
        scope: "all",
        status: "all",
        limit: "3",
      });
      if (cursor) query.set("cursor", cursor);
      const res = await api(`/api/images?${query.toString()}`, { cookie: fx.adminCookie });
      expect(res.status).toBe(200);
      const body = await responseJson<{
        items: Array<{ image_key: string }>;
        next_cursor: string | null;
      }>(res);
      expect(body.items.length).toBeLessThanOrEqual(3);
      collected.push(...body.items.map((item) => item.image_key));
      cursor = body.next_cursor;
      if (!cursor) break;
    }
    expect(collected).toEqual([
      "img/00.jpg",
      "img/01.jpg",
      "img/02.jpg",
      "img/03.jpg",
      "img/04.jpg",
      "img/05.jpg",
      "img/06.jpg",
    ]);
  });

  it("images_sort_updated_descending", async () => {
    const fx = await setupListFixture();
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&status=all&sort=updated&limit=7`,
      { cookie: fx.adminCookie },
    );
    const body = await responseJson<{ items: Array<{ image_key: string }> }>(res);
    expect(body.items.map((item) => item.image_key)).toEqual([
      "img/06.jpg",
      "img/05.jpg",
      "img/04.jpg",
      "img/03.jpg",
      "img/02.jpg",
      "img/01.jpg",
      "img/00.jpg",
    ]);
  });

  it("images_filter_by_status_includes_skipped", async () => {
    const fx = await setupListFixture();
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&status=skipped&limit=50`,
      { cookie: fx.adminCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{ status: string }>;
      stats: { skipped: number; total: number };
    }>(res);
    expect(body.items).toHaveLength(1);
    expect(body.items.every((item) => item.status === "skipped")).toBe(true);
    expect(body.stats.skipped).toBe(1);
    expect(body.stats.total).toBe(7);
  });

  it("images_stats_ignore_status_filter", async () => {
    const fx = await setupListFixture();
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&status=accepted&limit=50`,
      { cookie: fx.adminCookie },
    );
    const body = await responseJson<{
      items: Array<{ status: string }>;
      stats: { pending: number; accepted: number; rejected: number; skipped: number; total: number; reviewed: number };
    }>(res);
    expect(body.items).toHaveLength(2);
    expect(body.items.every((item) => item.status === "accepted")).toBe(true);
    expect(body.stats).toMatchObject({
      total: 7,
      pending: 2,
      accepted: 2,
      rejected: 2,
      skipped: 1,
      reviewed: 5,
    });
  });

  it("images_date_filter_inclusive_lower_exclusive_upper", async () => {
    const fx = await setupListFixture();
    const query = new URLSearchParams({
      dataset_id: fx.datasetId,
      scope: "all",
      status: "all",
      updated_from: "2026-02-03T00:00:00.000Z",
      updated_to: "2026-02-04T00:00:00.000Z",
      limit: "50",
    });
    const res = await api(`/api/images?${query.toString()}`, { cookie: fx.adminCookie });
    const body = await responseJson<{
      items: Array<{ image_key: string; updated_at: string }>;
      stats: { total: number };
    }>(res);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].image_key).toBe("img/02.jpg");
    expect(body.stats.total).toBe(1);
  });

  it("images_stats_honor_date_filter", async () => {
    const fx = await setupListFixture();
    const query = new URLSearchParams({
      dataset_id: fx.datasetId,
      scope: "all",
      status: "accepted",
      updated_from: "2026-02-02T00:00:00.000Z",
      updated_to: "2026-02-06T00:00:00.000Z",
      limit: "50",
    });
    const res = await api(`/api/images?${query.toString()}`, { cookie: fx.adminCookie });
    const body = await responseJson<{
      items: Array<{ status: string }>;
      stats: { total: number; pending: number; accepted: number; rejected: number; skipped: number };
    }>(res);
    expect(body.items).toHaveLength(1);
    expect(body.stats).toMatchObject({
      total: 4,
      pending: 1,
      accepted: 1,
      rejected: 1,
      skipped: 1,
    });
  });

  it("images_date_filter_combines_with_status_and_scope", async () => {
    const admin = await bootstrapAdmin();
    const reviewer = await createUser({ role: "reviewer", name: "Scoped Reviewer" });
    const reviewerCookie = await loginUser(reviewer.email, reviewer.password);
    const dataset = await createDataset();
    const assigned = await createPortion({ datasetId: dataset.id, ordinal: 0 });
    const other = await createPortion({ datasetId: dataset.id, ordinal: 1 });
    await assignPortion(assigned.id, reviewer.id, admin.userId);

    await createImage({
      datasetId: dataset.id,
      datasetSlug: dataset.slug,
      portionId: assigned.id,
      key: "assigned/accepted-in-range.jpg",
      status: "accepted",
      updatedAt: "2026-04-10T00:00:00.000Z",
    });
    await createImage({
      datasetId: dataset.id,
      datasetSlug: dataset.slug,
      portionId: assigned.id,
      key: "assigned/rejected-in-range.jpg",
      status: "rejected",
      updatedAt: "2026-04-11T00:00:00.000Z",
    });
    await createImage({
      datasetId: dataset.id,
      datasetSlug: dataset.slug,
      portionId: other.id,
      key: "other/accepted-in-range.jpg",
      status: "accepted",
      updatedAt: "2026-04-12T00:00:00.000Z",
    });
    await createImage({
      datasetId: dataset.id,
      datasetSlug: dataset.slug,
      portionId: assigned.id,
      key: "assigned/accepted-out-of-range.jpg",
      status: "accepted",
      updatedAt: "2026-04-20T00:00:00.000Z",
    });

    const query = new URLSearchParams({
      dataset_id: dataset.id,
      scope: "mine",
      status: "accepted",
      updated_from: "2026-04-01T00:00:00.000Z",
      updated_to: "2026-04-15T00:00:00.000Z",
      limit: "50",
    });
    const res = await api(`/api/images?${query.toString()}`, { cookie: reviewerCookie });
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{ image_key: string; status: string }>;
      stats: { total: number; pending: number; accepted: number; rejected: number; skipped: number };
    }>(res);
    expect(body.items.map((item) => item.image_key)).toEqual([
      "assigned/accepted-in-range.jpg",
    ]);
    expect(body.stats).toMatchObject({
      total: 2,
      pending: 0,
      accepted: 1,
      rejected: 1,
      skipped: 0,
    });
  });

  it("images_invalid_date_range_returns_400", async () => {
    const fx = await setupListFixture();
    const query = new URLSearchParams({
      dataset_id: fx.datasetId,
      scope: "all",
      updated_from: "2026-03-02T00:00:00.000Z",
      updated_to: "2026-03-01T00:00:00.000Z",
    });
    const res = await api(`/api/images?${query.toString()}`, { cookie: fx.adminCookie });
    expect(res.status).toBe(400);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("INVALID_DATE_RANGE");
  });

  it("invalid_cursor_returns_400", async () => {
    const fx = await setupListFixture();
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&cursor=not-a-cursor`,
      { cookie: fx.adminCookie },
    );
    expect(res.status).toBe(400);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("INVALID_CURSOR");
  });

  it("events_pagination_descending", async () => {
    const fx = await setupListFixture();
    const image = fx.images[0];
    const events = [
      { from: "pending", to: "accepted", at: "2026-03-01T00:00:00.000Z" },
      { from: "accepted", to: "rejected", at: "2026-03-01T00:00:01.000Z" },
      { from: "rejected", to: "skipped", at: "2026-03-01T00:00:02.000Z" },
    ];
    for (const event of events) {
      await testEnv.DRS_DB.prepare(
        `INSERT INTO review_events (id,dataset_id,image_id,user_id,from_status,to_status,created_at,note)
         VALUES (?,?,?,?,?,?,?,NULL)`,
      )
        .bind(
          crypto.randomUUID(),
          fx.datasetId,
          image.id,
          fx.adminId,
          event.from,
          event.to,
          event.at,
        )
        .run();
    }
    const first = await api(`/api/images/${image.id}/events?limit=2`, {
      cookie: fx.adminCookie,
    });
    expect(first.status).toBe(200);
    const firstBody = await responseJson<{
      items: Array<{ created_at: string }>;
      next_cursor: string | null;
    }>(first);
    expect(firstBody.items.map((item) => item.created_at)).toEqual([
      "2026-03-01T00:00:02.000Z",
      "2026-03-01T00:00:01.000Z",
    ]);
    expect(firstBody.next_cursor).toBeTruthy();

    const second = await api(
      `/api/images/${image.id}/events?limit=2&cursor=${encodeURIComponent(firstBody.next_cursor!)}`,
      { cookie: fx.adminCookie },
    );
    const secondBody = await responseJson<{
      items: Array<{ created_at: string }>;
      next_cursor: string | null;
    }>(second);
    expect(secondBody.items.map((item) => item.created_at)).toEqual([
      "2026-03-01T00:00:00.000Z",
    ]);
    expect(secondBody.next_cursor).toBeNull();
  });

  it("events_for_unknown_image_returns_404", async () => {
    const fx = await setupListFixture();
    const res = await api(`/api/images/${crypto.randomUUID()}/events`, {
      cookie: fx.adminCookie,
    });
    expect(res.status).toBe(404);
  });
});
