import type { Env } from "../env";
import type { SessionUser } from "../types";
import { ApiError, parseCookies } from "./http";
import { jwtSecret, verifyJwt } from "./jwt";

export const SESSION_COOKIE = "drs_session";

export function isSecureRequest(request: Request, env: Env): boolean {
  return new URL(request.url).protocol === "https:" || env.APP_ORIGIN.startsWith("https://");
}

export function sessionCookie(token: string, ttlSeconds: number, _secure = true): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${ttlSeconds}`,
  ].join("; ");
}

export function clearSessionCookie(_secure = true): string {
  return [`${SESSION_COOKIE}=`, "HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=0"].join("; ");
}

export function sessionToken(request: Request): string | null {
  const cookies = parseCookies(request.headers.get("cookie"));
  return cookies[SESSION_COOKIE] ?? null;
}

/**
 * Stateless auth: verify the signed token and build the user from its claims.
 * No session table read and no per-request write.
 *
 * Revocation is TTL-based. Disabling a user or resetting a password prevents
 * new logins immediately, but an already-issued token stays valid until `exp`.
 */
export async function optionalUser(env: Env, request: Request): Promise<SessionUser | null> {
  const token = sessionToken(request);
  if (!token) return null;

  const claims = await verifyJwt(token, jwtSecret(env));
  if (!claims) return null;

  return {
    id: claims.sub,
    email: claims.email,
    name: claims.name,
    role: claims.role,
    is_disabled: false,
  };
}

export async function requireUser(env: Env, request: Request): Promise<SessionUser> {
  const user = await optionalUser(env, request);
  if (!user) {
    throw new ApiError(401, "UNAUTHENTICATED", "Authentication required.");
  }
  return user;
}

export function requireAdmin(user: SessionUser): void {
  if (user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "Admin role required.");
  }
}
