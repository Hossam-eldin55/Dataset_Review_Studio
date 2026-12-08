import type { Env } from "../env";
import { getDataset, listDatasets, parseCategories } from "../db/datasets";
import { ApiError, json } from "../lib/http";
import { requireUser } from "../lib/session";

export async function handleDatasets(request: Request, env: Env): Promise<Response> {
  await requireUser(env, request);
  const items = await listDatasets(env.DRS_DB);
  return json({ items });
}

export async function handleDataset(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  await requireUser(env, request);
  const dataset = await getDataset(env.DRS_DB, id);
  if (!dataset) throw new ApiError(404, "NOT_FOUND", "Dataset not found.");
  return json({ dataset, categories: parseCategories(dataset) });
}
