import { describe, expect, it } from "vitest";
import {
  api,
  createFixture,
  createUser,
  loginUser,
  responseJson,
} from "./helpers/testEnv";

describe("security and CSRF", () => {
  it("state_change_requires_origin", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      origin: null,
      body: {
        image_url: fx.assignedImage.imageUrl,
        status: "accepted",
      },
    });
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("CSRF_ORIGIN_REQUIRED");
  });

  it("missing_origin_rejected_for_cookie_mutation", async () => {
    const fx = await createFixture();
    const res = await api("/api/admin/users", {
      method: "POST",
      cookie: fx.adminCookie,
      origin: null,
      body: {
        email: "nobody@example.com",
        name: "Nobody",
        password: "long-enough-password",
        role: "reviewer",
      },
    });
    expect(res.status).toBe(403);
  });

  it("mismatched_origin_rejected", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      origin: "https://evil.example",
      body: {
        image_url: fx.assignedImage.imageUrl,
        status: "accepted",
      },
    });
    expect(res.status).toBe(403);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("CSRF_ORIGIN_MISMATCH");
  });

  it("same_fetch_site_without_origin_is_allowed", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      origin: null,
      headers: { "Sec-Fetch-Site": "same-origin" },
      body: {
        image_url: fx.assignedImage.imageUrl,
        status: "accepted",
      },
    });
    expect(res.status).toBe(200);
  });

  it("json_mutations_require_json_content_type", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      contentType: "text/plain",
      body: {
        image_url: fx.assignedImage.imageUrl,
        status: "accepted",
      },
    });
    expect(res.status).toBe(415);
  });

  it("login_throttling_returns_429", async () => {
    const attempts = [];
    for (let i = 0; i < 10; i += 1) {
      attempts.push(
        await api("/api/auth/login", {
          method: "POST",
          body: { email: "throttled@example.com", password: "wrong-password-123" },
        }),
      );
    }
    for (const res of attempts) expect(res.status).toBe(401);
    const blocked = await api("/api/auth/login", {
      method: "POST",
      body: { email: "throttled@example.com", password: "wrong-password-123" },
    });
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    const body = await responseJson<{ error: { code: string } }>(blocked);
    expect(body.error.code).toBe("TOO_MANY_ATTEMPTS");
  });

  it("successful_login_clears_throttle_failures", async () => {
    const user = await createUser({ email: "clear-throttle@example.com" });
    for (let i = 0; i < 9; i += 1) {
      const res = await api("/api/auth/login", {
        method: "POST",
        body: { email: user.email, password: "wrong-password-123" },
      });
      expect(res.status).toBe(401);
    }
    const cookie = await loginUser(user.email, user.password);
    expect(cookie).toContain("drs_session=");
    const after = await api("/api/auth/login", {
      method: "POST",
      body: { email: user.email, password: "wrong-password-123" },
    });
    expect(after.status).toBe(401);
  });

  it("security headers are applied to API errors", async () => {
    const fx = await createFixture();
    const res = await api("/api/images/status", {
      method: "PATCH",
      cookie: fx.adminCookie,
      origin: null,
      body: { image_url: fx.assignedImage.imageUrl, status: "accepted" },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });
});
