import { describe, expect, it } from "vitest";
import {
  api,
  bootstrapAdmin,
  cookieFromResponse,
  DEFAULT_PASSWORD,
  responseJson,
  SETUP_TOKEN,
} from "./helpers/testEnv";

describe("setup and first admin", () => {
  it("setup_status_requires_admin_absence", async () => {
    const res = await api("/api/setup/status");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ setup_required: true });
  });

  it("bootstrap_creates_first_admin_and_session", async () => {
    const res = await api("/api/setup/bootstrap", {
      method: "POST",
      body: {
        setup_token: SETUP_TOKEN,
        email: "first@example.com",
        name: "First Admin",
        password: DEFAULT_PASSWORD,
      },
    });
    expect(res.status).toBe(201);
    const body = await responseJson<{ user: Record<string, unknown>; setup_required: boolean }>(res);
    expect(body.setup_required).toBe(false);
    expect(body.user.email).toBe("first@example.com");
    expect(body.user.role).toBe("admin");
    expect(body.user).not.toHaveProperty("password_hash");

    const cookieHeader = res.headers.get("set-cookie") ?? "";
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("Secure");
    expect(cookieHeader).toContain("SameSite=Lax");

    const me = await api("/api/me", { cookie: cookieFromResponse(res) });
    expect(me.status).toBe(200);

    const status = await api("/api/setup/status");
    await expect(status.json()).resolves.toEqual({ setup_required: false });
  });

  it("bootstrap_rejects_when_setup_closed", async () => {
    await bootstrapAdmin();
    const res = await api("/api/setup/bootstrap", {
      method: "POST",
      body: {
        setup_token: SETUP_TOKEN,
        email: "second@example.com",
        name: "Second",
        password: DEFAULT_PASSWORD,
      },
    });
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("SETUP_CLOSED");
  });

  it("bootstrap_rejects_invalid_setup_token", async () => {
    const res = await api("/api/setup/bootstrap", {
      method: "POST",
      body: {
        setup_token: "wrong-token",
        email: "first@example.com",
        name: "First Admin",
        password: DEFAULT_PASSWORD,
      },
    });
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("SETUP_TOKEN_INVALID");
  });

  it("bootstrap_enforces_password_policy", async () => {
    const res = await api("/api/setup/bootstrap", {
      method: "POST",
      body: {
        setup_token: SETUP_TOKEN,
        email: "short@example.com",
        name: "Short Password",
        password: "too-short",
      },
    });
    expect(res.status).toBe(400);
  });
});
