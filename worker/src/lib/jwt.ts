import type { Env } from "../env";
import type { Role } from "../types";
import { base64UrlDecode, base64UrlEncode, constantTimeStringEqual, hmacSha256 } from "./crypto";
import { ApiError } from "./http";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Fixed header. Verification only accepts this exact value, so there is no
 * algorithm negotiation and no `alg: none` path.
 */
const HEADER = base64UrlEncode(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));

/** Tolerate small clock differences when checking `iat`. */
const CLOCK_SKEW_SECONDS = 60;

export interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  role: Role;
  /** Issued at, Unix seconds. */
  iat: number;
  /** Expires at, Unix seconds. */
  exp: number;
}

export interface JwtUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export function jwtSecret(env: Pick<Env, "JWT_SECRET">): string {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new ApiError(
      500,
      "JWT_NOT_CONFIGURED",
      "JWT_SECRET must be configured with at least 32 characters.",
    );
  }
  return env.JWT_SECRET;
}

export function claimsForUser(
  user: JwtUser,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): JwtClaims {
  return {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };
}

export async function signJwt(claims: JwtClaims, secret: string): Promise<string> {
  const payload = base64UrlEncode(encoder.encode(JSON.stringify(claims)));
  const signingInput = `${HEADER}.${payload}`;
  const signature = await hmacSha256(signingInput, secret);
  return `${signingInput}.${signature}`;
}

export async function issueJwt(
  user: JwtUser,
  ttlSeconds: number,
  secret: string,
): Promise<{ token: string; claims: JwtClaims }> {
  const claims = claimsForUser(user, ttlSeconds);
  const token = await signJwt(claims, secret);
  return { token, claims };
}

function isJwtClaims(value: unknown): value is JwtClaims {
  if (typeof value !== "object" || value === null) return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims.sub === "string" &&
    claims.sub.length > 0 &&
    typeof claims.email === "string" &&
    typeof claims.name === "string" &&
    (claims.role === "admin" || claims.role === "reviewer") &&
    typeof claims.iat === "number" &&
    Number.isFinite(claims.iat) &&
    typeof claims.exp === "number" &&
    Number.isFinite(claims.exp)
  );
}

/**
 * Verify a stateless HS256 token. Returns null for anything malformed,
 * tampered with, or expired. No database access.
 */
export async function verifyJwt(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<JwtClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  if (header !== HEADER) return null;

  const expected = await hmacSha256(`${header}.${payload}`, secret);
  if (!constantTimeStringEqual(expected, signature)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(base64UrlDecode(payload))) as unknown;
  } catch {
    return null;
  }
  if (!isJwtClaims(parsed)) return null;

  if (parsed.exp <= nowSeconds) return null;
  if (parsed.iat > nowSeconds + CLOCK_SKEW_SECONDS) return null;

  return parsed;
}
