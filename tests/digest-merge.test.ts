import { describe, expect, it } from "vitest";
import { resolveBackupRestore, readLocalBackupState } from "../lib/backup-restore";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { buildWeekDigest } from "../lib/week-digest";
import {
  WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
  mergeWeekDigestArchives,
  parseWeekDigestArchive,
  type WeekDigestArchive,
  type WeekDigestArchiveEntry,
} from "../lib/week-digest-archive";

const NOW = new Date(2027, 0, 20, 12);

/** A digest for the week `weeksAgo`, saved `hour` o'clock that day. */
function digest(weeksAgo: number, id = `d-${weeksAgo}`, hour = 9): WeekDigestArchiveEntry {
  const at = new Date(2027, 0, 20 - weeksAgo * 7, hour);
  return { id, savedAt: at.toISOString(), digest: buildWeekDigest([], [], at) };
}
const archive = (...entries: WeekDigestArchiveEntry[]): WeekDigestArchive => ({ version: 1, entries });

describe("merging saved week digests", () => {
  it("keeps the four newest weeks and names the ones that do not fit", () => {
    const merge = mergeWeekDigestArchives(archive(digest(0), digest(2), digest(4)), archive(digest(1), digest(3), digest(5)));
    expect(merge.kept.map((row) => `${row.entry.id}:${row.source}`)).toEqual(["d-0:device", "d-1:backup", "d-2:device", "d-3:backup"]);
    expect(merge.dropped.map((row) => `${row.entry.id}:${row.source}`)).toEqual(["d-4:device", "d-5:backup"]);
  });

  it("keeps one digest per week, using the newest copy and the device copy on a tie", () => {
    const newerBackup = mergeWeekDigestArchives(archive(digest(1, "device", 9)), archive(digest(1, "backup", 15)));
    expect(newerBackup.kept).toMatchObject([{ entry: { id: "backup" }, source: "both", copy: "backup" }]);
    const newerDevice = mergeWeekDigestArchives(archive(digest(1, "device", 15)), archive(digest(1, "backup", 9)));
    expect(newerDevice.kept).toMatchObject([{ entry: { id: "device" }, source: "both", copy: "device" }]);
    const tie = mergeWeekDigestArchives(archive(digest(1, "device")), archive(digest(1, "backup")));
    expect(tie.kept).toMatchObject([{ entry: { id: "device" }, copy: "device" }]);
    const same = mergeWeekDigestArchives(archive(digest(1)), archive(digest(1)));
    expect(same.kept).toHaveLength(1);
    expect(same.kept[0]!.copy).toBeUndefined();
  });

  it("writes the merged digests on restore", () => {
    const local = {
      ...readLocalBackupState(() => null, {
        pantry: { itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() },
        reminderHistory: [], reviewMoveLog: [],
      }),
      weekDigestArchive: archive(digest(0)),
    };
    const parsed = parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { weekDigestArchive: archive(digest(1)) }), NOW)!;
    const plan = resolveBackupRestore(parsed, local, { weekDigestArchive: "merge" });
    expect(plan.merged).toEqual(["weekDigestArchive"]);
    const write = plan.storageWrites.find((entry) => entry.key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY)!;
    expect(parseWeekDigestArchive(write.value).entries.map((entry) => entry.id)).toEqual(["d-0", "d-1"]);
  });
});
