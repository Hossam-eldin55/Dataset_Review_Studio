export function nowIso(): string {
  return new Date().toISOString();
}

export function addSeconds(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

export function isIsoTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

export function normalizeIso(value: string): string {
  return new Date(Date.parse(value)).toISOString();
}

export function validateDateRange(
  updatedFrom: string | null,
  updatedTo: string | null,
): { from: string | null; to: string | null } {
  if (updatedFrom !== null && !isIsoTimestamp(updatedFrom)) {
    throw new Error("INVALID_DATE");
  }
  if (updatedTo !== null && !isIsoTimestamp(updatedTo)) {
    throw new Error("INVALID_DATE");
  }
  const from = updatedFrom === null ? null : normalizeIso(updatedFrom);
  const to = updatedTo === null ? null : normalizeIso(updatedTo);
  if (from !== null && to !== null && from >= to) {
    throw new Error("INVALID_RANGE");
  }
  return { from, to };
}
