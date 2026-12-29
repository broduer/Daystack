import { describe, expect, it } from "vitest";
import {
  QUICK_DATE_SHORTCUTS,
  quickDateShortcutDate,
  quickDateShortcutKey,
} from "../lib/quick-dates";
import { reviewShortcutDateKey } from "../lib/week-review";

const TUESDAY = new Date(2026, 11, 29, 15, 45, 0);

describe("quick due dates", () => {
  it("lists the four quick due-date chips", () => {
    expect(QUICK_DATE_SHORTCUTS).toEqual([
      { id: "today", label: "Today" },
      { id: "tomorrow", label: "Tomorrow" },
      { id: "next-monday", label: "Next Monday" },
      { id: "in-a-week", label: "In a week" },
    ]);
  });

  it("returns local yyyy-mm-dd keys from a Tuesday", () => {
    expect(quickDateShortcutKey("today", TUESDAY)).toBe("2026-12-29");
    expect(quickDateShortcutKey("tomorrow", TUESDAY)).toBe("2026-12-30");
    expect(quickDateShortcutKey("next-monday", TUESDAY)).toBe("2027-01-04");
    expect(quickDateShortcutKey("in-a-week", TUESDAY)).toBe("2027-01-05");
  });

  it("uses a later Monday when today is Monday", () => {
    const monday = new Date(2027, 0, 4, 8, 0, 0);
    expect(quickDateShortcutKey("next-monday", monday)).toBe("2027-01-11");
    expect(quickDateShortcutKey("tomorrow", monday)).toBe("2027-01-05");
  });

  it("uses tomorrow when Sunday is the day before Monday", () => {
    const sunday = new Date(2027, 0, 3, 20, 0, 0);
    expect(quickDateShortcutKey("next-monday", sunday)).toBe("2027-01-04");
  });

  it("starts Today at local midnight", () => {
    const date = quickDateShortcutDate("today", TUESDAY);
    expect([date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()]).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("matches the Week review shortcuts for the shared dates", () => {
    for (const shortcut of ["tomorrow", "next-monday", "in-a-week"] as const) {
      expect(quickDateShortcutKey(shortcut, TUESDAY)).toBe(reviewShortcutDateKey(shortcut, TUESDAY));
      expect(quickDateShortcutKey(shortcut, new Date(2027, 0, 4, 8, 0, 0))).toBe(
        reviewShortcutDateKey(shortcut, new Date(2027, 0, 4, 8, 0, 0)),
      );
    }
  });
});
