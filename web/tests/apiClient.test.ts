import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest, buildQuery, UNAUTHORIZED_EVENT } from "../src/api/client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("api client", () => {
  it("parses successful JSON responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ok: true })));
    await expect(apiRequest<{ ok: boolean }>("/api/health")).resolves.toEqual({ ok: true });
  });

  it("normalizes API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ error: { code: "INVALID_LABELS", message: "Bad labels" } }, 400),
      ),
    );
    const error = await apiRequest("/api/images/labels", {
      method: "PUT",
      body: {},
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).code).toBe("INVALID_LABELS");
    expect((error as ApiError).message).toBe("Bad labels");
  });

  it("emits an unauthorized event for expired sessions but not for the session probe", async () => {
    const listener = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, listener);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { code: "UNAUTHENTICATED", message: "no" } }, 401)),
    );
    await apiRequest("/api/images").catch(() => undefined);
    expect(listener).toHaveBeenCalledTimes(1);

    await apiRequest("/api/me").catch(() => undefined);
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(UNAUTHORIZED_EVENT, listener);
  });

  it("builds query strings without empty values", () => {
    expect(
      buildQuery({ dataset_id: "abc", status: null, q: "", limit: 10 }),
    ).toBe("dataset_id=abc&limit=10");
  });
});
