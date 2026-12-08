import type { Env } from "../env";
import { constantTimeStringEqual } from "./crypto";
import { ApiError } from "./http";
import { requireAdmin, requireUser } from "./session";

/**
 * Authorize an admin automation request.
 *
 * Accepts either the `INGEST_TOKEN` bearer secret or an admin session.
 * Returns the acting user id for session requests, or null for token requests.
 */
export async function requireAdminOrAutomation(
  request: Request,
  env: Env,
): Promise<string | null> {
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    if (!env.INGEST_TOKEN) {
      throw new ApiError(500, "INGEST_NOT_CONFIGURED", "INGEST_TOKEN is not configured.");
    }
    const token = authorization.slice("Bearer ".length).trim();
    if (!constantTimeStringEqual(token, env.INGEST_TOKEN)) {
      throw new ApiError(401, "INVALID_INGEST_TOKEN", "Invalid ingest token.");
    }
    return null;
  }

  const user = await requireUser(env, request);
  requireAdmin(user);
  return user.id;
}
