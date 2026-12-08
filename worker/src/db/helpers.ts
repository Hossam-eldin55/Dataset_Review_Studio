export type Bindings = (string | number | null)[];

export async function first<T>(
  db: D1Database,
  sql: string,
  bindings: Bindings = [],
): Promise<T | null> {
  const result = await db.prepare(sql).bind(...bindings).first<T>();
  return result ?? null;
}

export async function all<T>(
  db: D1Database,
  sql: string,
  bindings: Bindings = [],
): Promise<T[]> {
  const result = await db.prepare(sql).bind(...bindings).all<T>();
  return result.results ?? [];
}

export async function run(
  db: D1Database,
  sql: string,
  bindings: Bindings = [],
): Promise<D1Result> {
  return db.prepare(sql).bind(...bindings).run();
}
