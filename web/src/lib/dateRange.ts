export type DatePreset = "all" | "today" | "7d" | "30d" | "custom";

export interface DateRange {
  from: string | null;
  to: string | null;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function toDateInput(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(dateInput: string, days: number): string {
  const [year, month, day] = dateInput.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return toDateInput(date);
}

/** Inclusive lower bound at UTC midnight. */
export function fromBoundary(dateInput: string | null): string | null {
  return dateInput ? `${dateInput}T00:00:00.000Z` : null;
}

/** Exclusive upper bound: the UTC midnight after the selected day. */
export function toBoundary(dateInput: string | null): string | null {
  return dateInput ? `${addDays(dateInput, 1)}T00:00:00.000Z` : null;
}

export function presetRange(
  preset: DatePreset,
  now: Date = new Date(),
): { from: string | null; to: string | null } {
  const today = toDateInput(now);
  if (preset === "today") return { from: today, to: today };
  if (preset === "7d") return { from: addDays(today, -6), to: today };
  if (preset === "30d") return { from: addDays(today, -29), to: today };
  return { from: null, to: null };
}

export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}
