import type { Env } from "../env";
import type { Role } from "../types";
import {
  countAdmins,
  createUser,
  findUserByEmail,
  findUserById,
  listUsers,
  passwordIterations,
  publicUser,
  resetUserPassword,
  updateUser,
} from "../db/users";
import { getDataset, getDefaultDataset, listDatasets, parseCategories } from "../db/datasets";
import {
  listPortions,
  portionMembers,
  renamePortion,
  replacePortionMembers,
} from "../db/portions";
import { all } from "../db/helpers";
import { ApiError, json, readJson } from "../lib/http";
import { requireAdmin, requireUser } from "../lib/session";
import {
  assertEmail,
  assertPassword,
  assertRole,
  parseLimit,
  requireString,
} from "../lib/validation";

async function resolveDatasetId(env: Env, datasetId: string | null): Promise<string> {
  if (datasetId) return datasetId;
  const dataset = await getDefaultDataset(env.DRS_DB);
  if (!dataset) throw new ApiError(404, "NOT_FOUND", "No dataset exists.");
  return dataset.id;
}

export async function handleAdminUsers(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const user = await requireUser(env, request);
  requireAdmin(user);

  if (request.method === "GET") {
    const q = url.searchParams.get("q");
    const limit = parseLimit(url.searchParams.get("limit"));
    const rows = await listUsers(env.DRS_DB, { q: q?.trim() || null, limit });
    return json({ items: rows.map(publicUser), next_cursor: null });
  }

  const body = await readJson<{
    email?: unknown;
    name?: unknown;
    password?: unknown;
    role?: unknown;
  }>(request);
  const email = assertEmail(body.email);
  const name = requireString(body.name, "name", 200);
  const password = assertPassword(body.password);
  const role = assertRole(body.role);

  const existing = await findUserByEmail(env.DRS_DB, email);
  if (existing) throw new ApiError(409, "EMAIL_EXISTS", "A user with that email already exists.");

  const created = await createUser(env.DRS_DB, {
    email,
    name,
    password,
    role,
    iterations: passwordIterations(env.PBKDF2_ITERATIONS),
  });
  return json({ user: publicUser(created) }, 201);
}

export async function handleAdminUserPatch(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const body = await readJson<{ name?: unknown; role?: unknown; is_disabled?: unknown }>(request);

  const target = await findUserById(env.DRS_DB, id);
  if (!target) throw new ApiError(404, "NOT_FOUND", "User not found.");

  const name = body.name === undefined ? undefined : requireString(body.name, "name", 200);
  const role: Role | undefined = body.role === undefined ? undefined : assertRole(body.role);
  const isDisabled =
    body.is_disabled === undefined ? undefined : body.is_disabled === true;

  const removingAdmin =
    target.role === "admin" &&
    ((role !== undefined && role !== "admin") || isDisabled === true);
  if (removingAdmin && (await countAdmins(env.DRS_DB, true)) <= 1) {
    throw new ApiError(400, "LAST_ADMIN", "Cannot remove or disable the last active admin.");
  }

  const updated = await updateUser(env.DRS_DB, id, { name, role, is_disabled: isDisabled });
  if (!updated) throw new ApiError(404, "NOT_FOUND", "User not found.");
  // Tokens are stateless: disabling blocks new logins, but an already-issued
  // token remains valid until its `exp`.
  return json({ user: publicUser(updated) });
}

export async function handleAdminResetPassword(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const body = await readJson<{ password?: unknown }>(request);
  const password = assertPassword(body.password);
  const ok = await resetUserPassword(
    env.DRS_DB,
    id,
    password,
    passwordIterations(env.PBKDF2_ITERATIONS),
  );
  if (!ok) throw new ApiError(404, "NOT_FOUND", "User not found.");
  // Tokens are stateless: the new password is required at next login, but an
  // already-issued token remains valid until its `exp`.
  return json({ ok: true });
}

export async function handleAdminPortions(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const datasetId = await resolveDatasetId(env, url.searchParams.get("dataset_id"));
  const limit = parseLimit(url.searchParams.get("limit"), 200, 500);
  const portions = await listPortions(env.DRS_DB, {
    datasetId,
    userId: actor.id,
    role: "admin",
    scope: "all",
    limit,
  });

  const items = [];
  for (const portion of portions) {
    items.push({
      ...portion,
      is_assigned: portion.is_assigned === 1,
      members: await portionMembers(env.DRS_DB, portion.id),
    });
  }
  return json({ items, next_cursor: null });
}

export async function handleAdminPortionPatch(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const body = await readJson<{ name?: unknown }>(request);
  const name = requireString(body.name, "name", 200);
  const portion = await renamePortion(env.DRS_DB, id, name);
  if (!portion) throw new ApiError(404, "NOT_FOUND", "Portion not found.");
  return json({ portion });
}

export async function handleAdminPortionMembers(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const body = await readJson<{ user_ids?: unknown }>(request);
  if (!Array.isArray(body.user_ids) || !body.user_ids.every((value) => typeof value === "string")) {
    throw new ApiError(400, "INVALID_REQUEST", "user_ids must be an array of user IDs.");
  }
  const userIds = body.user_ids as string[];
  if (userIds.length > 0) {
    const placeholders = userIds.map(() => "?").join(",");
    const rows = await all<{ id: string }>(
      env.DRS_DB,
      `SELECT id FROM users WHERE id IN (${placeholders})`,
      userIds,
    );
    if (rows.length !== new Set(userIds).size) {
      throw new ApiError(400, "UNKNOWN_USER", "One or more users do not exist.");
    }
  }

  await replacePortionMembers(env.DRS_DB, id, userIds, actor.id);
  return json({ portion_id: id, user_ids: userIds });
}

export async function handleAdminDatasets(request: Request, env: Env): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const datasets = await listDatasets(env.DRS_DB);
  return json({ items: datasets.map((dataset) => ({ ...dataset, categories: parseCategories(dataset) })) });
}

export async function handleAdminDataset(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const actor = await requireUser(env, request);
  requireAdmin(actor);
  const dataset = await getDataset(env.DRS_DB, id);
  if (!dataset) throw new ApiError(404, "NOT_FOUND", "Dataset not found.");
  return json({ dataset: { ...dataset, categories: parseCategories(dataset) } });
}
