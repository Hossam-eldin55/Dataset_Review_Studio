import { describe, expect, it } from "vitest";
import {
  INGEST_TOKEN,
  api,
  changeStatus,
  createFixture,
  responseJson,
} from "./helpers/testEnv";

interface AuditItem {
  id: string;
  image_id: string;
  image_url: string;
  image_key: string;
  from_status: string;
  to_status: string;
  user_id: string;
  user_email: string;
  user_name: string;
  portion_name: string | null;
}

async function seedEvents() {
  const fx = await createFixture();
  expect((await changeStatus(fx.adminCookie, fx.assignedImage.imageUrl, "accepted")).status).toBe(
    200,
  );
  expect((await changeStatus(fx.adminCookie, fx.otherImage.imageUrl, "rejected")).status).toBe(
    200,
  );
  return fx;
}

describe("admin audit", () => {
  it("lists review events with image and user metadata", async () => {
    const fx = await seedEvents();
    const res = await api(`/api/admin/audit?dataset_id=${fx.datasetId}`, {
      cookie: fx.adminCookie,
    });
    expect(res.status).toBe(200);
    const body = await responseJson<{ items: AuditItem[]; next_cursor: string | null }>(res);
    expect(body.items).toHaveLength(2);
    expect(body.next_cursor).toBeNull();
    for (const item of body.items) {
      expect(item.user_id).toBe(fx.adminId);
      expect(item.user_email).toContain("@example.com");
      expect(item.image_url).toMatch(/^https:\/\//);
      expect(item.portion_name).toMatch(/^portion-/);
    }
    expect(body.items.map((item) => item.to_status).sort()).toEqual(["accepted", "rejected"]);
  });

  it("filters by status, user, and date range", async () => {
    const fx = await seedEvents();

    const accepted = await responseJson<{ items: AuditItem[] }>(
      await api(`/api/admin/audit?dataset_id=${fx.datasetId}&status=accepted`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(accepted.items).toHaveLength(1);
    expect(accepted.items[0].to_status).toBe("accepted");

    const byUser = await responseJson<{ items: AuditItem[] }>(
      await api(`/api/admin/audit?dataset_id=${fx.datasetId}&user_id=${fx.adminId}`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(byUser.items).toHaveLength(2);

    const future = await responseJson<{ items: AuditItem[] }>(
      await api(`/api/admin/audit?dataset_id=${fx.datasetId}&from=2999-01-01T00:00:00.000Z`, {
        cookie: fx.adminCookie,
      }),
    );
    expect(future.items).toHaveLength(0);

    const invalid = await api(
      `/api/admin/audit?dataset_id=${fx.datasetId}&from=2026-03-02T00:00:00.000Z&to=2026-03-01T00:00:00.000Z`,
      { cookie: fx.adminCookie },
    );
    expect(invalid.status).toBe(400);
    expect((await responseJson<{ error: { code: string } }>(invalid)).error.code).toBe(
      "INVALID_DATE_RANGE",
    );
  });

  it("exports the exact CSV columns", async () => {
    const fx = await seedEvents();
    const res = await api(`/api/admin/export/audit.csv?dataset_id=${fx.datasetId}`, {
      cookie: fx.adminCookie,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    const [header, ...rows] = text.trim().split(/\r\n/);
    expect(header).toBe(
      "event_id,created_at,image_url,image_key,from_status,to_status,user_email,user_name,portion_name",
    );
    expect(rows).toHaveLength(2);
    expect(rows.some((row) => row.includes("accepted"))).toBe(true);
    expect(rows.some((row) => row.includes("rejected"))).toBe(true);
  });

  it("accepts the automation token for CSV export", async () => {
    const fx = await seedEvents();
    const res = await api(`/api/admin/export/audit.csv?dataset_id=${fx.datasetId}`, {
      origin: null,
      headers: { authorization: `Bearer ${INGEST_TOKEN}` },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("event_id,created_at");

    const bad = await api(`/api/admin/export/audit.csv?dataset_id=${fx.datasetId}`, {
      origin: null,
      headers: { authorization: "Bearer nope" },
    });
    expect(bad.status).toBe(401);
  });

  it("rejects non-admin sessions", async () => {
    const fx = await seedEvents();
    const res = await api(`/api/admin/audit?dataset_id=${fx.datasetId}`, {
      cookie: fx.reviewerCookie,
    });
    expect(res.status).toBe(403);
  });
});
