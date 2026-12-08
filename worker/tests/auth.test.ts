import { describe, expect, it } from "vitest";
import {
  api,
  bootstrapAdmin,
  createUser,
  DEFAULT_PASSWORD,
  expiredCookie,
  login,
  loginUser,
  responseJson,
} from "./helpers/testEnv";

describe("login, sessions and logout", () => {
  it("login_success_sets_cookie", async () => {
    await bootstrapAdmin({ email: "admin@example.com" });
    const res = await login("admin@example.com");
    expect(res.response.status).toBe(200);
    expect(res.cookie).toContain("drs_session=");
    const cookieHeader = res.response.headers.get("set-cookie") ?? "";
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("Secure");
    expect(cookieHeader).toContain("SameSite=Lax");
    const me = await api("/api/me", { cookie: res.cookie });
    expect(me.status).toBe(200);
    const body = await responseJson<{ user: { email: string; role: string } }>(me);
    expect(body.user.email).toBe("admin@example.com");
    expect(body.user.role).toBe("admin");
  });

  it("login_invalid_password_generic_401", async () => {
    await bootstrapAdmin({ email: "admin@example.com" });
    const res = await api("/api/auth/login", {
      method: "POST",
      body: { email: "admin@example.com", password: "wrong-password-123" },
    });
    expect(res.status).toBe(401);
    const body = await responseJson<{ error: { code: string; message: string } }>(res);
    expect(body.error.code).toBe("INVALID_CREDENTIALS");
    expect(body.error.message).toBe("Invalid email or password.");
  });

  it("unknown_email_returns_the_same_generic_401", async () => {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: { email: "nobody@example.com", password: "wrong-password-123" },
    });
    expect(res.status).toBe(401);
    const body = await responseJson<{ error: { code: string; message: string } }>(res);
    expect(body.error.code).toBe("INVALID_CREDENTIALS");
    expect(body.error.message).toBe("Invalid email or password.");
  });

  it("login_disabled_user_denied", async () => {
    await createUser({
      email: "disabled@example.com",
      password: DEFAULT_PASSWORD,
      isDisabled: true,
    });
    const res = await api("/api/auth/login", {
      method: "POST",
      body: { email: "disabled@example.com", password: DEFAULT_PASSWORD },
    });
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("USER_DISABLED");
  });

  it("logout_clears_cookie", async () => {
    await bootstrapAdmin({ email: "admin@example.com" });
    const cookie = await loginUser("admin@example.com");
    expect((await api("/api/me", { cookie })).status).toBe(200);

    const logout = await api("/api/auth/logout", { method: "POST", cookie });
    expect(logout.status).toBe(204);
    expect(logout.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
    // Tokens are stateless, so the old token is still cryptographically valid.
    // Logout removes the client's cookie; the token expires on its own `exp`.
  });

  it("session_expiry_rejected", async () => {
    await bootstrapAdmin({ email: "admin@example.com" });
    const cookie = await expiredCookie("admin@example.com");
    const me = await api("/api/me", { cookie });
    expect(me.status).toBe(401);
  });

  it("tampered_token_rejected", async () => {
    await bootstrapAdmin({ email: "admin@example.com" });
    const cookie = await loginUser("admin@example.com");
    const token = cookie.replace("drs_session=", "");
    const tampered = `drs_session=${token.slice(0, -2)}xx`;
    expect((await api("/api/me", { cookie: tampered })).status).toBe(401);
  });

  it("password_reset_changes_password", async () => {
    const { cookie: adminCookie } = await bootstrapAdmin({ email: "admin@example.com" });
    const reviewer = await createUser({ email: "reviewer@example.com" });
    const oldLogin = await login(reviewer.email, DEFAULT_PASSWORD);
    expect(oldLogin.response.status).toBe(200);

    const reset = await api(`/api/admin/users/${reviewer.id}/reset-password`, {
      method: "POST",
      cookie: adminCookie,
      body: { password: "brand-new-password-123" },
    });
    expect(reset.status).toBe(200);

    // The password itself changes immediately. Existing stateless tokens stay
    // valid until their `exp` (TTL-based revocation).
    const staleLogin = await login(reviewer.email, DEFAULT_PASSWORD);
    expect(staleLogin.response.status).toBe(401);
    const relogin = await login(reviewer.email, "brand-new-password-123");
    expect(relogin.response.status).toBe(200);
  });
});
