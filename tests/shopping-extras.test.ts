import { describe, expect, it } from "vitest";
import { addDays, toDateInputValue } from "../lib/dates";
import { keptUndoSlot } from "../lib/kept-action-slots";
import { emptyRestockState, normalizeRestockState, shoppingListText, type ShoppingItem } from "../lib/pantry";
import { backupSectionSummaries, resolveBackupRestore, type LocalBackupState } from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { shoppingTripKeptUndoCopyMeta } from "../lib/kept-undo-catalog";
import {
  completeShoppingTrip,
  undoBulkPantryChanges,
  undoShoppingTrip,
  type PantryDataState,
} from "../lib/pantry-actions";
import { buildPantryOffer, buildShoppingRows } from "../lib/shopping";
import { emptyShoppingState } from "../lib/shopping";
import {
  SHOPPING_EXTRA_LIMIT,
  addShoppingExtra,
  emptyShoppingExtras,
  normalizeShoppingExtras,
  parseShoppingExtras,
  removeShoppingExtra,
  restoreShoppingExtra,
  serializeShoppingExtras,
  validateShoppingExtraInput,
} from "../lib/shopping-extras";
import {
  evaluateShoppingTripDraft,
  shoppingTripSummaryLine,
  tripDraftDefaults,
  type ShoppingTripDraft,
} from "../lib/shopping-trip";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const TODAY = "2026-12-23";
const EXTRA = {
  id: "extra-soap",
  title: "Dish soap",
  quantity: 1,
  unit: null,
  createdAt: NOW.toISOString(),
};

function makeIds(prefix = "extra") {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

function dataWithExtras(overrides: Partial<PantryDataState> = {}): PantryDataState {
  const milk = makeScenarioItem(NOW, {
    id: "milk",
    title: "Milk",
    quantity: 1,
    lowStockThreshold: 2,
    unit: "L",
  });
  return {
    items: [milk],
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
    ...overrides,
  };
}

describe("manual shopping extras", () => {
  it("validates add form fields and normalizes stored extras", () => {
    expect(validateShoppingExtraInput({ title: " Dish soap " })).toEqual({
      ok: true,
      title: "Dish soap",
      quantity: 1,
      unit: null,
    });
    expect(validateShoppingExtraInput({ title: "Coffee", quantity: "2.5", unit: "bag" })).toEqual({
      ok: true,
      title: "Coffee",
      quantity: 2.5,
      unit: "bag",
    });
    expect(validateShoppingExtraInput({ title: " " })).toEqual({
      ok: false,
      error: "Enter an item name.",
    });
    expect(validateShoppingExtraInput({ title: "Tea", quantity: "0" }).ok).toBe(false);
    expect(validateShoppingExtraInput({ title: "Tea", quantity: "abc" }).ok).toBe(false);
    expect(validateShoppingExtraInput({ title: "Tea", quantity: "1000" }).ok).toBe(false);
    expect(validateShoppingExtraInput({ title: "x".repeat(81) }).ok).toBe(false);

    const parsed = parseShoppingExtras(
      JSON.stringify({
        version: 1,
        extras: [{ ...EXTRA, title: "  Dish soap  ", quantity: 1.234 }, EXTRA],
      }),
    );
    expect(parsed.extras).toHaveLength(1);
    expect(parsed.extras[0]).toMatchObject({ id: "extra-soap", title: "Dish soap", quantity: 1.23 });
    expect(
      parseShoppingExtras(JSON.stringify({ version: 1, extras: [{ bad: true }] })).extras,
    ).toEqual([]);
    expect(parseShoppingExtras("{broken")).toEqual({ extras: [] });
    expect(parseShoppingExtras(JSON.stringify({ version: 2, extras: [] }))).toEqual({ extras: [] });
    expect(parseShoppingExtras(serializeShoppingExtras({ extras: [EXTRA] }))).toEqual({
      extras: [EXTRA],
    });
    expect(normalizeShoppingExtras({ extras: [] })).toEqual({ extras: [] });
  });

  it("adds, removes, restores, and caps extras while keeping Undo copies valid", () => {
    const add = addShoppingExtra(emptyShoppingExtras(), { title: "Dish soap" }, NOW, makeIds());
    expect(add).not.toBeNull();
    expect(add?.state.extras[0]).toMatchObject({ title: "Dish soap", quantity: 1, unit: null });
    const extra = add!.extra;

    const duplicate = addShoppingExtra(add!.state, { title: "Sponges" }, NOW, makeIds("second"));
    expect(duplicate?.state.extras).toHaveLength(2);
    const removed = removeShoppingExtra(duplicate!.state, extra.id);
    expect(removed?.index).toBe(0);
    expect(removed?.state.extras.map((entry) => entry.title)).toEqual(["Sponges"]);
    expect(removeShoppingExtra(removed!.state, extra.id)).toBeNull();

    const restored = restoreShoppingExtra(removed!.state, extra, removed!.index);
    expect(restored.extras.map((entry) => entry.title)).toEqual(["Dish soap", "Sponges"]);
    // Restoring the same id twice changes nothing.
    expect(restoreShoppingExtra(restored, extra, 0)).toEqual(restored);

    const full = {
      extras: Array.from({ length: SHOPPING_EXTRA_LIMIT }, (_, index) => ({
        ...EXTRA,
        id: `extra-${index}`,
        title: `Extra ${index}`,
      })),
    };
    expect(addShoppingExtra(full, { title: "One too many" }, NOW, makeIds())).toBeNull();
    expect(
      addShoppingExtra(normalizeShoppingExtras({ extras: [EXTRA] }), { title: " " }, NOW, makeIds()),
    ).toBeNull();

    const slot = keptUndoSlot("shoppingExtra");
    if (slot.kind !== "action") throw new Error("expected an action slot");
    const payload = { kind: "remove" as const, extra, index: 0 };
    const stateData = dataWithExtras({ shoppingExtras: removed!.state });
    const recorded = slot.buildRecord(payload, extra.title, NOW, stateData);
    expect(slot.copy(recorded)).toMatchObject({
      command: "Shopping extra “Dish soap”",
      failureTitle: "Could not undo shopping extra",
      failureChanged: "The shopping extra changed after the copy was made.",
    });
    const applied = slot.apply(stateData, payload, NOW);
    expect(typeof applied === "object" && applied !== null ? applied.shoppingExtras.extras.map((entry) => entry.title) : null).toEqual(["Dish soap", "Sponges"]);
    // A remove copy refuses once the extra id is back on the list.
    expect(slot.apply(duplicate!.state && dataWithExtras({ shoppingExtras: restored }), payload, NOW)).toBeNull();
    // An add copy is valid only while the extra still exists unchanged.
    const addPayload = { kind: "add" as const, extra, index: 0 };
    const removedAdd = slot.apply(dataWithExtras({ shoppingExtras: add!.state }), addPayload, NOW);
    expect(typeof removedAdd === "object" && removedAdd !== null ? removedAdd.shoppingExtras.extras : null).toEqual([]);
    expect(slot.apply(dataWithExtras(), addPayload, NOW)).toBeNull();
  });

  it("shows extras in the shopping list, text copy, and trip rows without a Pantry offer", () => {
    const data = dataWithExtras({ shoppingExtras: { extras: [EXTRA] } });
    const view = buildShoppingRows(
      data.items,
      NOW,
      data.restockState,
      data.shoppingState,
      data.shoppingExtras,
    );
    const manual = view.list.find((entry) => entry.key === "extra:extra-soap");
    expect(manual).toEqual({
      key: "extra:extra-soap",
      title: "Dish soap",
      quantity: 1,
      unit: null,
      group: "manual",
      reasons: ["Added by you"],
      extraId: "extra-soap",
    });
    expect(buildPantryOffer(manual!, data.items, NOW)).toBeNull();
    expect(view.offers).toEqual([]);
    expect(shoppingListText(view.list)).toContain("Added by you\n- Dish soap x1 (Added by you)");
  });

  it("exports extras in backups, summarizes the section, and keeps local extras from older files", () => {
    const raw = serializeBackup(
      { items: [makeScenarioItem(NOW)], reset: emptyReset(NOW) },
      NOW,
      { shoppingExtras: { extras: [EXTRA] } },
    );
    const parsed = parseBackup(raw, NOW);
    expect(parsed?.shoppingExtras).toEqual({ extras: [EXTRA] });
    const summary = backupSectionSummaries(parsed!).find((entry) => entry.id === "shoppingExtras");
    expect(summary).toMatchObject({
      label: "Shopping extras",
      count: 1,
      countLabel: "1 extra",
    });

    const local: LocalBackupState = {
      focusHistory: [],
      savedSearches: [],
      itemHistory: [],
      reminderHistory: [],
      restockState: emptyRestockState(),
      shoppingState: emptyShoppingState(),
      shoppingExtras: emptyShoppingExtras(),
      reviewMoveLog: [],
      focusGoalMinutes: 30,
      heatmapRange: 30,
      calendarReminderMinutes: 0,
      weekPlan: emptyPantryWeekPlan(),
      shoppingOrder: emptyShoppingOrder(),
    };
    const plan = resolveBackupRestore(parsed!, local, { shoppingExtras: "replace" });
    expect(plan.statuses.shoppingExtras).toBe("replaced");
    expect(plan.replaced).toContain("shoppingExtras");
    expect(plan.sections.shoppingExtras).toEqual({ extras: [EXTRA] });

    const rawWithout = JSON.parse(raw) as Record<string, unknown>;
    delete rawWithout.shoppingExtras;
    const older = parseBackup(JSON.stringify(rawWithout), NOW);
    expect(older).not.toBeNull();
    expect(older?.shoppingExtras).toBeNull();
    const keptPlan = resolveBackupRestore(older!, local, { shoppingExtras: "replace" });
    expect(keptPlan.statuses.shoppingExtras).toBe("absent");
    expect(keptPlan.sections.shoppingExtras).toBe(local.shoppingExtras);
    // White-box guard for the restock type import used by the local fixture above.
    expect(normalizeRestockState(emptyRestockState())).toEqual(emptyRestockState());
  });

  it("ticks extras in trip mode, clears them on complete, and Undo brings them back", () => {
    const data = dataWithExtras({ shoppingExtras: { extras: [EXTRA] } });
    const milkRow: ShoppingItem = {
      key: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      group: "low",
      reasons: ["Low stock"],
    };
    const extraRow: ShoppingItem = {
      key: "extra:extra-soap",
      title: "Dish soap",
      quantity: 1,
      unit: null,
      group: "manual",
      reasons: ["Added by you"],
      extraId: "extra-soap",
    };
    const draft: ShoppingTripDraft = {
      active: true,
      rows: {
        // A manual extra needs no expiry validation.
        [extraRow.key]: { quantity: "2", newExpiry: "" },
      },
    };
    expect(tripDraftDefaults(extraRow, NOW)).toEqual({
      quantity: "1",
      newExpiry: toDateInputValue(addDays(NOW, 7)),
    });
    const onlyExtra = evaluateShoppingTripDraft(draft, [milkRow, extraRow], TODAY);
    expect(onlyExtra.ready).toBe(true);
    expect(onlyExtra.hasInvalidExpiry).toBe(false);
    expect(onlyExtra.hasInvalidQuantity).toBe(false);
    expect(onlyExtra.count).toBe(1);
    expect(onlyExtra.totalQuantity).toBe(2);

    const extraOnlyTrip = completeShoppingTrip(
      data,
      onlyExtra.selections,
      NOW,
      makeIds("trip"),
    );
    expect(extraOnlyTrip).not.toBeNull();
    expect(extraOnlyTrip?.data.shoppingExtras.extras).toEqual([]);
    expect(extraOnlyTrip?.data.items[0].quantity).toBe(1);
    expect(extraOnlyTrip?.result.count).toBe(1);
    expect(extraOnlyTrip?.result.totalQuantity).toBe(2);
    expect(extraOnlyTrip?.result.added).toEqual([]);
    expect(extraOnlyTrip?.result.extrasRemoved).toEqual([EXTRA]);
    expect(shoppingTripSummaryLine(extraOnlyTrip!.result)).toBe(
      "Shopping trip cleared 1 extra · 2 items total.",
    );
    const extraCopy = shoppingTripKeptUndoCopyMeta({ summary: extraOnlyTrip!.result });
    expect(extraCopy.command).toBe("Shopping trip (1 extra)");
    expect(extraCopy.notice.message).toBe(
      "Shopping trip (1 extra) is kept for Undo for 24 hours.",
    );
    expect(extraCopy.failureChanged).toBe("Shopping extras changed after this trip.");
    const extraUndo = undoShoppingTrip(extraOnlyTrip!.data, extraOnlyTrip!.result.undo);
    expect(extraUndo.restored).toBe(true);
    expect(extraUndo.data.shoppingExtras.extras).toEqual([EXTRA]);

    // A mixed trip adds the Pantry row and clears the extra in one summary.
    const mixedDraft: ShoppingTripDraft = {
      active: true,
      rows: {
        milk: { quantity: "2", newExpiry: "2027-01-05" },
        [extraRow.key]: { quantity: "2", newExpiry: "" },
      },
    };
    const mixed = evaluateShoppingTripDraft(mixedDraft, [milkRow, extraRow], TODAY);
    expect(mixed.ready).toBe(true);
    expect(mixed.totalQuantity).toBe(4);
    const outcome = completeShoppingTrip(data, mixed.selections, NOW, makeIds("mixed"));
    expect(outcome).not.toBeNull();
    expect(outcome?.data.shoppingExtras.extras).toEqual([]);
    expect(outcome?.data.items[0].quantity).toBe(3);
    expect(outcome?.result.count).toBe(2);
    expect(outcome?.result.added).toHaveLength(1);
    expect(outcome?.result.extrasRemoved).toEqual([EXTRA]);
    expect(shoppingTripSummaryLine(outcome!.result)).toBe(
      "Shopping trip added 1 row to Pantry, cleared 1 extra · 4 items total.",
    );
    const mixedCopy = shoppingTripKeptUndoCopyMeta({ summary: outcome!.result });
    expect(mixedCopy.command).toBe("Shopping trip (1 row, 1 extra)");
    expect(mixedCopy.failureChanged).toBe("Pantry stock changed after this trip.");

    // Undo refuses when the extra list changed after the trip.
    const changedExtras = {
      ...outcome!.data,
      shoppingExtras: {
        extras: [
          EXTRA,
          { ...EXTRA, id: "extra-later", title: "Bin bags" },
        ],
      },
    };
    expect(undoShoppingTrip(changedExtras, outcome!.result.undo).restored).toBe(false);
    const undone = undoShoppingTrip(outcome!.data, outcome!.result.undo);
    expect(undone.restored).toBe(true);
    expect(undone.data.shoppingExtras.extras).toEqual([EXTRA]);
    expect(undone.data.items[0].quantity).toBe(1);
  });

  it("keeps bulk undo helpers compatible with Pantry slices", () => {
    const data = dataWithExtras();
    const next = {
      ...data,
      items: [{ ...data.items[0], quantity: 4 }],
    };
    const undone = undoBulkPantryChanges(next, [
      {
        id: "milk",
        title: "Milk",
        before: { quantity: 1, expiresAt: data.items[0].expiresAt ?? null },
        after: { quantity: 4, expiresAt: data.items[0].expiresAt ?? null },
      },
    ]);
    expect(undone.items[0].quantity).toBe(1);
  });
});
