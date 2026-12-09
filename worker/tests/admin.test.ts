import { describe, expect, it } from "vitest";
import {
  api,
  changeStatus,
  createFixture,
  createUser,
  login,
  loginUser,
  responseJson,
  unique,
} from "./helpers/testEnv";

describe("admin endpoints", () => {
  it("admin_can_list_and_create_users", async () => {
    const fx = await createFixture();
    const list = await api("/api/admin/users", { cookie: fx.adminCookie });
    expect(list.status).toBe(200);
    const listBody = await responseJson<{ items: Array<{ email: string }> }>(list);
    expect(listBody.items.map((item) => item.email)).toContain("admin@example.com");

    const email = `${unique("created")}@example.com`;
    const created = await api("/api/admin/users", {
      method: "POST",
      cookie: fx.adminCookie,
      body: {
        email,
        name: "Created User",
        password: "created-password-123",
        role: "reviewer",
      },
    });
    expect(created.status).toBe(201);
    const createdBody = await responseJson<{ user: { email: string; role: string } }>(created);
    expect(createdBody.user.email).toBe(email);
    expect(createdBody.user.role).toBe("reviewer");

    const duplicate = await api("/api/admin/users", {
      method: "POST",
      cookie: fx.adminCookie,
      body: {
        email,
        name: "Duplicate",
        password: "created-password-123",
        role: "reviewer",
      },
    });
    expect(duplicate.status).toBe(409);
    const duplicateBody = await responseJson<{ error: { code: string } }>(duplicate);
    expect(duplicateBody.error.code).toBe("EMAIL_EXISTS");
  });

  it("reviewers_cannot_access_admin_endpoints", async () => {
    const fx = await createFixture();
    const res = await api("/api/admin/users", { cookie: fx.reviewerCookie });
    expect(res.status).toBe(403);
    const datasets = await api("/api/admin/datasets", { cookie: fx.reviewerCookie });
    expect(datasets.status).toBe(403);
  });

  it("disabling_user_blocks_login", async () => {
    const fx = await createFixture();
    const res = await api(`/api/admin/users/${fx.reviewerId}`, {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: { is_disabled: true },
    });
    expect(res.status).toBe(200);
    const body = await responseJson<{ user: { is_disabled: boolean } }>(res);
    expect(body.user.is_disabled).toBe(true);

    // Disabling blocks new logins immediately. Stateless tokens already issued
    // to the user remain valid until their `exp` (TTL-based revocation).
    const relogin = await login(fx.reviewerEmail);
    expect(relogin.response.status).toBe(403);
  });

  it("cannot_disable_last_active_admin", async () => {
    const fx = await createFixture();
    const res = await api(`/api/admin/users/${fx.adminId}`, {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: { is_disabled: true },
    });
    expect(res.status).toBe(400);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("LAST_ADMIN");
  });

  it("admin_portions_list_rename_and_members", async () => {
    const fx = await createFixture();
    const list = await api(`/api/admin/portions?dataset_id=${fx.datasetId}`, {
      cookie: fx.adminCookie,
    });
    expect(list.status).toBe(200);
    const listBody = await responseJson<{
      items: Array<{
        id: string;
        name: string;
        image_count: number;
        members: Array<{ id: string }>;
      }>;
      next_cursor: string | null;
    }>(list);
    expect(listBody.items).toHaveLength(2);
    const assigned = listBody.items.find((item) => item.id === fx.assignedPortionId);
    expect(assigned?.members.map((member) => member.id)).toContain(fx.reviewerId);
    expect(assigned?.image_count).toBe(1);

    const rename = await api(`/api/admin/portions/${fx.assignedPortionId}`, {
      method: "PATCH",
      cookie: fx.adminCookie,
      body: { name: "Renamed Portion" },
    });
    expect(rename.status).toBe(200);
    const renameBody = await responseJson<{ portion: { name: string } }>(rename);
    expect(renameBody.portion.name).toBe("Renamed Portion");

    const members = await api(`/api/admin/portions/${fx.otherPortionId}/members`, {
      method: "PUT",
      cookie: fx.adminCookie,
      body: { user_ids: [fx.reviewerId] },
    });
    expect(members.status).toBe(200);
    const membersBody = await responseJson<{ portion_id: string; user_ids: string[] }>(members);
    expect(membersBody.user_ids).toEqual([fx.reviewerId]);

    const edit = await changeStatus(fx.reviewerCookie, fx.otherImage.imageUrl, "accepted");
    expect(edit.status).toBe(200);

    // Assignment is a single column now: assigning to another portion moves the
    // reviewer, and they lose edit access to the previous one.
    const revoked = await changeStatus(fx.reviewerCookie, fx.assignedImage.imageUrl, "accepted");
    expect(revoked.status).toBe(403);

    const mine = await api(
      `/api/portions?dataset_id=${fx.datasetId}&scope=mine&limit=50`,
      { cookie: fx.reviewerCookie },
    );
    const mineBody = await responseJson<{ items: Array<{ id: string; is_assigned: boolean }> }>(mine);
    expect(mineBody.items.map((item) => item.id)).toEqual([fx.otherPortionId]);
    expect(mineBody.items.every((item) => item.is_assigned)).toBe(true);
  });

  it("admin_portions_members_validates_users", async () => {
    const fx = await createFixture();
    const res = await api(`/api/admin/portions/${fx.assignedPortionId}/members`, {
      method: "PUT",
      cookie: fx.adminCookie,
      body: { user_ids: [crypto.randomUUID()] },
    });
    expect(res.status).toBe(400);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("UNKNOWN_USER");
  });

  it("admin_can_list_datasets", async () => {
    const fx = await createFixture();
    const res = await api("/api/admin/datasets", { cookie: fx.adminCookie });
    expect(res.status).toBe(200);
    const body = await responseJson<{ items: Array<{ id: string; categories: unknown[] }> }>(res);
    expect(body.items.map((item) => item.id)).toContain(fx.datasetId);
    expect(Array.isArray(body.items[0].categories)).toBe(true);
  });

  it("password_reset_requires_admin", async () => {
    const fx = await createFixture();
    const res = await api(`/api/admin/users/${fx.adminId}/reset-password`, {
      method: "POST",
      cookie: fx.reviewerCookie,
      body: { password: "another-long-password" },
    });
    expect(res.status).toBe(403);
  });

  it("reviewer_login_still_works_after_fixture", async () => {
    const fx = await createFixture();
    const user = await createUser({ email: "extra-reviewer@example.com" });
    const cookie = await loginUser(user.email);
    const me = await api("/api/me", { cookie });
    expect(me.status).toBe(200);
    expect(fx.reviewerCookie).toContain("drs_session=");
  });
});
