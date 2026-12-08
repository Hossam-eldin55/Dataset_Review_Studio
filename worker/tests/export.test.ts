import { describe, expect, it } from "vitest";
import {
  INGEST_TOKEN,
  api,
  changeStatus,
  createFixture,
  responseJson,
} from "./helpers/testEnv";

interface ExportedImage {
  id: string;
  dataset_id: string;
  image_key: string;
  image_url: string;
  status: string;
  version: number;
  labels_version: number;
  labels_source: string;
  labels_json: { format: string; boxes: unknown[] };
  imported_labels_json: { format: string; boxes: unknown[] };
  width: number | null;
  height: number | null;
  mime_type: string | null;
  categories: Array<{ id: number; name: string; color: string }>;
}

async function seedDecisions() {
  const fx = await createFixture();
  expect(
    (await changeStatus(fx.adminCookie, fx.assignedImage.imageUrl, "accepted")).status,
  ).toBe(200);
  expect(
    (await changeStatus(fx.adminCookie, fx.otherImage.imageUrl, "rejected")).status,
  ).toBe(200);
  expect(
    (await changeStatus(fx.adminCookie, fx.unassignedImage.imageUrl, "pending")).status,
  ).toBe(200);
  return fx;
}

describe("admin image export", () => {
  it("defaults to accepted and returns image labels plus categories", async () => {
    const fx = await seedDecisions();
    const res = await api(`/api/admin/export/images?dataset_id=${fx.datasetId}`, {
      cookie: fx.adminCookie,
    });
    expect(res.status).toBe(200);
    const body = await responseJson<{ items: ExportedImage[]; next_cursor: string | null }>(res);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].status).toBe("accepted");
    expect(body.items[0].image_key).toBe(fx.assignedImage.imageKey);
    expect(body.items[0].labels_json.format).toBe("normalized_v1");
    expect(Array.isArray(body.items[0].labels_json.boxes)).toBe(true);
    expect(Array.isArray(body.items[0].imported_labels_json.boxes)).toBe(true);
    expect(body.items[0].categories).toHaveLength(2);
    expect(body.items[0].categories.map((c) => c.name)).toEqual(["beetle", "moth"]);
    expect(body.next_cursor).toBeNull();
  });

  it("filters by each export status", async () => {
    const fx = await seedDecisions();
    const accepted = await responseJson<{ items: ExportedImage[] }>(
      await api(`/api/admin/export/images?dataset_id=${fx.datasetId}&status=accepted`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(accepted.items).toHaveLength(1);
    expect(accepted.items[0].status).toBe("accepted");

    const pending = await responseJson<{ items: ExportedImage[] }>(
      await api(`/api/admin/export/images?dataset_id=${fx.datasetId}&status=pending`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0].status).toBe("pending");
    expect(pending.items[0].image_key).toBe(fx.unassignedImage.imageKey);

    const rejected = await responseJson<{ items: ExportedImage[] }>(
      await api(`/api/admin/export/images?dataset_id=${fx.datasetId}&status=rejected`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(rejected.items).toHaveLength(1);
    expect(rejected.items[0].status).toBe("rejected");

    const skipped = await responseJson<{ items: ExportedImage[] }>(
      await api(`/api/admin/export/images?dataset_id=${fx.datasetId}&status=skipped`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(skipped.items).toHaveLength(0);
  });

  it("rejects invalid status values", async () => {
    const fx = await createFixture();
    const res = await api(`/api/admin/export/images?dataset_id=${fx.datasetId}&status=nope`, {
      cookie: fx.adminCookie,
    });
    expect(res.status).toBe(400);
    expect((await responseJson<{ error: { code: string } }>(res)).error.code).toBe("INVALID_STATUS");
  });

  it("requires an admin session or automation token", async () => {
    const fx = await createFixture();
    const denied = await api(`/api/admin/export/images?dataset_id=${fx.datasetId}`, {
      cookie: fx.reviewerCookie,
    });
    expect(denied.status).toBe(403);

    const token = await api(`/api/admin/export/images?dataset_id=${fx.datasetId}`, {
      origin: null,
      headers: { authorization: `Bearer ${INGEST_TOKEN}` },
    });
    expect(token.status).toBe(200);
    const body = await responseJson<{ items: ExportedImage[] }>(token);
    expect(body.items).toHaveLength(0);

    const bad = await api(`/api/admin/export/images?dataset_id=${fx.datasetId}`, {
      origin: null,
      headers: { authorization: "Bearer nope" },
    });
    expect(bad.status).toBe(401);
  });
});
