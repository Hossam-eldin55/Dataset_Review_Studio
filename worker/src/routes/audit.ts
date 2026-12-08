import type { Env } from "../env";
import type { AuditFilters } from "../db/events";
import { getDefaultDataset } from "../db/datasets";
import { listAuditEvents } from "../db/events";
import { decodeCursor, encodeCursor, cursorSecret } from "../lib/cursor";
import { requireAdminOrAutomation } from "../lib/automation";
import { ApiError, json } from "../lib/http";
import { validateDateRange } from "../lib/time";
import { assertStatus, parseLimit } from "../lib/validation";

const CSV_LIMIT = 10_000;

function parseFilters(url: URL): AuditFilters {
  let dates: { from: string | null; to: string | null };
  try {
    dates = validateDateRange(url.searchParams.get("from"), url.searchParams.get("to"));
  } catch {
    throw new ApiError(
      400,
      "INVALID_DATE_RANGE",
      "from/to must be ISO8601 UTC and from must be before to.",
    );
  }

  const statusParam = url.searchParams.get("status") ?? "all";
  const status = statusParam === "all" ? null : assertStatus(statusParam);
  const userId = url.searchParams.get("user_id")?.trim() || null;

  return {
    datasetId: url.searchParams.get("dataset_id") ?? "",
    status,
    userId,
    from: dates.from,
    to: dates.to,
  };
}

async function resolveFilters(env: Env, url: URL): Promise<AuditFilters> {
  const filters = parseFilters(url);
  if (!filters.datasetId) {
    const dataset = await getDefaultDataset(env.DRS_DB);
    if (!dataset) throw new ApiError(404, "NOT_FOUND", "No dataset exists.");
    filters.datasetId = dataset.id;
  }
  return filters;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export async function handleAdminAudit(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  await requireAdminOrAutomation(request, env);
  const filters = await resolveFilters(env, url);
  const limit = parseLimit(url.searchParams.get("limit"));
  const cursorParam = url.searchParams.get("cursor");
  const cursor = cursorParam
    ? await decodeCursor(cursorParam, cursorSecret(env))
    : null;
  if (cursor && cursor.sort !== "updated") {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor does not match the requested sort.");
  }

  const items = await listAuditEvents(env.DRS_DB, filters, limit, cursor);
  const last = items[items.length - 1];
  const next =
    items.length < limit || !last
      ? null
      : await encodeCursor(
          { sort: "updated", key: last.created_at, id: last.id },
          cursorSecret(env),
        );

  return json({ items, next_cursor: next });
}

export async function handleAdminAuditCsv(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  await requireAdminOrAutomation(request, env);
  const filters = await resolveFilters(env, url);
  const items = await listAuditEvents(env.DRS_DB, filters, CSV_LIMIT, null);

  const header = [
    "event_id",
    "created_at",
    "image_url",
    "image_key",
    "from_status",
    "to_status",
    "user_email",
    "user_name",
    "portion_name",
  ];
  const lines = [header.join(",")];
  for (const event of items) {
    lines.push(
      [
        event.id,
        event.created_at,
        event.image_url,
        event.image_key,
        event.from_status,
        event.to_status,
        event.user_email ?? "",
        event.user_name ?? "",
        event.portion_name ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
  }

  return new Response(`${lines.join("\r\n")}\r\n`, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="audit.csv"',
      "cache-control": "no-store",
    },
  });
}
