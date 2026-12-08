import type { Env } from "../env";
import { findUserByEmail, publicUser, verifyPassword, verifyUnknownUser, passwordIterations } from "../db/users";
import { run } from "../db/helpers";
import { ApiError, getClientIp, json, readJson } from "../lib/http";
import { issueJwt, jwtSecret } from "../lib/jwt";
import { clearSessionCookie, isSecureRequest, requireUser, sessionCookie } from "../lib/session";
import { clearThrottle, checkThrottle, recordFailure, throttleKeys } from "../lib/throttle";
import { nowIso } from "../lib/time";
import { requireString } from "../lib/validation";

function sessionTtl(env: Env): number {
  const parsed = Number(env.SESSION_TTL_SECONDS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 259_200;
}

export async function handleLogin(request: Request, env: Env): Promise<Response> {
  const body = await readJson<{ email?: unknown; password?: unknown }>(request);
  const email = requireString(body.email, "email", 320);
  const password = requireString(body.password, "password", 500);
  const db = env.DRS_DB;
  const iterations = passwordIterations(env.PBKDF2_ITERATIONS);
  const keys = await throttleKeys(db, env, getClientIp(request), email);

  await checkThrottle(db, keys);

  const user = await findUserByEmail(db, email);
  if (!user) {
    await verifyUnknownUser(password, iterations);
    await recordFailure(db, keys);
    throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }
  if (user.is_disabled === 1) {
    await verifyUnknownUser(password, iterations);
    await recordFailure(db, keys);
    throw new ApiError(403, "USER_DISABLED", "This account is disabled.");
  }

  const valid = await verifyPassword(password, user);
  if (!valid) {
    await recordFailure(db, keys);
    throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  await clearThrottle(db, keys);
  const ttl = sessionTtl(env);
  const { token } = await issueJwt(user, ttl, jwtSecret(env));
  await run(db, "UPDATE users SET last_login_at = ?1, updated_at = ?1 WHERE id = ?2", [nowIso(), user.id]);

  return json(
    { user: publicUser(user) },
    200,
    { "set-cookie": sessionCookie(token, ttl, isSecureRequest(request, env)) },
  );
}

export async function handleLogout(request: Request, env: Env): Promise<Response> {
  // Stateless tokens cannot be revoked server-side; clearing the cookie
  // removes the client's copy. The token expires on its own `exp`.
  return new Response(null, {
    status: 204,
    headers: {
      "set-cookie": clearSessionCookie(isSecureRequest(request, env)),
    },
  });
}

export async function handleMe(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(env, request);
  return json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      is_disabled: user.is_disabled,
    },
    permissions: { role: user.role },
  });
}
