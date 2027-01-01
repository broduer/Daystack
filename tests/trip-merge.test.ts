import { describe, expect, it } from "vitest";
import { buildBackupRestorePreview } from "../lib/backup-preview";
import { resolveBackupRestore, restoreChoicesForSection, type LocalBackupState } from "../lib/backup-restore";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import {
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  mergeShoppingTripArchives,
  parseShoppingTripArchive,
  type ShoppingTripArchive,
  type ShoppingTripArchiveEntry,
} from "../lib/shopping-trip-archive";
import { readLocalBackupState } from "../lib/backup-restore";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";

const NOW = new Date(2026, 11, 30, 12);

function trip(day: number, title = `Food ${day}`): ShoppingTripArchiveEntry {
  return {
    id: `trip-${day}`,
    completedAt: new Date(2026, 11, day, 9).toISOString(),
    count: 1,
    totalQuantity: 1,
    added: [{ itemId: `item-${day}`, title, unit: null, quantityAdded: 1 }],
    clearedExtras: [],
  };
}
const archive = (...days: number[]): ShoppingTripArchive => ({ version: 1, entries: days.map((day) => trip(day)) });

function localWith(trips: ShoppingTripArchive): LocalBackupState {
  return {
    ...readLocalBackupState(() => null, {
      pantry: { itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() },
      reminderHistory: [],
      reviewMoveLog: [],
    }),
    shoppingTripArchive: trips,
  };
}

describe("merging trip archives", () => {
  it("keeps the five newest, one per id, and names the trips that do not fit", () => {
    const merge = mergeShoppingTripArchives(archive(10, 8, 6, 4), archive(9, 8, 7, 5));
    expect(merge.kept.map((row) => `${row.entry.id}:${row.source}`)).toEqual([
      "trip-10:device", "trip-9:backup", "trip-8:both", "trip-7:backup", "trip-6:device",
    ]);
    expect(merge.dropped.map((row) => `${row.entry.id}:${row.source}`)).toEqual(["trip-5:backup", "trip-4:device"]);
  });

  it("keeps the device copy when both hold the same trip id", () => {
    const merge = mergeShoppingTripArchives(
      { version: 1, entries: [trip(8, "Device milk")] },
      { version: 1, entries: [{ ...trip(8, "Backup milk"), completedAt: new Date(2026, 11, 9).toISOString() }] },
    );
    expect(merge.archive.entries).toHaveLength(1);
    expect(merge.archive.entries[0]!.added[0]!.title).toBe("Device milk");
  });

  it("writes the merged trips on restore and previews the same result", () => {
    const local = localWith(archive(10, 6, 4));
    const parsed = parseBackup(
      serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { shoppingTripArchive: archive(9, 8, 7) }),
      NOW,
    )!;
    const choices = { shoppingTripArchive: "merge" } as const;
    const plan = resolveBackupRestore(parsed, local, choices);
    expect(plan.merged).toEqual(["shoppingTripArchive"]);
    expect(plan.replaced).not.toContain("shoppingTripArchive");
    const write = plan.storageWrites.find((entry) => entry.key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)!;
    expect(parseShoppingTripArchive(write.value).entries.map((entry) => entry.id)).toEqual([
      "trip-10", "trip-9", "trip-8", "trip-7", "trip-6",
    ]);
    const section = buildBackupRestorePreview(parsed, { items: [], reset: emptyReset(NOW), sections: local }, choices)
      .sections.find((entry) => entry.id === "shoppingTripArchive")!;
    expect(section.groups.map((group) => [group.kind, group.count])).toEqual([["added", 3], ["removed", 1], ["changed", 0]]);
  });

  it("offers Merge for saved trips and digests only", () => {
    expect(restoreChoicesForSection("shoppingTripArchive")).toEqual(["replace", "merge", "keep"]);
    expect(restoreChoicesForSection("weekDigestArchive")).toEqual(["replace", "merge", "keep"]);
    expect(restoreChoicesForSection("weekPlan")).toEqual(["replace", "keep"]);
  });
});
