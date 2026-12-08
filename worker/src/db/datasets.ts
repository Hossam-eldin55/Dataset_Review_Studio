import type { Category, DatasetRow } from "../types";
import { nowIso } from "../lib/time";
import { all, first, run } from "./helpers";

export async function listDatasets(db: D1Database): Promise<DatasetRow[]> {
  return all<DatasetRow>(db, "SELECT * FROM datasets ORDER BY name ASC");
}

export async function getDataset(db: D1Database, id: string): Promise<DatasetRow | null> {
  return first<DatasetRow>(db, "SELECT * FROM datasets WHERE id = ?1", [id]);
}

export async function getDatasetBySlug(db: D1Database, slug: string): Promise<DatasetRow | null> {
  return first<DatasetRow>(db, "SELECT * FROM datasets WHERE slug = ?1", [slug]);
}

export async function getDefaultDataset(db: D1Database): Promise<DatasetRow | null> {
  return first<DatasetRow>(db, "SELECT * FROM datasets ORDER BY created_at ASC LIMIT 1");
}

export function parseCategoriesJson(value: string): Category[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Category =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as Category).id === "number" &&
          typeof (item as Category).name === "string",
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        color: typeof item.color === "string" ? item.color : "#888888",
      }));
  } catch {
    return [];
  }
}

export function parseCategories(dataset: DatasetRow): Category[] {
  return parseCategoriesJson(dataset.categories_json);
}

export async function createDataset(
  db: D1Database,
  input: {
    name: string;
    slug: string;
    description?: string | null;
    categories?: Category[];
    defaultPortionSize?: number;
  },
): Promise<DatasetRow> {
  const existing = await getDatasetBySlug(db, input.slug);
  if (existing) return existing;
  const id = crypto.randomUUID();
  const now = nowIso();
  await run(
    db,
    `INSERT INTO datasets (id, name, slug, description, categories_json, default_portion_size, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
    [
      id,
      input.name,
      input.slug,
      input.description ?? null,
      JSON.stringify(input.categories ?? []),
      input.defaultPortionSize ?? 1000,
      now,
    ],
  );
  const row = await getDataset(db, id);
  if (!row) throw new Error("Failed to create dataset");
  return row;
}
