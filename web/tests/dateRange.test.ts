import { describe, expect, it } from "vitest";
import {
  addDays,
  fromBoundary,
  presetRange,
  toBoundary,
} from "../src/lib/dateRange";

describe("date range helpers", () => {
  it("maps date inputs to UTC day boundaries", () => {
    expect(fromBoundary("2026-03-05")).toBe("2026-03-05T00:00:00.000Z");
    expect(toBoundary("2026-03-05")).toBe("2026-03-06T00:00:00.000Z");
    expect(fromBoundary(null)).toBeNull();
  });

  it("handles month and leap-year rollover", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("builds preset ranges ending today", () => {
    const now = new Date("2026-03-10T12:00:00.000Z");
    expect(presetRange("today", now)).toEqual({ from: "2026-03-10", to: "2026-03-10" });
    expect(presetRange("7d", now)).toEqual({ from: "2026-03-04", to: "2026-03-10" });
    expect(presetRange("30d", now)).toEqual({ from: "2026-02-09", to: "2026-03-10" });
    expect(presetRange("all", now)).toEqual({ from: null, to: null });
  });
});
