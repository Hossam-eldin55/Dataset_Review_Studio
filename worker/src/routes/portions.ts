import type { Env } from "../env";
import { getDefaultDataset } from "../db/datasets";
import { listPortions } from "../db/portions";
import { ApiError, json } from "../lib/http";
import { requireUser } from "../lib/session";
import { parseLimit } from "../lib/validation";

export async function handlePortions(
  request: Request,
  env: Env,
  url: URL,
): Promise<Response> {
  const user = await requireUser(env, request);
  const datasetId = url.searchParams.get("dataset_id");
  let resolvedDatasetId = datasetId;
  if (!resolvedDatasetId) {
    const dataset = await getDefaultDataset(env.DRS_DB);
    if (!dataset) throw new ApiError(404, "NOT_FOUND", "No dataset exists.");
    resolvedDatasetId = dataset.id;
  }

  const scopeParam = url.searchParams.get("scope") ?? "mine";
  if (scopeParam !== "mine" && scopeParam !== "all") {
    throw new ApiError(400, "INVALID_REQUEST", "scope must be mine or all.");
  }
  const limit = parseLimit(url.searchParams.get("limit"));

  const portions = await listPortions(env.DRS_DB, {
    datasetId: resolvedDatasetId,
    userId: user.id,
    role: user.role,
    scope: scopeParam,
    limit,
  });

  return json({
    items: portions.map((portion) => ({
      ...portion,
      is_assigned: portion.is_assigned === 1,
    })),
    next_cursor: null,
  });
}
