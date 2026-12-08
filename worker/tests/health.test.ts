import { describe, expect, it } from "vitest";
import { api, responseJson } from "./helpers/testEnv";

describe("worker health", () => {
  it("returns ok and version for GET /api/health", async () => {
    const res = await api("/api/health");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, version: "test" });
  });

  it("does not expose secrets in health output", async () => {
    const res = await api("/api/health");
    const text = await res.text();
    expect(text).not.toContain("test-setup-token");
    expect(text).not.toContain("test-cursor-secret");
    expect(text).not.toContain("test-ingest-token");
  });

  it("returns structured 404 for unknown api routes", async () => {
    const res = await api("/api/nope");
    expect(res.status).toBe(404);
    const body = await responseJson<{ error: { code: string } }>(res);
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("sets security headers", async () => {
    const res = await api("/api/health");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });
});
