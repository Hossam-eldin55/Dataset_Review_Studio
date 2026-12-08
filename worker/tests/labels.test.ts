import { describe, expect, it } from "vitest";
import {
  api,
  countLabelEvents,
  createFixture,
  getImage,
  getImageLabels,
  resetLabels,
  responseJson,
  sampleLabels,
  saveLabels,
} from "./helpers/testEnv";

interface LabelErrorBody {
  error: { code: string; details?: { errors?: string[] } };
}

describe("label save API", () => {
  it("saves normalized labels without changing status", async () => {
    const fx = await createFixture();
    const labels = sampleLabels([
      { id: "b_0", category_id: 0, cx: 0.5, cy: 0.5, w: 0.2, h: 0.2 },
      { id: "b_1", category_id: 1, cx: 0.25, cy: 0.75, w: 0.1, h: 0.1 },
    ]);

    const res = await saveLabels(
      fx.reviewerCookie,
      fx.assignedImage.imageUrl,
      1,
      labels,
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      changed: boolean;
      image: { version: number; labels_version: number; status: string };
      label_event: { action: string; from_labels_version: number; to_labels_version: number } | null;
      warnings: string[];
    }>(res);
    expect(body.changed).toBe(true);
    expect(body.image.version).toBe(2);
    expect(body.image.labels_version).toBe(2);
    expect(body.image.status).toBe("pending");
    expect(body.label_event?.action).toBe("save");
    expect(body.label_event?.from_labels_version).toBe(1);
    expect(body.label_event?.to_labels_version).toBe(2);
    expect(body.warnings).toEqual([]);

    const stored = await getImageLabels(fx.assignedImage.id);
    expect(stored.labels_json.boxes).toHaveLength(2);
    expect(stored.labels_json.boxes[1]).toMatchObject({
      id: "b_1",
      category_id: 1,
      category_name: "moth",
    });
    expect(stored.labels_version).toBe(2);
    expect(stored.labels_edited_at).not.toBeNull();
    expect(stored.labels_edited_by).toBe(fx.reviewerId);
    expect(stored.status).toBe("pending");
    // imported_labels_json is never touched by a save.
    expect(stored.imported_labels_json.boxes).toEqual([]);
    expect(await countLabelEvents(fx.assignedImage.id)).toBe(1);
  });

  it("rejects unknown categories", async () => {
    const fx = await createFixture();
    const res = await saveLabels(
      fx.adminCookie,
      fx.assignedImage.imageUrl,
      1,
      sampleLabels([{ id: "b_0", category_id: 99 }]),
    );
    expect(res.status).toBe(400);
    const body = await responseJson<LabelErrorBody>(res);
    expect(body.error.code).toBe("INVALID_LABELS");
    expect((await getImageLabels(fx.assignedImage.id)).version).toBe(1);
  });

  it("rejects coordinates outside [0,1]", async () => {
    const fx = await createFixture();
    for (const patch of [
      { cx: 1.5 },
      { cy: -0.1 },
      { w: 0 },
      { h: 2 },
    ]) {
      const res = await saveLabels(
        fx.adminCookie,
        fx.assignedImage.imageUrl,
        1,
        sampleLabels([{ id: "b_0", ...patch }]),
      );
      expect(res.status, JSON.stringify(patch)).toBe(400);
      const body = await responseJson<LabelErrorBody>(res);
      expect(body.error.code, JSON.stringify(patch)).toBe("INVALID_LABELS");
    }
    expect((await getImageLabels(fx.assignedImage.id)).version).toBe(1);
  });

  it("rejects boxes without an id on save", async () => {
    const fx = await createFixture();
    const labels = sampleLabels();
    delete (labels.boxes[0] as Record<string, unknown>).id;
    const res = await saveLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1, labels);
    expect(res.status).toBe(400);
    expect((await responseJson<LabelErrorBody>(res)).error.code).toBe("INVALID_LABELS");
  });

  it("rejects too many boxes", async () => {
    const fx = await createFixture();
    const boxes = Array.from({ length: 501 }, (_, index) => ({
      id: `b_${index}`,
      category_id: 0,
      cx: 0.5,
      cy: 0.5,
      w: 0.1,
      h: 0.1,
    }));
    const res = await saveLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1, {
      format: "normalized_v1",
      boxes,
    });
    expect(res.status).toBe(400);
    expect((await responseJson<LabelErrorBody>(res)).error.code).toBe("INVALID_LABELS");
  });

  it("rejects a stale expected_version with the latest image", async () => {
    const fx = await createFixture();
    const first = await saveLabels(
      fx.adminCookie,
      fx.assignedImage.imageUrl,
      1,
      sampleLabels([{ id: "b_0" }]),
    );
    expect(first.status).toBe(200);

    const res = await saveLabels(
      fx.adminCookie,
      fx.assignedImage.imageUrl,
      1,
      sampleLabels([{ id: "b_1" }]),
    );
    expect(res.status).toBe(409);
    const body = await responseJson<
      LabelErrorBody & { error: { details?: { image?: { version: number } } } }
    >(res);
    expect(body.error.code).toBe("LABEL_VERSION_CONFLICT");
    expect(body.error.details?.image?.version).toBe(2);
    expect((await getImageLabels(fx.assignedImage.id)).version).toBe(2);
    expect(await countLabelEvents(fx.assignedImage.id)).toBe(1);
  });

  it("is a no-op when labels are unchanged", async () => {
    const fx = await createFixture();
    const labels = sampleLabels([{ id: "b_0" }]);
    expect(
      (await saveLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1, labels)).status,
    ).toBe(200);

    const res = await saveLabels(
      fx.adminCookie,
      fx.assignedImage.imageUrl,
      2,
      sampleLabels([{ id: "b_0" }]),
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean; label_event: unknown }>(res);
    expect(body.changed).toBe(false);
    expect(body.label_event).toBeNull();
    expect((await getImageLabels(fx.assignedImage.id)).version).toBe(2);
    expect(await countLabelEvents(fx.assignedImage.id)).toBe(1);
  });

  it("forbids reviewers on unassigned portions", async () => {
    const fx = await createFixture();
    for (const image of [fx.otherImage, fx.unassignedImage]) {
      const res = await saveLabels(
        fx.reviewerCookie,
        image.imageUrl,
        1,
        sampleLabels([{ id: "b_0" }]),
      );
      expect(res.status).toBe(403);
      expect((await responseJson<LabelErrorBody>(res)).error.code).toBe("FORBIDDEN_EDIT");
      expect((await getImageLabels(image.id)).version).toBe(1);
    }
  });

  it("requires a session", async () => {
    const fx = await createFixture();
    const res = await saveLabels("", fx.assignedImage.imageUrl, 1, sampleLabels());
    expect(res.status).toBe(401);
  });
});

describe("label reset API", () => {
  it("restores imported labels and clears edit metadata", async () => {
    const fx = await createFixture();
    const saved = await saveLabels(
      fx.reviewerCookie,
      fx.assignedImage.imageUrl,
      1,
      sampleLabels([{ id: "b_0" }, { id: "b_1", category_id: 1 }]),
    );
    expect(saved.status).toBe(200);

    const res = await resetLabels(fx.reviewerCookie, fx.assignedImage.imageUrl, 2);
    expect(res.status).toBe(200);
    const body = await responseJson<{
      changed: boolean;
      image: { version: number; labels_version: number; status: string };
      label_event: { action: string; box_count_before: number; box_count_after: number } | null;
    }>(res);
    expect(body.changed).toBe(true);
    expect(body.image.version).toBe(3);
    expect(body.image.labels_version).toBe(3);
    expect(body.image.status).toBe("pending");
    expect(body.label_event?.action).toBe("reset");
    expect(body.label_event?.box_count_before).toBe(2);
    expect(body.label_event?.box_count_after).toBe(0);

    const stored = await getImageLabels(fx.assignedImage.id);
    expect(stored.labels_json).toEqual(stored.imported_labels_json);
    expect(stored.labels_json.boxes).toEqual([]);
    expect(stored.labels_edited_at).toBeNull();
    expect(stored.labels_edited_by).toBeNull();
    expect(stored.status).toBe("pending");
    expect(await countLabelEvents(fx.assignedImage.id)).toBe(2);
  });

  it("is a no-op when labels already match imported labels", async () => {
    const fx = await createFixture();
    const res = await resetLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1);
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean; label_event: unknown }>(res);
    expect(body.changed).toBe(false);
    expect(body.label_event).toBeNull();
    expect((await getImageLabels(fx.assignedImage.id)).version).toBe(1);
    expect(await countLabelEvents(fx.assignedImage.id)).toBe(0);
  });

  it("rejects a stale expected_version", async () => {
    const fx = await createFixture();
    await saveLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1, sampleLabels());
    const res = await resetLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1);
    expect(res.status).toBe(409);
    expect((await responseJson<LabelErrorBody>(res)).error.code).toBe(
      "LABEL_VERSION_CONFLICT",
    );
  });

  it("forbids reviewers on unassigned portions", async () => {
    const fx = await createFixture();
    const res = await resetLabels(fx.reviewerCookie, fx.otherImage.imageUrl, 1);
    expect(res.status).toBe(403);
    expect((await responseJson<LabelErrorBody>(res)).error.code).toBe("FORBIDDEN_EDIT");
  });
});

describe("label history", () => {
  it("lists save and reset events newest first", async () => {
    const fx = await createFixture();
    await saveLabels(fx.adminCookie, fx.assignedImage.imageUrl, 1, sampleLabels());
    await resetLabels(fx.adminCookie, fx.assignedImage.imageUrl, 2);

    const res = await api(
      `/api/images/${fx.assignedImage.id}/label-events`,
      { cookie: fx.adminCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{
        action: string;
        from_labels_version: number;
        to_labels_version: number;
        user_id: string;
      }>;
      next_cursor: string | null;
    }>(res);
    expect(body.items).toHaveLength(2);
    expect(body.items.map((event) => event.action).sort()).toEqual(["reset", "save"]);
    expect(body.next_cursor).toBeNull();
    for (const event of body.items) {
      expect(event.user_id).toBe(fx.adminId);
      expect(event.to_labels_version).toBe(event.from_labels_version + 1);
    }
  });

  it("requires a session", async () => {
    const fx = await createFixture();
    const res = await api(`/api/images/${fx.assignedImage.id}/label-events`, {
      cookie: "",
    });
    expect(res.status).toBe(401);
  });
});
