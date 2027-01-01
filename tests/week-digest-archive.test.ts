import { describe, expect, it } from "vitest";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import { buildWeekDigest, formatWeekDigestText } from "../lib/week-digest";
import { weekPlanDayKeys, weekPlanStartKey } from "../lib/pantry-week-plan";
import {
  emptyWeekDigestArchive,
  normalizeWeekDigestArchive,
  parseWeekDigestArchive,
  removeWeekDigestFromArchive,
  saveWeekDigestToArchive,
  serializeWeekDigestArchive,
  WEEK_DIGEST_ARCHIVE_LIMIT,
  WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
} from "../lib/week-digest-archive";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);

function at(month: number, day: number, hour = 12): string {
  return new Date(2026, month, day, hour, 0, 0).toISOString();
}

function sampleDigest() {
  const items = [
    makeScenarioItem(NOW, { id: "bill", title: "Electric bill", dueAt: at(11, 28, 10) }),
    makeScenarioItem(NOW, { id: "call", title: "Call bank", dueAt: at(11, 30, 17) }),
    makeScenarioItem(NOW, {
      id: "soup",
      title: "Tomato soup",
      status: "done",
      completedAt: at(11, 29, 18),
      expiresAt: "2027-01-02T23:59:59.000Z",
      estimatedValue: 12.5,
      quantity: 0,
    }),
  ];
  const log: ReviewMoveLogEntry[] = [
    {
      id: "move-1",
      movedAt: at(11, 30, 8),
      itemId: "bill",
      itemTitle: "Electric bill",
      fromDate: "2026-12-28",
      toDate: "2026-12-30",
    },
  ];
  return buildWeekDigest(items, log, NOW);
}

describe("Week digest plain text and local archive", () => {
  it("keeps long planned food names when a digest is saved", () => {
    const pasta = makeScenarioItem(NOW, { id: "long", title: "Pasta " + "x".repeat(900), quantity: 1 });
    const key = weekPlanDayKeys(NOW)[0]!;
    const digest = buildWeekDigest([pasta], [], NOW, { weekPlan: { version: 1, startKey: weekPlanStartKey(NOW), days: { [key]: [pasta.id] } } });
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), digest, NOW, "long").archive;
    expect(parseWeekDigestArchive(serializeWeekDigestArchive(archive)).entries[0]?.digest.weekPlan?.days[0]?.detail).toContain(pasta.title);
  });
  it("formats the whole digest as plain text with the same sections as the sheet", () => {
    const text = formatWeekDigestText(sampleDigest());
    expect(text).toBe(
      [
        "Daystack week digest",
        "Dec 28 – Jan 3 · Made Dec 30",
        "",
        "Overdue (1)",
        "- Electric bill: Overdue by 2 days",
        "",
        "Due this week (1)",
        "- Call bank: Due today",
        "",
        "Loops closed (1)",
        "- Tomato soup: Closed Dec 29",
        "",
        "Food saved",
        "$12.50 estimated food saved from waste.",
        "",
        "Move log (1)",
        "- Electric bill: Dec 28 → Dec 30",
      ].join("\n"),
    );
  });

  it("formats an empty digest with plain empty lines and no URLs", () => {
    const digest = buildWeekDigest([], [], NOW);
    const text = formatWeekDigestText(digest);
    expect(text).toContain("Overdue (0)\nNothing overdue.");
    expect(text).toContain("Due this week (0)\nNothing due in the rest of this week.");
    expect(text).toContain("Loops closed (0)\nNo loops closed this week yet.");
    expect(text).toContain("Food saved\n$0 estimated food saved from waste.");
    expect(text).toContain("Move log (0)\nNo Week moves recorded.");
    expect(text).not.toMatch(/https?:\/\//);
  });

  it("round-trips new plan snapshots without changing older digests", () => {
    const pasta = makeScenarioItem(NOW, { id: "pasta", title: "Pasta", quantity: 2 });
    const digest = buildWeekDigest([pasta], [], NOW, {
      weekPlan: { version: 1, startKey: weekPlanStartKey(NOW), days: { [weekPlanDayKeys(NOW)[0]!]: ["pasta"] } },
      lastCooked: { cooked: 1, savedAt: NOW.toISOString() },
    });
    const saved = saveWeekDigestToArchive(emptyWeekDigestArchive(), digest, NOW, "plan").archive;
    expect(parseWeekDigestArchive(serializeWeekDigestArchive(saved)).entries[0]?.digest.weekPlan).toEqual(digest.weekPlan);
    const old = sampleDigest();
    const parsedOld = normalizeWeekDigestArchive({ version: 1, entries: [{ id: "old", savedAt: NOW.toISOString(), digest: old }] });
    expect(parsedOld.entries[0]?.digest).toEqual(old);
    expect(parsedOld.entries[0]?.digest.weekPlan).toBeUndefined();
    expect(formatWeekDigestText(parsedOld.entries[0]!.digest)).not.toContain("Week plan (next 7 days)");
  });

  it("keeps long planned meal names in a saved snapshot", () => {
    const items = Array.from({ length: 3 }, (_, i) => makeScenarioItem(NOW, {
      id: `food-${i}`, title: `${"X".repeat(150)} ${i}`, quantity: 1,
    }));
    const digest = buildWeekDigest(items, [], NOW, {
      weekPlan: {
        version: 1, startKey: weekPlanStartKey(NOW),
        days: { [weekPlanDayKeys(NOW)[0]!]: items.map((item) => item.id) },
      },
    });
    expect(digest.weekPlan!.days[0]!.detail.length).toBeGreaterThan(300);
    const saved = saveWeekDigestToArchive(emptyWeekDigestArchive(), digest, NOW, "long").archive;
    expect(parseWeekDigestArchive(serializeWeekDigestArchive(saved)).entries[0]?.digest.weekPlan).toEqual(digest.weekPlan);
  });

  it("saves, replaces the same week, and keeps only the four newest digests", () => {
    const digest = sampleDigest();
    const first = saveWeekDigestToArchive(emptyWeekDigestArchive(), digest, NOW, "digest-1");
    expect(first.replaced).toBe(false);
    expect(first.archive.entries).toHaveLength(1);
    expect(first.archive.entries[0]).toMatchObject({
      id: "digest-1",
      savedAt: NOW.toISOString(),
      digest: { rangeLabel: "Dec 28 – Jan 3" },
    });

    // Saving the same week range replaces that row instead of adding a second one.
    const replaced = saveWeekDigestToArchive(first.archive, digest, new Date(NOW.getTime() + 60_000), "digest-2");
    expect(replaced.replaced).toBe(true);
    expect(replaced.archive.entries).toHaveLength(1);
    expect(replaced.archive.entries[0]?.id).toBe("digest-2");

    let archive = replaced.archive;
    for (let week = 1; week <= 4; week += 1) {
      const weekDigest = { ...digest, rangeLabel: `Week ${week}`, madeLabel: `Day ${week}` };
      archive = saveWeekDigestToArchive(
        archive,
        weekDigest,
        new Date(NOW.getTime() + week * 60_000),
        `week-${week}`,
      ).archive;
      expect(archive.entries.length).toBeLessThanOrEqual(WEEK_DIGEST_ARCHIVE_LIMIT);
    }
    expect(archive.entries.map((entry) => entry.digest.rangeLabel)).toEqual([
      "Week 4",
      "Week 3",
      "Week 2",
      "Week 1",
    ]);

    const fifth = saveWeekDigestToArchive(
      archive,
      { ...digest, rangeLabel: "Week 5" },
      new Date(NOW.getTime() + 5 * 60_000),
      "week-5",
    );
    expect(fifth.archive.entries.map((entry) => entry.digest.rangeLabel)).toEqual([
      "Week 5",
      "Week 4",
      "Week 3",
      "Week 2",
    ]);
  });

  it("removes one saved digest, round-trips storage, and falls back on bad data", () => {
    const digest = sampleDigest();
    const saved = saveWeekDigestToArchive(emptyWeekDigestArchive(), digest, NOW, "digest-1").archive;
    const removed = removeWeekDigestFromArchive(saved, "digest-1");
    expect(removed.entries).toEqual([]);
    expect(removeWeekDigestFromArchive(saved, "missing").entries).toHaveLength(1);

    const raw = serializeWeekDigestArchive(saved);
    expect(parseWeekDigestArchive(raw)).toEqual(saved);
    expect(WEEK_DIGEST_ARCHIVE_STORAGE_KEY).toBe("daystack:week-digest-archive:v1");

    expect(parseWeekDigestArchive(null)).toEqual(emptyWeekDigestArchive());
    expect(parseWeekDigestArchive("{bad json")).toEqual(emptyWeekDigestArchive());
    expect(parseWeekDigestArchive(JSON.stringify({ version: 2, entries: [] }))).toEqual(
      emptyWeekDigestArchive(),
    );

    // Bad rows are skipped while valid rows survive, capped at four.
    const mixed = normalizeWeekDigestArchive({
      version: 1,
      entries: [
        { id: "bad-date", savedAt: "not-a-date", digest },
        { id: "bad-digest", savedAt: NOW.toISOString(), digest: { rangeLabel: "" } },
        ...Array.from({ length: 5 }, (_, index) => ({
          id: `ok-${index}`,
          savedAt: new Date(NOW.getTime() + index * 1000).toISOString(),
          digest: { ...digest, rangeLabel: `Week ${index}` },
        })),
      ],
    });
    // Valid rows are sorted newest first before the archive caps at four.
    expect(mixed.entries.map((entry) => entry.id)).toEqual(["ok-4", "ok-3", "ok-2", "ok-1"]);
    const outOfOrder = normalizeWeekDigestArchive({
      version: 1,
      entries: [
        { id: "old", savedAt: at(11, 1), digest },
        { id: "new", savedAt: at(11, 20), digest },
        { id: "mid", savedAt: at(11, 10), digest },
      ],
    });
    expect(outOfOrder.entries.map((entry) => entry.id)).toEqual(["new", "mid", "old"]);
  });
});
