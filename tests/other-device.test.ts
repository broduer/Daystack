// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { newestFromOtherDevices, parseBackupFilename, parseBackupHeader, type SavedBackupFile } from "../lib/backup-folder-files";
import { buildRecoveredRestore } from "../lib/broken-backup";
import { deletedCardMark } from "../lib/deleted-cards";
import { DEVICE_ID_STORAGE_KEY, getDeviceId } from "../lib/device-id";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import { readLocalBackupState } from "../lib/backup-restore";
import { buildOtherDeviceRestore, isOtherDevicePlanEmpty, leftOutText, otherDevicePickLines, otherDeviceSummary, planOtherDevice } from "../lib/other-device";
import { planOriginalFileRestore, readOriginalFile } from "../lib/original-data-file";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyReset, parseBackup, serializeBackup, type BackupExtras } from "../lib/storage";
import type { ItemHistoryEntry } from "../lib/item-history";
import type { Item } from "../lib/types";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2027, 0, 2, 9);
const card = (id: string, title: string, more: Partial<Item> = {}) => makeScenarioItem(NOW, { id, title, ...more });
const history = (id: string, itemId: string, kind: ItemHistoryEntry["kind"], changedAt = NOW): ItemHistoryEntry => ({
  id, itemId, itemTitle: itemId, changedAt: changedAt.toISOString(), kind, quantityAdded: 0, quantityBefore: 1, quantityAfter: 0, unit: null, expiryBefore: null, expiryAfter: null,
});
const emptyPantry = () => ({ itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() });
const focus = (id: string, minute: number) => ({ id, itemId: "x", itemTitle: "X", minutes: 15, finishedAt: new Date(2027, 0, 1, 0, minute).toISOString() });

function local(items: Item[], more: Partial<BackupPreviewLocal["sections"]> = {}): BackupPreviewLocal {
  return { items, reset: emptyReset(NOW), sections: { ...readLocalBackupState(() => null, { pantry: emptyPantry(), reminderHistory: [], reviewMoveLog: [] }), ...more } };
}
const fileFrom = (items: Item[], extras: BackupExtras = {}) => serializeBackup({ items, reset: emptyReset(NOW) }, NOW, { device: "bbbbbbbbbbbb", ...extras });

describe("the device mark", () => {
  it("is in the file header and does not change how the file loads", () => {
    const text = fileFrom([card("a", "Milk")]);
    expect(parseBackupHeader(text.slice(0, 400))).toEqual({ savedAt: NOW.toISOString(), device: "bbbbbbbbbbbb" });
    expect(parseBackup(text, NOW)).toEqual(parseBackup(fileFrom([card("a", "Milk")], { device: null }), NOW));
    expect(parseBackupHeader(fileFrom([], { device: null }))?.device).toBeNull();
    for (const bad of ["", "{}", '{"version":6,"exportedAt":"never"}', "[1]"]) expect(parseBackupHeader(bad)).toBeNull();
  });

  it("stays the same on one device", () => {
    window.localStorage.clear();
    const id = getDeviceId();
    expect(id).toMatch(/^[a-z0-9]{8,40}$/);
    expect(getDeviceId()).toBe(id);
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, "no good!");
    expect(getDeviceId()).toMatch(/^[a-z0-9]{8,40}$/);
  });

  it("finds the newest daily file of each other device", () => {
    const make = (name: string, device: string | null, mine: boolean | null): SavedBackupFile => {
      const { kind, day } = parseBackupFilename(name)!;
      return { name, kind, day, device, mine, savedAt: `${day}T12:00:00.000Z`, size: 1, lastModified: 1, recognized: true };
    };
    const files = [
      make("daystack-auto-2027-01-02.json", "me", true),
      make("daystack-auto-2027-01-01.json", "phone", false),
      make("daystack-auto-2026-12-31.json", "phone", false),
      make("daystack-auto-2026-12-30.json", "tablet", false),
      make("daystack-auto-2027-01-03.json", null, null),
    ];
    expect(newestFromOtherDevices(files).map((file) => file.name)).toEqual(["daystack-auto-2027-01-01.json", "daystack-auto-2026-12-30.json"]);
  });
});

describe("adding what is missing from another device", () => {
  it("adds only missing rows, keeps this device's copy, and says what it added", () => {
    const here = local([card("a", "Milk here")], { focusHistory: [focus("f1", 1)] });
    const plan = planOtherDevice(fileFrom([card("a", "Milk there"), card("b", "Soup")], { focusHistory: [focus("f1", 1), focus("f2", 2)], focusGoalMinutes: 90 }), here, NOW)!;
    expect(otherDeviceSummary(plan.recovered, plan.chosen, here)).toEqual(["Cards: 1 added (Soup)", "Focus history: 1 added"]);
    const { parsed, choices } = buildRecoveredRestore(plan.recovered, plan.chosen, here);
    expect(parsed.items.map((item) => item.title)).toEqual(["Milk here", "Soup"]);
    expect(parsed.focusHistory?.map((entry) => entry.id).sort()).toEqual(["f1", "f2"]);
    expect(choices).toEqual({ focusHistory: "replace" });
    expect(otherDeviceSummary(plan.recovered, new Set(["focusHistory"]), here)).toEqual(["Focus history: 1 added"]);
  });

  it("has nothing to add when both devices match, and refuses text that is not a backup", () => {
    const items = [card("a", "Milk")];
    expect(planOtherDevice(fileFrom(items), local(items), NOW)?.recovered.sections).toEqual([]);
    expect(planOtherDevice("hello", local(items), NOW)).toBeNull();
  });

  it("leaves out sample cards, cards deleted here, and cards that are already open here", () => {
    const here = local([card("rent-1", "Rent", { repeatCycle: "monthly" }), card("m1", "Milk")], {
      itemHistory: [history("h1", "gone", "deleted"), history("h2", "back", "deleted", new Date(2026, 0, 1)), history("h3", "back", "added")],
    });
    const plan = planOtherDevice(fileFrom([
      card("rent-2", "Rent", { repeatCycle: "monthly", dueAt: new Date(2027, 1, 1).toISOString() }),
      card("m2", " milk "),
      card("gone", "Old yogurt"),
      card("back", "Rice"),
      card("demo", "Sample", { source: "demo" }),
      card("m3", "Milk", { quantity: 7 }),
    ]), here, NOW)!;
    expect(otherDeviceSummary(plan.recovered, plan.chosen, here)).toEqual(["Cards: 2 added (Rice, Milk)"]);
    expect(leftOutText(plan)).toBe("1 card was left out because you deleted it here. 2 cards were left out because the same card is already open here.");
  });

  it("reads what it can from a file that is still copying", () => {
    const text = fileFrom([card("a", "Milk"), card("b", "Soup")]);
    const here = local([]);
    const plan = planOtherDevice(text.slice(0, text.indexOf('"Soup"')), here, NOW)!;
    expect(otherDeviceSummary(plan.recovered, plan.chosen, here)).toEqual(["Cards: 1 added (Milk)"]);
  });

  it("never pushes this device's rows out of a full list", () => {
    const full = Array.from({ length: 100 }, (_, index) => history(`here-${index}`, "x", "used", new Date(2026, 0, 1, 0, index)));
    const newer = Array.from({ length: 5 }, (_, index) => history(`there-${index}`, "x", "used"));
    const text = JSON.stringify({ version: 1, entries: newer });
    const here = local([], { itemHistory: full });
    expect(planOtherDevice(fileFrom([], { itemHistory: newer }), here, NOW)?.recovered.sections).toEqual([]);
    const plan = planOriginalFileRestore(readOriginalFile(text, "daystack-itemHistory-original")!, here);
    expect(plan).toMatchObject({ added: 0, noRoom: 5 });
    expect(new Set(plan.parsed.itemHistory!.map((entry) => entry.id))).toEqual(new Set(full.map((entry) => entry.id)));
    const roomy = planOriginalFileRestore(readOriginalFile(text, "daystack-itemHistory-original")!, local([], { itemHistory: full.slice(0, 98) }));
    expect(roomy).toMatchObject({ added: 2, noRoom: 3 });
    expect(roomy.parsed.itemHistory).toHaveLength(100);
  });
});

describe("cards that differ between devices", () => {
  const build = (plan: NonNullable<ReturnType<typeof planOtherDevice>>) => buildRecoveredRestore(plan.recovered, plan.chosen, plan.local).parsed.items;

  it("shows both versions and keeps the one that is picked", () => {
    const here = local([card("a", "Rent", { category: "Money", amount: 900 }), card("b", "Milk")]);
    const file = fileFrom([card("a", "Rent", { category: "Money", amount: 950, locationHint: "Bank" }), card("b", "Milk")]);
    const plan = planOtherDevice(file, here, NOW)!;
    expect(plan.differences).toHaveLength(1);
    expect(plan.differences[0]!.details).toEqual([
      { label: "Amount", here: "$900", there: "$950" },
      { label: "Place", here: "Fridge", there: "Bank" },
    ]);
    // Nothing picked: this device's version stays.
    expect(build(plan).map((item) => item.amount)).toEqual(here.items.map((item) => item.amount));
    const picked = planOtherDevice(file, here, NOW, { useTheirs: new Set(["a"]) })!;
    expect(build(picked)[0]).toMatchObject({ id: "a", amount: 950, locationHint: "Bank" });
    expect(build(picked)[1]).toEqual(here.items[1]);
    expect(here.items[0]!.amount).toBe(900);
  });

  it("has nothing to choose when only one device has the card", () => {
    const plan = planOtherDevice(fileFrom([card("there", "Soup")]), local([card("here", "Milk")]), NOW)!;
    expect(plan.differences).toEqual([]);
    expect(build(plan).map((item) => item.title)).toEqual(["Milk", "Soup"]);
  });

  it("treats a tie as the same card", () => {
    const at = (hour: number) => new Date(2027, 0, 1, hour).toISOString();
    const here = local([
      card("a", "Milk"),
      card("b", "Bill", { status: "done", completedAt: at(8) }),
      card("c", "Call", { status: "open" }),
    ]);
    const plan = planOtherDevice(fileFrom([
      card("a", "Milk"),
      // Finished on both devices at different times, and a snooze that is already over.
      card("b", "Bill", { status: "done", completedAt: at(9) }),
      card("c", "Call", { status: "snoozed", snoozedUntil: at(10) }),
    ]), here, NOW)!;
    expect(plan.differences).toEqual([]);
    expect(plan.recovered.sections).toEqual([]);
  });

  it("ignores a pick for a card that is not different", () => {
    const here = local([card("a", "Milk")]);
    const plan = planOtherDevice(fileFrom([card("a", "Milk")]), here, NOW, { useTheirs: new Set(["a", "nope"]) })!;
    expect(plan.local.items).toBe(here.items);
  });

  it("adds the next copy of a repeat card only when its finished version is picked", () => {
    const rent = card("r1", "Rent", { repeatCycle: "monthly" });
    const file = fileFrom([{ ...rent, status: "done", completedAt: NOW.toISOString() }, card("r2", "Rent", { repeatCycle: "monthly", dueAt: new Date(2027, 1, 1).toISOString() })]);
    expect(build(planOtherDevice(file, local([rent]), NOW)!).map((item) => item.id)).toEqual(["r1"]);
    expect(build(planOtherDevice(file, local([rent]), NOW, { useTheirs: new Set(["r1"]) })!).map((item) => [item.id, item.status])).toEqual([["r1", "done"], ["r2", "open"]]);
  });

  it("never brings back a card of any type that was deleted here", () => {
    const plan = planOtherDevice(fileFrom([card("bill", "Water", { category: "Money" })]), local([]), NOW, { deleted: [deletedCardMark("bill")] })!;
    expect(plan.recovered.sections).toEqual([]);
    expect(plan.deletedHere).toBe(1);
  });
});

describe("cards the other device finished or deleted", () => {
  const done = { status: "done" as const, completedAt: NOW.toISOString() };
  const gone = (...ids: string[]) => ids.map(deletedCardMark);

  it("lists them and changes nothing until they are picked", () => {
    const device = local([card("a", "Milk"), card("b", "Bread"), card("c", "Soup")]);
    const plan = planOtherDevice(fileFrom([card("a", "Milk", done), card("c", "Soup")]), device, NOW, { deletedByOther: gone("b", "x") })!;
    expect(plan.finished.map((entry) => entry.id)).toEqual(["a"]);
    expect(plan.differences).toEqual([]);
    expect(plan.deletedThere.map((item) => item.id)).toEqual(["b"]);
    expect(isOtherDevicePlanEmpty(plan)).toBe(false);
    expect(buildOtherDeviceRestore(plan, plan.chosen).parsed.items).toEqual(device.items);
    expect(otherDevicePickLines(plan, new Set(), "Phone")).toEqual([]);
  });

  it("does the same here when they are picked", () => {
    const device = local([card("a", "Milk"), card("b", "Bread"), card("c", "Soup")]);
    const theirs = new Set(["a"]);
    const plan = planOtherDevice(fileFrom([card("a", "Milk", done), card("c", "Soup")]), device, NOW, { deletedByOther: gone("b"), useTheirs: theirs, deleteHere: new Set(["b"]) })!;
    expect(buildOtherDeviceRestore(plan, plan.chosen).parsed.items.map((item) => [item.id, item.status])).toEqual([["a", "done"], ["c", "open"]]);
    expect(otherDevicePickLines(plan, theirs, "Phone")).toEqual(["Finished here too: Milk", "Deleted here too: Bread"]);
  });

  it("only deletes cards that the other device deleted", () => {
    const device = local([card("a", "Milk"), card("b", "Bread"), card("d", "Demo", { source: "demo" })]);
    const plan = planOtherDevice(fileFrom([card("b", "Bread")]), device, NOW, { deletedByOther: gone("b", "d"), deleteHere: new Set(["a", "b", "d"]) })!;
    // Bread is back in the other file, so it is not deleted there any more.
    expect(plan.deletedThere).toEqual([]);
    expect(plan.local.items).toEqual(device.items);
  });

  it("does not list a card that is finished here and open there as finished", () => {
    const plan = planOtherDevice(fileFrom([card("a", "Milk")]), local([card("a", "Milk", done)]), NOW)!;
    expect(plan.finished).toEqual([]);
    expect(plan.differences.map((entry) => entry.id)).toEqual(["a"]);
  });

  it("brings the next copy of a repeating card when it is finished here too", () => {
    const rent = card("a", "Rent", { repeatCycle: "monthly" });
    const text = fileFrom([{ ...rent, ...done }, { ...rent, id: "a2" }]);
    const before = planOtherDevice(text, local([rent]), NOW)!;
    expect(before.recovered.sections.map((section) => section.id)).not.toContain("cards");
    const plan = planOtherDevice(text, local([rent]), NOW, { useTheirs: new Set(["a"]) })!;
    expect(buildOtherDeviceRestore(plan, plan.chosen).parsed.items.map((item) => [item.id, item.status])).toEqual([["a", "done"], ["a2", "open"]]);
  });

  it("takes the restock row of a deleted card along", () => {
    const purchase = (itemId: string) => ({ id: `p-${itemId}`, itemId }) as never;
    const device = local([card("b", "Bread"), card("c", "Soup")], { restockState: { hiddenUntil: {}, purchases: [purchase("b"), purchase("c")] } });
    const plan = planOtherDevice(fileFrom([card("c", "Soup")]), device, NOW, { deletedByOther: gone("b"), deleteHere: new Set(["b"]) })!;
    const { parsed, choices } = buildOtherDeviceRestore(plan, new Set());
    expect(parsed.restockState?.purchases.map((entry) => entry.itemId)).toEqual(["c"]);
    expect(choices.restockState).toBe("replace");
  });
});
