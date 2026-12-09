import type { Env } from "../env";
import type { Status } from "../types";
import { listImagesForExport } from "../db/images";
import { getDefaultDataset } from "../db/datasets";
import { decodeCursor, cursorSecret } from "../lib/cursor";
import { requireAdminOrAutomation } from "../lib/automation";
import { ApiError, json } from "../lib/http";
import { parseLimit } from "../lib/validation";

export const EXPORT_STATUSES: Status[] = ["pending", "accepted", "rejected", "skipped"];

function resolveStatus(value: string): Status | null {
  if (value === "all") return null;
  const status = value as Status;
  if (!EXPORT_STATUSES.includes(status)) {
    throw new ApiError(400, "INVALID_STATUS", `status must be one of ${EXPORT_STATUSES.join(", ")}.`);
  }
  return status;
}

export async function handleAdminExportImages(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  await requireAdminOrAutomation(request, env);

  const status = resolveStatus(url.searchParams.get("status") ?? "accepted");
  const sort = url.searchParams.get("sort") === "updated" ? "updated" : "path";
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursorParam = url.searchParams.get("cursor");
  const cursor = cursorParam
    ? await decodeCursor(cursorParam, cursorSecret(env))
    : null;
  if (cursor && cursor.sort !== sort) {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor does not match the requested sort.");
  }

  let datasetId = url.searchParams.get("dataset_id") ?? null;
  if (!datasetId) {
    const dataset = await getDefaultDataset(env.DRS_DB);
    if (!dataset) throw new ApiError(404, "NOT_FOUND", "No dataset exists.");
    datasetId = dataset.id;
  }

  const filters = {
    datasetId,
    userId: "",
    role: "admin" as const,
    scope: "all" as const,
    status,
    portionId: null,
    userPortionId: null,
    q: null,
    updatedFrom: null,
    updatedTo: null,
  };
  const { items, nextCursor } = await listImagesForExport(
    env.DRS_DB,
    filters,
    sort,
    limit,
    cursor,
    cursorSecret(env),
  );

  return json({ items, next_cursor: nextCursor });
}
