import { describe, expect, it } from "vitest";
import {
  api,
  changeStatus,
  createFixture,
  createImage,
  createUser,
  login,
  loginUser,
  responseJson,
  testEnv,
} from "./helpers/testEnv";

describe("permissions", () => {
  it("reviewer_can_list_all_images_readonly", async () => {
    const fx = await createFixture();
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=all&status=all&limit=50`,
      { cookie: fx.reviewerCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{ id: string; can_edit: boolean }>;
      stats: { total: number };
    }>(res);
    expect(body.items).toHaveLength(3);
    expect(body.stats.total).toBe(3);
    const byId = new Map(body.items.map((item) => [item.id, item.can_edit]));
    expect(byId.get(fx.assignedImage.id)).toBe(true);
    expect(byId.get(fx.otherImage.id)).toBe(false);
    expect(byId.get(fx.unassignedImage.id)).toBe(false);

    const detail = await api(`/api/images/${fx.unassignedImage.id}`, {
      cookie: fx.reviewerCookie,
    });
    expect(detail.status).toBe(200);
    const detailBody = await responseJson<{ image: { can_edit: boolean } }>(detail);
    expect(detailBody.image.can_edit).toBe(false);
  });

  it("reviewer_cannot_edit_unassigned_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(
      fx.reviewerCookie,
      fx.unassignedImage.imageUrl,
      "accepted",
    );
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("FORBIDDEN_EDIT");
  });

  it("reviewer_cannot_edit_other_portion_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(fx.reviewerCookie, fx.otherImage.imageUrl, "accepted");
    expect(res.status).toBe(403);
  });

  it("reviewer_can_edit_assigned_portion_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(fx.reviewerCookie, fx.assignedImage.imageUrl, "accepted");
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean; image: { status: string } }>(res);
    expect(body.changed).toBe(true);
    expect(body.image.status).toBe("accepted");
  });

  it("reviewer_can_skip_assigned_portion_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(fx.reviewerCookie, fx.assignedImage.imageUrl, "skipped");
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean }>(res);
    expect(body.changed).toBe(true);
  });

  it("reviewer_cannot_skip_unassigned_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(fx.reviewerCookie, fx.unassignedImage.imageUrl, "skipped");
    expect(res.status).toBe(403);
  });

  it("admin_can_edit_unassigned_image", async () => {
    const fx = await createFixture();
    const res = await changeStatus(fx.adminCookie, fx.unassignedImage.imageUrl, "accepted");
    expect(res.status).toBe(200);
    const body = await responseJson<{ changed: boolean }>(res);
    expect(body.changed).toBe(true);
  });

  it("scope_mine_returns_only_assigned_portions", async () => {
    const fx = await createFixture();
    await createImage({
      datasetId: fx.datasetId,
      datasetSlug: fx.datasetSlug,
      portionId: fx.assignedPortionId,
      key: "assigned/second.jpg",
    });
    const res = await api(
      `/api/images?dataset_id=${fx.datasetId}&scope=mine&status=all&limit=50`,
      { cookie: fx.reviewerCookie },
    );
    expect(res.status).toBe(200);
    const body = await responseJson<{
      items: Array<{ portion_id: string | null }>;
      stats: { total: number; scope: string };
    }>(res);
    expect(body.items).toHaveLength(2);
    expect(body.items.every((item) => item.portion_id === fx.assignedPortionId)).toBe(true);
    expect(body.stats.total).toBe(2);
    expect(body.stats.scope).toBe("mine");
  });

  it("disabled_user_cannot_relogin", async () => {
    const user = await createUser({ email: "soon-disabled@example.com" });
    const cookie = await loginUser(user.email);
    expect((await api("/api/me", { cookie })).status).toBe(200);
    await testEnv.DRS_DB.prepare("UPDATE users SET is_disabled = 1 WHERE id = ?")
      .bind(user.id)
      .run();

    // Stateless tokens already issued stay valid until `exp`; disabling blocks
    // new logins immediately.
    const relogin = await login(user.email);
    expect(relogin.response.status).toBe(403);
  });
});
