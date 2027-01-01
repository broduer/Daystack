import { describe, expect, it } from "vitest";
import { backupExportProblemText, backupExtrasFromLocal, readLocalBackupForExport } from "../lib/backup-restore";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "../lib/shopping-trip-archive";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { buildWeekDigest } from "../lib/week-digest";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY } from "../lib/week-digest-archive";

const NOW = new Date(2027, 0, 5, 12);
const live = {
  pantry: { itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() },
  reminderHistory: [],
  reviewMoveLog: [],
};
const trip = (id: string) => ({
  id, completedAt: NOW.toISOString(), count: 1, totalQuantity: 1,
  added: [{ itemId: "milk", title: "Milk", unit: null, quantityAdded: 1 }], clearedExtras: [],
});
const digest = (id: string) => ({ id, savedAt: NOW.toISOString(), digest: buildWeekDigest([], [], NOW) });
const file = (entries: unknown[]) => JSON.stringify({ version: 1, entries });

function exportWith(values: Record<string, string>) {
  const { sections, problems } = readLocalBackupForExport((key) => values[key] ?? null, live);
  const parsed = parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, backupExtrasFromLocal(sections)), NOW);
  expect(parsed).not.toBeNull();
  return { parsed: parsed!, problems };
}

describe("exporting around damaged saved archives", () => {
  it("reports nothing when archives are empty or whole", () => {
    expect(exportWith({}).problems).toEqual([]);
    const whole = exportWith({
      [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: file([trip("a"), trip("b")]),
      [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: file([digest("d")]),
    });
    expect(whole.problems).toEqual([]);
    expect(whole.parsed.shoppingTripArchive?.entries).toHaveLength(2);
    expect(whole.parsed.weekDigestArchive?.entries).toHaveLength(1);
  });

  it("keeps readable rows and counts the damaged ones in both archives", () => {
    const { parsed, problems } = exportWith({
      [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: file([trip("a"), { ...trip("b"), count: 9 }, trip("c")]),
      [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: file([digest("d"), { id: "broken" }]),
    });
    expect(parsed.shoppingTripArchive?.entries.map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(parsed.weekDigestArchive?.entries.map((entry) => entry.id)).toEqual(["d"]);
    expect(problems.map(backupExportProblemText)).toEqual([
      "1 saved shopping trip could not be read and is not in the file. The other 2 are.",
      "1 saved week digest could not be read and is not in the file. The other 1 is.",
    ]);
  });

  it("leaves an unreadable archive out, so a restore keeps the copy on the device", () => {
    for (const raw of ["not json", "null", "[]", JSON.stringify({ version: 2, entries: [] }), JSON.stringify({ version: 1 })]) {
      const { parsed, problems } = exportWith({ [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: raw, [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: raw });
      expect(parsed.shoppingTripArchive).toBeNull();
      expect(parsed.weekDigestArchive).toBeNull();
      expect(problems.map((problem) => problem.missing)).toEqual([null, null]);
    }
    const allBad = exportWith({ [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: file([{}, {}]) });
    expect(allBad.parsed.shoppingTripArchive).toBeNull();
    expect(allBad.problems.map(backupExportProblemText)).toEqual(["2 saved shopping trips could not be read and are not in the file."]);
  });

  it("still exports when the browser refuses to read one archive", () => {
    const { sections, problems } = readLocalBackupForExport((key) => {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return null;
    }, live);
    expect(sections.weekDigestArchive).toBeUndefined();
    expect(problems).toEqual([{ id: "weekDigestArchive", readable: 0, missing: null }]);
  });
});
