import type { Env } from "../env";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const response = new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...headers,
    },
  });
  return response;
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    const response = json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
      error.status,
    );
    const details = error.details;
    if (typeof details === "object" && details !== null && "retry_after_seconds" in details) {
      const retryAfter = (details as { retry_after_seconds?: unknown }).retry_after_seconds;
      if (typeof retryAfter === "number" && Number.isFinite(retryAfter)) {
        response.headers.set("retry-after", String(Math.max(0, Math.ceil(retryAfter))));
      }
    }
    return response;
  }

  console.error("Unhandled worker error", error);
  return json(
    {
      error: {
        code: "INTERNAL",
        message: "Internal server error.",
      },
    },
    500,
  );
}

export async function readJson<T>(request: Request): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.");
  }
  try {
    return (await request.json()) as T;
  } catch {
    throw new ApiError(400, "INVALID_REQUEST", "Request body must be valid JSON.");
  }
}

export function securityHeaders(response: Response, isApi = true): Response {
  response.headers.set(
    "content-security-policy",
    "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("cross-origin-resource-policy", "same-origin");
  if (isApi) response.headers.set("cache-control", "no-store");
  return response;
}

export function assertOrigin(request: Request, env: Env): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  if (request.headers.get("authorization")?.startsWith("Bearer ")) return;

  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;
  const configured = (env.APP_ORIGIN || requestOrigin).replace(/\/$/, "");

  if (origin) {
    if (origin.replace(/\/$/, "") === configured) return;
    throw new ApiError(403, "CSRF_ORIGIN_MISMATCH", "Origin check failed.");
  }
  if (request.headers.get("sec-fetch-site") === "same-origin") return;

  throw new ApiError(403, "CSRF_ORIGIN_REQUIRED", "Origin header is required for state-changing requests.");
}

export function methodNotAllowed(allowed: string[]): never {
  throw new ApiError(405, "METHOD_NOT_ALLOWED", `Method not allowed. Allowed: ${allowed.join(", ")}.`);
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}
