import { describe, expect, it } from "vitest";
import {
  api,
  changeStatus,
  countReviewEvents,
  createFixture,
  createImage,
  getImage,
  responseJson,
  reviewEventCountForStatuses,
  testEnv,
} from "./helpers/testEnv";
import type { Status } from "../src/types";

type Outcome = "noop" | "update" | "forbidden_reset" | "forbidden_skip_exit";

const MATRIX: Record<Status, Record<Status, Outcome>> = {
  pending: { pending: "noop", accepted: "update", rejected: "update", skipped: "update" },
  accepted: {
    pending: "forbidden_reset",
    accepted: "noop",
    rejected: "update",
    skipped: "update",
  },
  rejected: {
    pending: "forbidden_reset",
    accepted: "update",
    rejected: "noop",
    skipped: "update",
  },
  skipped: {
    pending: "update",
    accepted: "forbidden_skip_exit",
    rejected: "forbidden_skip_exit",
    skipped: "noop",
  },
};

const STATUSES: Status[] = ["pending", "accepted", "rejected", "skipped"];

describe("four-state status machine", () => {
  it("enforces the full 4x4 transition matrix", async () => {
    const fx = await createFixture();
    let index = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        index += 1;
        const image = await createImage({
          datasetId: fx.datasetId,
          datasetSlug: fx.datasetSlug,
          portionId: fx.assignedPortionId,
          key: `matrix/${String(index).padStart(2, "0")}-${from}-to-${to}.jpg`,
          status: from,
        });
        const outcome = MATRIX[from][to];
        const res = await changeStatus(fx.adminCookie, image.imageUrl, to, from);
        const label = `${from} -> ${to}`;

        if (outcome === "noop") {
          expect(res.status, label).toBe(200);
          const body = await responseJson<{ changed: boolean; event: unknown }>(res);
          expect(body.changed, label).toBe(false);
          expect(body.event, label).toBeNull();
          const row = await getImage(image.id);
          expect(row.status, label).toBe(from);
          expect(row.version, label).toBe(1);
          expect(await countReviewEvents(image.id), label).toBe(0);
        } else if (outcome === "update") {
          expect(res.status, label).toBe(200);
          const body = await responseJson<{
            changed: boolean;
            event: { from_status: string; to_status: string } | null;
            image: { status: string; version: number };
          }>(res);
          expect(body.changed, label).toBe(true);
          expect(body.event?.from_status, label).toBe(from);
          expect(body.event?.to_status, label).toBe(to);
          expect(body.image.status, label).toBe(to);
          expect(body.image.version, label).toBe(2);
          const row = await getImage(image.id);
          expect(row.status, label).toBe(to);
          expect(row.version, label).toBe(2);
          expect(row.last_reviewed_at, label).not.toBeNull();
          expect(row.last_reviewed_by, label).toBe(fx.adminId);
          expect(await countReviewEvents(image.id), label).toBe(1);
          expect(
            await reviewEventCountForStatuses(image.id, from, to),
            label,
          ).toBe(1);
        } else {
          expect(res.status, label).toBe(409);
          const body = await responseJson<{ error: { code: string } }>(res);
          const expectedCode =
            outcome === "forbidden_reset"
              ? "STATUS_RESET_FORBIDDEN"
              : "SKIPPED_TRANSITION_FORBIDDEN";
          expect(body.error.code, label).toBe(expectedCode);
          const row = await getImage(image.id);
          expect(row.status, label).toBe(from);
          expect(row.version, label).toBe(1);
          expect(await countReviewEvents(image.id), label).toBe(0);
        }
      }
    }
  });

  it("same_state_is_idempotent_no_event_no_version_bump", async () => {
    const fx = await createFixture();
    for (const status of STATUSES) {
      const image = await createImage({
        datasetId: fx.datasetId,
        datasetSlug: fx.datasetSlug,
        portionId: fx.assignedPortionId,
        key: `idempotent/${status}.jpg`,
        status,
      });
      const res = await changeStatus(fx.adminCookie, image.imageUrl, status, status);
      expect(res.status).toBe(200);
      const body = await responseJson<{ changed: boolean; event: unknown }>(res);
      expect(body.changed).toBe(false);
      expect(body.event).toBeNull();
      const row = await getImage(image.id);
      expect(row.version).toBe(1);
      expect(await countReviewEvents(image.id)).toBe(0);
    }
  });

  it("from_status_conflict_returns_409", async () => {
    const fx = await createFixture();
    const res = await changeStatus(
      fx.adminCookie,
      fx.assignedImage.imageUrl,
      "accepted",
      "rejected",
    );
    expect(res.status).toBe(409);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("STATUS_CONFLICT");
  });

  it("concurrent_status_update_returns_409", async () => {
    const fx = await createFixture();
    const first = await changeStatus(fx.adminCookie, fx.assignedImage.imageUrl, "accepted", "pending");
    expect(first.status).toBe(200);
    const second = await changeStatus(fx.adminCookie, fx.assignedImage.imageUrl, "rejected", "pending");
    expect(second.status).toBe(409);
    const body = await responseJson<{ error: { code: string } }>(second);
    expect(body.error.code).toBe("STATUS_CONFLICT");
  });

  it("post_alias_behaves_like_patch", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "POST",
      cookie: fx.adminCookie,
      body: {
        image_url: fx.assignedImage.imageUrl,
        status: "accepted",
        from_status: "pending",
      },
    });
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean }>(res);
    expect(body.changed).toBe(true);
  });

  it("status_endpoint_validates_input", async () => {
    const fx = await createFixture();
    const missing = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: { status: "accepted" },
    });
    expect(missing.status).toBe(400);

    const badStatus = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: { image_url: fx.assignedImage.imageUrl, status: "nope" },
    });
    expect(badStatus.status).toBe(400);
    const badBody = await responseJson<{ error: { code: string } }>(badStatus);
    expect(badBody.error.code).toBe("INVALID_STATUS");

    const missingImage = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: {
        image_url: "https://pub-test.r2.dev/datasets/nope/originals/missing.jpg",
        status: "accepted",
      },
    });
    expect(missingImage.status).toBe(404);
  });

  it("skipped_counts_as_reviewed_in_stats", async () => {
    const fx = await createFixture();
    await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "stats/pending.jpg",
      status: "pending",
    });
    await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "stats/accepted.jpg",
      status: "accepted",
    });
    await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "stats/rejected.jpg",
      status: "rejected",
    });
    await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "stats/skipped.jpg",
      status: "skipped",
    });
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&status=pending&limit=50`,
      { cookie: fx.adminCookie },
    );
    const body = await responseJson<{
      stats: { pending: number; accepted: number; rejected: number; skipped: number; reviewed: number };
    }>(res);
    expect(body.stats.pending).toBe(4);
    expect(body.stats.accepted).toBe(1);
    expect(body.stats.rejected).toBe(1);
    expect(body.stats.skipped).toBe(1);
    expect(body.stats.reviewed).toBe(3);
  });

  it("db_triggers_block_forbidden_transitions_even_without_api", async () => {
    const fx = await createFixture();
    const accepted = await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "trigger/accepted.jpg",
      status: "accepted",
    });
    await expect(
      testEnv.DRS_DB.prepare("UPDATE images SET status = 'pending', version = version + 1 WHERE id = ?")
        .bind(accepted.id)
        .run(),
    ).rejects.toThrow(/STATUS_RESET_FORBIDDEN/);

    const skipped = await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "trigger/skipped.jpg",
      status: "skipped",
    });
    await expect(
      testEnv.DRS_DB.prepare("UPDATE images SET status = 'accepted', version = version + 1 WHERE id = ?")
        .bind(skipped.id)
        .run(),
    ).rejects.toThrow(/SKIPPED_TRANSITION_FORBIDDEN/);

    await expect(
      testEnv.DRS_DB.prepare("UPDATE images SET status = 'accepted' WHERE id = ?")
        .bind(skipped.id)
        .run(),
    ).rejects.toThrow(/VERSION_BUMP_REQUIRED/);

    await expect(
      testEnv.DRS_DB.prepare(
        `INSERT INTO review_events (id,dataset_id,image_id,user_id,from_status,to_status,created_at,note)
         VALUES (?,?,?,?,?,?,?,NULL)`,
      )
        .bind(
          crypto.randomUUID(),
          fx.datasetId,
          accepted.id,
          fx.adminId,
          "accepted",
          "pending",
          new Date().toISOString(),
        )
        .run(),
    ).rejects.toThrow(/STATUS_RESET_FORBIDDEN/);
  });
});
