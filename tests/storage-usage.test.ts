import { describe, expect, it } from "vitest";
import { LOCAL_STORAGE_ESTIMATE, formatStorageSize, measureStorage, storageAdvice, storageLevel, storagePercent } from "../lib/storage-usage";

function storageOf(values: Record<string, string>) {
  const keys = Object.keys(values);
  return { length: keys.length, key: (index: number) => keys[index] ?? null, getItem: (key: string) => values[key] ?? null };
}

describe("storage use", () => {
  it("adds up keys and values in clear groups, largest first", () => {
    const usage = measureStorage(storageOf({
      "daystack:v1": "x".repeat(500),
      "daystack:restore-undo:v1": "x".repeat(900),
      "daystack:undo-all-skipped:v1": "x",
      "daystack:damaged-original:weekPlan:v1": "x".repeat(50),
      "daystack:focus-log:v1": "x".repeat(20),
      other: "1234",
    }));
    expect(usage.groups.map((group) => group.id)).toEqual(["undo", "cards", "originals", "lists", "other"]);
    expect(usage.groups.reduce((total, group) => total + group.size, 0)).toBe(usage.used);
    expect(usage.groups.at(-1)?.size).toBe(9);
    expect(usage.level).toBe("ok");
    expect(measureStorage(storageOf({}))).toEqual({ used: 0, ratio: 0, level: "ok", groups: [] });
  });

  it("warns at 80% and 95%, and a failed save always means full", () => {
    expect([0.79, 0.8, 0.949, 0.95, 1].map((ratio) => storageLevel(ratio, false))).toEqual(["ok", "low", "low", "critical", "critical"]);
    expect(storageLevel(0.1, true)).toBe("full");
    const usage = measureStorage(storageOf({ "daystack:v1": "x".repeat(LOCAL_STORAGE_ESTIMATE * 2) }));
    expect(usage).toMatchObject({ ratio: 1, level: "critical" });
  });

  it("gives advice for the largest group", () => {
    const usage = measureStorage(storageOf({ "daystack:damaged-cards:v1": "x".repeat(LOCAL_STORAGE_ESTIMATE * 0.85), "daystack:v1": "x" }));
    expect(storageAdvice(usage)).toBe("Export a backup first. Then download and delete the damaged originals on this screen.");
    expect(storageAdvice({ ...usage, level: "full" })).toContain("The last change could not be saved.");
    expect(storageAdvice({ ...usage, groups: [] })).toBe("Export a backup first.");
  });

  it("writes sizes people can read", () => {
    expect([0, 10, 1024, 300 * 1024, 5 * 1024 * 1024, 42 * 1024 * 1024, 3 * 1024 ** 3].map(formatStorageSize)).toEqual(["0 KB", "Under 1 KB", "1 KB", "300 KB", "5.0 MB", "42 MB", "3 GB"]);
    expect([0, 0.001, 0.8].map(storagePercent)).toEqual(["under 1%", "under 1%", "80%"]);
  });
});
