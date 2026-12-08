import type { Env } from "../env";
import { countAdmins, createUser, passwordIterations, publicUser } from "../db/users";
import { run } from "../db/helpers";
import { json, readJson, ApiError } from "../lib/http";
import { constantTimeStringEqual } from "../lib/crypto";
import { issueJwt, jwtSecret } from "../lib/jwt";
import { isSecureRequest, sessionCookie } from "../lib/session";
import { nowIso } from "../lib/time";
import { assertEmail, assertPassword, requireString } from "../lib/validation";

function sessionTtl(env: Env): number {
  const parsed = Number(env.SESSION_TTL_SECONDS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 259_200;
}

export async function handleSetupStatus(_request: Request, env: Env): Promise<Response> {
  const admins = await countAdmins(env.DRS_DB);
  return json({ setup_required: admins === 0 });
}

export async function handleSetupBootstrap(request: Request, env: Env): Promise<Response> {
  const db = env.DRS_DB;
  if (!env.SETUP_TOKEN) {
    throw new ApiError(500, "SETUP_NOT_CONFIGURED", "SETUP_TOKEN is not configured.");
  }

  const admins = await countAdmins(db);
  if (admins > 0) {
    throw new ApiError(403, "SETUP_CLOSED", "Setup is already complete.");
  }

  const body = await readJson<{
    setup_token?: unknown;
    email?: unknown;
    name?: unknown;
    password?: unknown;
  }>(request);

  const token = requireString(body.setup_token, "setup_token", 500);
  if (!constantTimeStringEqual(token, env.SETUP_TOKEN)) {
    throw new ApiError(403, "SETUP_TOKEN_INVALID", "Invalid setup token.");
  }

  const email = assertEmail(body.email);
  const name = requireString(body.name, "name", 200);
  const password = assertPassword(body.password);
  const iterations = passwordIterations(env.PBKDF2_ITERATIONS);

  const user = await createUser(db, { email, name, password, role: "admin", iterations });
  await run(
    db,
    `INSERT INTO app_meta (key, value_json, updated_at) VALUES ('setup_completed_at', ?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    [JSON.stringify(nowIso()), nowIso()],
  );

  const ttl = sessionTtl(env);
  const { token: sessionJwt } = await issueJwt(user, ttl, jwtSecret(env));

  return json(
    { user: publicUser(user), setup_required: false },
    201,
    { "set-cookie": sessionCookie(sessionJwt, ttl, isSecureRequest(request, env)) },
  );
}
