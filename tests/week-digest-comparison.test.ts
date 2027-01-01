import { describe, expect, it } from "vitest";
import { buildWeekDigest } from "../lib/week-digest";
import { buildWeekDigestComparison } from "../lib/week-digest-comparison";
import type { WeekDigestArchiveEntry } from "../lib/week-digest-archive";

const now = new Date(2027, 0, 5, 12);
const base = buildWeekDigest([], [], now);

function saved(savings: number): WeekDigestArchiveEntry {
  return {
    id: "saved",
    savedAt: now.toISOString(),
    digest: {
      ...base,
      rangeLabel: "Dec 28 – Jan 3",
      madeLabel: "Jan 3",
      savings,
      counts: { overdue: 2, dueThisWeek: 3, loopsClosed: 1, moveLog: 4 },
    },
  };
}

describe("saved digest comparison", () => {
  it("compares all four counts in the direction current minus saved", () => {
    const current = { ...base, counts: { overdue: 3, dueThisWeek: 1, loopsClosed: 1, moveLog: 0 } };
    const result = buildWeekDigestComparison(current, saved(0));
    expect(result.counts).toEqual([
      { label: "Overdue", current: 3, saved: 2, direction: "up", difference: "1" },
      { label: "Due this week", current: 1, saved: 3, direction: "down", difference: "2" },
      { label: "Loops closed", current: 1, saved: 1, direction: "same", difference: "0" },
      { label: "Moves", current: 0, saved: 4, direction: "down", difference: "4" },
    ]);
  });

  it("compares savings to the cent without floating point noise", () => {
    const result = buildWeekDigestComparison({ ...base, savings: 0.3 }, saved(0.1));
    expect(result.savings).toEqual({ label: "Food saved", current: "$0.30", saved: "$0.10", direction: "up", difference: "$0.20" });
    expect(buildWeekDigestComparison({ ...base, savings: 0.1 }, saved(0.3)).savings).toMatchObject({ direction: "down", difference: "$0.20" });
    expect(buildWeekDigestComparison({ ...base, savings: 0.1 }, saved(0.1)).savings).toMatchObject({ direction: "same", difference: "$0.00" });
  });

  it("does not round away a stored fraction of a cent", () => {
    expect(buildWeekDigestComparison({ ...base, savings: 1.001 }, saved(1)).savings).toMatchObject({ current: "$1.001", saved: "$1.00", direction: "up", difference: "$0.001" });
  });

  it("compares weekly cooked rows, including zero", () => {
    const withCooked = (rows?: number) => ({
      ...base,
      weekPlan: { days: [], missingIngredients: [], cookedCount: null, cookedDate: null, ...(rows === undefined ? {} : { cookedRowsThisWeek: rows }) },
    });
    const against = (current: number | undefined, prior: number | undefined) =>
      buildWeekDigestComparison(withCooked(current), { ...saved(0), digest: withCooked(prior) }).cooked;
    expect(against(5, 2)).toEqual({ label: "Cooked food rows", current: 5, saved: 2, direction: "up", difference: "3" });
    expect(against(0, 2)).toMatchObject({ direction: "down", difference: "2" });
    expect(against(0, 0)).toMatchObject({ direction: "same", difference: "0" });
    expect(against(3, undefined)).toBeNull();
    expect(buildWeekDigestComparison(withCooked(3), saved(0)).cooked).toBeNull();
  });
});
