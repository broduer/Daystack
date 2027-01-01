import { describe, expect, it } from "vitest";
import { addDays } from "../lib/dates";
import { keptUndoSlot } from "../lib/kept-action-slots";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  SHOPPING_TRIP_ARCHIVE_CLEAR_UNDO_STORAGE_KEY,
  SHOPPING_TRIP_ARCHIVE_LIMIT,
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  addShoppingTripToArchive,
  createShoppingTripArchiveClearUndoRecord,
  createShoppingTripArchiveEntry,
  emptyShoppingTripArchive,
  isShoppingTripArchiveClearUndoActive,
  normalizeShoppingTripArchive,
  parseShoppingTripArchive,
  parseShoppingTripArchiveClearUndo,
  removeShoppingTripFromArchive,
  restoreShoppingTripArchive,
  serializeShoppingTripArchive,
  serializeShoppingTripArchiveClearUndo,
  shoppingTripArchiveClearUndoStore,
  shoppingTripArchiveEntryLine,
  shoppingTripArchiveRowAmount,
  type ShoppingTripArchiveEntry,
} from "../lib/shopping-trip-archive";

const NOW = new Date(2026, 11, 29, 9, 0, 0);

function completed(overrides: Partial<Parameters<typeof createShoppingTripArchiveEntry>[0]> = {}) {
  return {
    count: 2,
    totalQuantity: 3,
    added: [
      { itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 },
      { itemId: "pasta", title: "Pasta", unit: "box", quantityAdded: 1 },
    ],
    extrasRemoved: [
      { id: "extra-1", title: "Dish soap", quantity: 2, unit: "pack", createdAt: NOW.toISOString() },
    ],
    ...overrides,
  } as Parameters<typeof createShoppingTripArchiveEntry>[0];
}

function entry(id: string, daysAgo: number, overrides: Partial<ShoppingTripArchiveEntry> = {}) {
  return {
    id,
    completedAt: addDays(NOW, -daysAgo).toISOString(),
    count: 1,
    totalQuantity: 1,
    added: [{ itemId: `item-${id}`, title: `Item ${id}`, unit: "box", quantityAdded: 1 }],
    clearedExtras: [],
    ...overrides,
  };
}

describe("shopping trip archive", () => {
  it("stores the completion date, added rows, cleared extras, and edited total", () => {
    const trip = createShoppingTripArchiveEntry(completed(), NOW.toISOString(), "trip-1");
    expect(trip).toEqual({
      id: "trip-1",
      completedAt: NOW.toISOString(),
      count: 2,
      totalQuantity: 3,
      added: [
        { itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 },
        { itemId: "pasta", title: "Pasta", unit: "box", quantityAdded: 1 },
      ],
      clearedExtras: ["Dish soap"],
    });
    expect(JSON.parse(JSON.stringify(trip))).toEqual(trip);
    expect(shoppingTripArchiveRowAmount(trip.added[0])).toBe("+2 cartons");
    expect(shoppingTripArchiveRowAmount(trip.added[1])).toBe("+1 box");
    expect(shoppingTripArchiveEntryLine(trip)).toBe("2 rows added · 1 extra cleared");
    expect(shoppingTripArchiveEntryLine(entry("only-extra", 0, { added: [], count: 1, clearedExtras: ["Soap"] }))).toBe(
      "1 extra cleared",
    );
  });

  it("keeps the five newest completed trips and replaces an entry with the same id", () => {
    let archive = emptyShoppingTripArchive();
    for (let index = 1; index <= 6; index += 1) {
      archive = addShoppingTripToArchive(archive, entry(`trip-${index}`, 10 - index));
    }
    expect(archive.entries.map((item) => item.id)).toEqual([
      "trip-6",
      "trip-5",
      "trip-4",
      "trip-3",
      "trip-2",
    ]);
    expect(archive.entries).toHaveLength(SHOPPING_TRIP_ARCHIVE_LIMIT);
    expect(archive.entries.some((item) => item.id === "trip-1")).toBe(false);

    const replaced = addShoppingTripToArchive(archive, entry("trip-3", 0, { totalQuantity: 9 }));
    expect(replaced.entries).toHaveLength(5);
    expect(replaced.entries.find((item) => item.id === "trip-3")?.totalQuantity).toBe(9);
    expect(replaced.entries.filter((item) => item.id === "trip-3")).toHaveLength(1);
    expect(replaced.entries[0]?.id).toBe("trip-3");
  });

  it("sorts stored entries newest first, drops broken rows, and caps at five", () => {
    const rows = [
      entry("old", 5),
      entry("newest", 0),
      { ...entry("broken-count", 1), count: 9 },
      entry("middle", 2),
      entry("second", 1),
      entry("fourth", 3),
      entry("fifth", 4),
      { ...entry("bad-quantity", 1), totalQuantity: -2 },
      { ...entry("bad-date", 1), completedAt: "not-a-date" },
    ];
    const normalized = normalizeShoppingTripArchive({ version: 1, entries: rows });
    expect(normalized.entries.map((item) => item.id)).toEqual([
      "newest",
      "second",
      "middle",
      "fourth",
      "fifth",
    ]);
    expect(normalizeShoppingTripArchive({ version: 2, entries: [] })).toEqual(emptyShoppingTripArchive());
    expect(normalizeShoppingTripArchive("nope")).toEqual(emptyShoppingTripArchive());
    expect(parseShoppingTripArchive("not json")).toEqual(emptyShoppingTripArchive());
    expect(parseShoppingTripArchive(null)).toEqual(emptyShoppingTripArchive());
    expect(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY).toBe("daystack:shopping-trip-archive:v1");
  });

  it("round-trips through serialized browser storage and drops bad rows", () => {
    const archive = { version: 1 as const, entries: [entry("trip-2", 0), entry("trip-1", 2)] };
    expect(parseShoppingTripArchive(serializeShoppingTripArchive(archive))).toEqual(archive);

    const mixed = JSON.stringify({
      version: 1,
      entries: [entry("trip-1", 1), { id: "bad", count: 2 }, entry("trip-2", 0)],
    });
    expect(parseShoppingTripArchive(mixed).entries.map((item) => item.id)).toEqual([
      "trip-2",
      "trip-1",
    ]);
  });

  it("restores cleared trips under newer live trips and keeps five newest", () => {
    const live = [entry("live-new", 0), entry("live-old", 1)];
    const cleared = [entry("live-old", 1, { totalQuantity: 5 }), entry("cleared-1", 2), entry("cleared-2", 3), entry("cleared-3", 4)];
    const merged = restoreShoppingTripArchive(live, cleared);
    expect(merged.entries.map((item) => item.id)).toEqual([
      "live-new",
      "live-old",
      "cleared-1",
      "cleared-2",
      "cleared-3",
    ]);
    // A live trip wins over a cleared copy with the same id.
    expect(merged.entries.find((item) => item.id === "live-old")?.totalQuantity).toBe(1);
  });

  it("removes the archived trip that matches an undone completion time", () => {
    const archive = { version: 1 as const, entries: [entry("trip-2", 0), entry("trip-1", 2)] };
    const removed = removeShoppingTripFromArchive(archive, archive.entries[0]!.completedAt);
    expect(removed.entries.map((item) => item.id)).toEqual(["trip-1"]);
    expect(removeShoppingTripFromArchive(removed, "2020-01-01T00:00:00.000Z")).toEqual(removed);
  });

  it("keeps one clear Undo copy with 24-hour expiry and clear wording", () => {
    expect(SHOPPING_TRIP_ARCHIVE_CLEAR_UNDO_STORAGE_KEY).toBe("daystack:shopping-trip-archive-undo:v1");
    expect(KEPT_UNDO_KEYS.shoppingTripArchive).toBe(SHOPPING_TRIP_ARCHIVE_CLEAR_UNDO_STORAGE_KEY);

    const trips = [entry("trip-2", 0), entry("trip-1", 2)];
    const record = createShoppingTripArchiveClearUndoRecord(trips, NOW);
    const raw = serializeShoppingTripArchiveClearUndo(record);
    expect(parseShoppingTripArchiveClearUndo(raw, new Date(NOW.getTime() + 60_000))).toEqual(record);
    expect(parseShoppingTripArchiveClearUndo(raw, addDays(NOW, 1))).toBeNull();
    expect(isShoppingTripArchiveClearUndoActive(record, addDays(NOW, 0.5))).toBe(true);
    expect(isShoppingTripArchiveClearUndoActive(record, addDays(NOW, 1))).toBe(false);
    expect(shoppingTripArchiveClearUndoStore.serialize(record)).toBe(raw);

    const slot = keptUndoSlot("shoppingTripArchive");
    if (slot.kind !== "clear") throw new Error("Expected a clear slot");
    expect(slot.copyForCount(2)).toMatchObject({
      command: "Clear shopping trip archive (2 trips)",
      notice: {
        message: "2 cleared trips are kept for Undo for 24 hours.",
        actionLabel: "Undo clear",
      },
      success: {
        title: "Trip archive restored",
        description: "2 trips are back. Newer trips stay too.",
      },
      failureTitle: "Could not undo clear",
      failureChanged:
        "Shopping trip archive changed while Undo was running, or newer trips fill the five saved places.",
    });
    expect(slot.copyForCount(1).success.description).toBe("1 trip is back. Newer trips stay too.");
    expect(slot.recovery(record)).toEqual({
      label: "Shopping trip archive clear",
      restores: "2 cleared trips in the shopping trip archive",
    });
  });
});
