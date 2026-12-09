import type { Env } from "../env";
import type { CursorPayload, Status } from "../types";
import { getDataset, getDefaultDataset, parseCategories } from "../db/datasets";
import {
  getImageById,
  getImageByUrl,
  getImageStats,
  listImages,
  toImageDetail,
  toImageListItem,
  updateImageStatus,
  type ImageFilters,
} from "../db/images";
import { insertReviewEvent, listLabelEvents, listReviewEvents } from "../db/events";
import { getUserPortionId } from "../db/users";
import { decodeCursor, encodeCursor, cursorSecret } from "../lib/cursor";
import { ApiError, json, readJson } from "../lib/http";
import { canEditImage } from "../lib/permissions";
import { requireUser } from "../lib/session";
import { applyStatusTransition } from "../lib/state";
import { nowIso, validateDateRange } from "../lib/time";
import {
  assertStatus,
  optionalStatus,
  optionalString,
  parseLimit,
  requireString,
} from "../lib/validation";

async function resolveDataset(env: Env, datasetId: string | null) {
  if (datasetId) {
    const dataset = await getDataset(env.DRS_DB, datasetId);
    if (!dataset) throw new ApiError(404, "NOT_FOUND", "Dataset not found.");
    return dataset;
  }
  const dataset = await getDefaultDataset(env.DRS_DB);
  if (!dataset) throw new ApiError(404, "NOT_FOUND", "No dataset exists.");
  return dataset;
}

function parseDateRange(url: URL): { from: string | null; to: string | null } {
  try {
    return validateDateRange(url.searchParams.get("updated_from"), url.searchParams.get("updated_to"));
  } catch {
    throw new ApiError(
      400,
      "INVALID_DATE_RANGE",
      "updated_from/updated_to must be ISO8601 UTC and updated_from must be before updated_to.",
    );
  }
}

function parseSort(url: URL): "path" | "updated" {
  const sort = url.searchParams.get("sort") ?? "path";
  if (sort !== "path" && sort !== "updated") {
    throw new ApiError(400, "INVALID_REQUEST", "sort must be path or updated.");
  }
  return sort;
}

function parseScope(url: URL): "mine" | "all" {
  const scope = url.searchParams.get("scope") ?? "mine";
  if (scope !== "mine" && scope !== "all") {
    throw new ApiError(400, "INVALID_REQUEST", "scope must be mine or all.");
  }
  return scope;
}

function parseStatusFilter(url: URL): Status | null {
  const status = url.searchParams.get("status") ?? "pending";
  if (status === "all") return null;
  return assertStatus(status);
}

async function parseCursor(
  url: URL,
  env: Env,
  sort: "path" | "updated",
): Promise<CursorPayload | null> {
  const value = url.searchParams.get("cursor");
  if (!value) return null;
  const cursor = await decodeCursor(value, cursorSecret(env));
  if (cursor.sort !== sort) {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor does not match the requested sort.");
  }
  return cursor;
}

function eventCursor(items: Array<{ created_at: string; id: string }>, limit: number): CursorPayload | null {
  if (items.length < limit) return null;
  const last = items[items.length - 1];
  if (!last) return null;
  return { sort: "updated", key: last.created_at, id: last.id };
}

export async function handleImagesList(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const user = await requireUser(env, request);
  const dataset = await resolveDataset(env, url.searchParams.get("dataset_id"));
  const scope = parseScope(url);
  const status = parseStatusFilter(url);
  const sort = parseSort(url);
  const limit = parseLimit(url.searchParams.get("limit"));
  const dates = parseDateRange(url);
  const cursor = await parseCursor(url, env, sort);
  const portionId = url.searchParams.get("portion_id");
  const q = url.searchParams.get("q")?.trim() || null;

  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  const filters: ImageFilters = {
    datasetId: dataset.id,
    userId: user.id,
    role: user.role,
    scope,
    status,
    portionId,
    userPortionId: viewerPortion,
    q,
    updatedFrom: dates.from,
    updatedTo: dates.to,
  };

  const { rows, nextCursor } = await listImages(
    env.DRS_DB,
    filters,
    sort,
    limit,
    cursor,
    cursorSecret(env),
  );
  const stats = await getImageStats(env.DRS_DB, filters);

  return json({
    items: rows.map((row) =>
      toImageListItem(row, canEditImage(user, row.portion_id, viewerPortion)),
    ),
    next_cursor: nextCursor,
    stats,
  });
}

export async function handleImageByUrl(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const user = await requireUser(env, request);
  const imageUrl = requireString(url.searchParams.get("image_url"), "image_url", 2000);
  const image = await getImageByUrl(env.DRS_DB, imageUrl);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const dataset = await getDataset(env.DRS_DB, image.dataset_id);
  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  return json({
    image: toImageDetail(
      image,
      dataset ? parseCategories(dataset) : [],
      canEditImage(user, image.portion_id, viewerPortion),
    ),
  });
}

export async function handleImageById(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  const user = await requireUser(env, request);
  const image = await getImageById(env.DRS_DB, id);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const dataset = await getDataset(env.DRS_DB, image.dataset_id);
  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  return json({
    image: toImageDetail(
      image,
      dataset ? parseCategories(dataset) : [],
      canEditImage(user, image.portion_id, viewerPortion),
    ),
  });
}

export async function handleImageEvents(
  request: Request,
  env: Env,
  id: string,
  url: URL,
): Promise<Response> {
  await requireUser(env, request);
  const image = await getImageById(env.DRS_DB, id);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = await parseCursor(url, env, "updated");
  const items = await listReviewEvents(env.DRS_DB, id, limit, cursor);
  const next = eventCursor(items, limit);
  return json({
    items,
    next_cursor: next ? await encodeCursor(next, cursorSecret(env)) : null,
  });
}

export async function handleImageLabelEvents(
  request: Request,
  env: Env,
  id: string,
  url: URL,
): Promise<Response> {
  await requireUser(env, request);
  const image = await getImageById(env.DRS_DB, id);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const limit = parseLimit(url.searchParams.get("limit"));
  const cursor = await parseCursor(url, env, "updated");
  const items = await listLabelEvents(env.DRS_DB, id, limit, cursor);
  const next = eventCursor(items, limit);
  return json({
    items,
    next_cursor: next ? await encodeCursor(next, cursorSecret(env)) : null,
  });
}

export async function handleImageStatus(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(env, request);
  const body = await readJson<{
    image_url?: unknown;
    status?: unknown;
    from_status?: unknown;
    dataset_id?: unknown;
    note?: unknown;
  }>(request);

  const imageUrl = requireString(body.image_url, "image_url", 2000);
  const requested = assertStatus(body.status);
  const fromStatus = optionalStatus(body.from_status);
  const datasetId = optionalString(body.dataset_id, "dataset_id", 100);
  const note = optionalString(body.note, "note", 500);

  const image = await getImageByUrl(env.DRS_DB, imageUrl);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");
  if (datasetId && image.dataset_id !== datasetId) {
    throw new ApiError(404, "NOT_FOUND", "Image not found in the specified dataset.");
  }

  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  const canEdit = canEditImage(user, image.portion_id, viewerPortion);
  if (!canEdit) {
    throw new ApiError(403, "FORBIDDEN_EDIT", "You are not assigned to this image's portion.");
  }

  const item = toImageListItem(image, canEdit);
  const kind = applyStatusTransition({
    current: image.status,
    requested,
    fromStatus,
  });

  if (kind === "noop") {
    return json({ image: item, changed: false, event: null });
  }
  if (kind === "conflict") {
    throw new ApiError(409, "STATUS_CONFLICT", "The image status changed. Refresh and retry.", {
      image: item,
    });
  }
  if (kind === "forbidden_reset") {
    throw new ApiError(
      409,
      "STATUS_RESET_FORBIDDEN",
      "Accepted/rejected images cannot be returned to pending.",
      { image: item },
    );
  }
  if (kind === "forbidden_skip_exit") {
    throw new ApiError(
      409,
      "SKIPPED_TRANSITION_FORBIDDEN",
      "Return this image to pending before accepting or rejecting it.",
      { image: item },
    );
  }

  const now = nowIso();
  const updated = await updateImageStatus(env.DRS_DB, {
    imageId: image.id,
    currentStatus: image.status,
    currentVersion: image.version,
    nextStatus: requested,
    userId: user.id,
    now,
  });
  if (!updated) {
    const latest = await getImageById(env.DRS_DB, image.id);
    throw new ApiError(409, "STATUS_CONFLICT", "The image status changed. Refresh and retry.", {
      image: latest ? toImageListItem(latest, canEdit) : null,
    });
  }

  const event = await insertReviewEvent(env.DRS_DB, {
    datasetId: image.dataset_id,
    imageId: image.id,
    userId: user.id,
    fromStatus: image.status,
    toStatus: requested,
    note,
  });

  // The UPDATE only changes columns we already know, and the row was read
  // above, so return the new state without a second SELECT.
  const updatedImage = {
    ...image,
    status: requested,
    version: image.version + 1,
    updated_at: now,
    last_reviewed_at: now,
    last_reviewed_by: user.id,
  };

  return json({
    image: toImageListItem(updatedImage, canEdit),
    changed: true,
    event,
  });
}
