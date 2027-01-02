// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { DamagedDataCard } from "../components/damaged-data-card";
import { ToastProvider } from "../components/ui/toast";
import { DAMAGED_CARDS_STORAGE_KEY, damagedOriginalKey, findDamagedData } from "../lib/damaged-data";
import { FOCUS_GOAL_STORAGE_KEY } from "../lib/focus-goal";
import { FOCUS_LOG_STORAGE_KEY } from "../lib/focus-log";
import { ITEM_HISTORY_STORAGE_KEY, buildPantryHistoryEntry } from "../lib/item-history";
import { emptyParsedBackup, planOriginalFileRestore, readOriginalFile } from "../lib/original-data-file";
import { SHOPPING_TRIP_STORAGE_KEY } from "../lib/shopping-trip";
import { PANTRY_WEEK_PLAN_STORAGE_KEY } from "../lib/pantry-week-plan";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "../lib/shopping-trip-archive";
import { STORAGE_KEY, emptyReset, parseBackup, parsePersisted, serializeBackup } from "../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";
import { buttonByText, byAria, installDialogClosePolyfill, mountAsync, seedStorage, toastByTitle } from "./helpers/storage-full-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => installDialogClosePolyfill());

const NOW = new Date();
const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk" });
const trip = { id: "good", completedAt: NOW.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Soap"] };
const TRIPS = JSON.stringify({ version: 1, entries: [trip, { ...trip, id: "bad", count: 7 }] });
const DAMAGED = {
  [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: TRIPS,
  [FOCUS_GOAL_STORAGE_KEY]: "{goal",
  [PANTRY_WEEK_PLAN_STORAGE_KEY]: "{plan",
  [FOCUS_LOG_STORAGE_KEY]: "{log",
  [ITEM_HISTORY_STORAGE_KEY]: "{history",
};
const roots: Root[] = [];
let app: ReturnType<typeof useApp>;

function Probe() {
  app = useApp();
  return null;
}

async function mount(storage: Record<string, string>): Promise<HTMLDivElement> {
  seedStorage(storage);
  const { container, root } = await mountAsync(
    React.createElement(ToastProvider, null, React.createElement(AppProvider, null, React.createElement(Probe), React.createElement(DamagedDataCard))),
  );
  roots.push(root);
  return container;
}

const stored = (key: string) => window.localStorage.getItem(key);

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  for (const root of roots.splice(0)) React.act(() => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const ORIGINALS = Object.fromEntries(
  ([["shoppingTripArchive", SHOPPING_TRIP_ARCHIVE_STORAGE_KEY], ["focusGoalMinutes", FOCUS_GOAL_STORAGE_KEY], ["weekPlan", PANTRY_WEEK_PLAN_STORAGE_KEY], ["focusHistory", FOCUS_LOG_STORAGE_KEY], ["itemHistory", ITEM_HISTORY_STORAGE_KEY]] as const)
    .map(([id, key]) => [damagedOriginalKey(id), DAMAGED[key]]),
);
const good = buildPantryHistoryEntry("added", null, milk, NOW.toISOString(), "h");
const HISTORY = JSON.stringify({ version: 1, entries: [good, { id: "bad" }] });
const confirm = (label: string) => React.act(async () => buttonByText(label, document.querySelector<HTMLElement>("dialog[open]")!).click());

/** Blocks new originals, as full storage would, so the damaged text stays in place. */
function blockOriginals() {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    if (key.startsWith("daystack:damaged-original:")) throw new Error("Full");
    real.call(this, key, value);
  });
}

describe("damaged data in the app", () => {
  it("opens with the readable rows and keeps every original through later changes", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED, [ITEM_HISTORY_STORAGE_KEY]: HISTORY });
    expect(app.itemHistory.map((entry) => entry.id)).toEqual(["h"]);
    expect(JSON.parse(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)!).entries).toHaveLength(1);
    expect(stored(FOCUS_GOAL_STORAGE_KEY)).toBeNull();
    await React.act(async () => { app.completeItem("milk"); });
    expect(JSON.parse(stored(ITEM_HISTORY_STORAGE_KEY)!).entries).toHaveLength(2);
    expect(stored(damagedOriginalKey("itemHistory"))).toBe(HISTORY);
    expect(stored(damagedOriginalKey("shoppingTripArchive"))).toBe(TRIPS);
  });

  it("does not replace a kept original with newer damage", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [damagedOriginalKey("itemHistory")]: HISTORY, [ITEM_HISTORY_STORAGE_KEY]: "{newer" });
    expect(stored(damagedOriginalKey("itemHistory"))).toBe(HISTORY);
    expect(stored(ITEM_HISTORY_STORAGE_KEY)).toBe("{newer");
  });

  it("runs Reset All, clears the originals, and Undo puts them back exactly", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED });
    for (const [key, raw] of Object.entries(ORIGINALS)) expect(stored(key)).toBe(raw);
    await React.act(async () => { expect(app.resetAll()).toBe(true); });
    for (const key of Object.keys(ORIGINALS)) expect(stored(key)).toBeNull();
    expect(findDamagedData(stored)).toEqual([]);
    await React.act(async () => { expect(app.undoKeptCopy("safety").undone).toBe(true); });
    for (const [key, raw] of Object.entries(ORIGINALS)) expect(stored(key)).toBe(raw);
    expect(app.items.map((item) => item.id)).toEqual(["milk"]);
  });

  it("resets and undoes damage that could not be set aside", async () => {
    const spy = blockOriginals();
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED });
    spy.mockRestore();
    for (const [key, raw] of Object.entries(DAMAGED)) expect(stored(key)).toBe(raw);
    await React.act(async () => { expect(app.resetAll()).toBe(true); });
    expect(findDamagedData(stored)).toEqual([]);
    await React.act(async () => { expect(app.undoKeptCopy("safety").undone).toBe(true); });
    for (const [key, raw] of Object.entries(DAMAGED)) expect(stored(key)).toBe(raw);
  });

  it("restores a backup, keeps the originals, and Undo brings the earlier rows back", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED });
    const file = parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { shoppingTripArchive: { version: 1, entries: [{ ...trip, id: "file" }] } }), NOW)!;
    await React.act(async () => {
      expect(app.applyRestore(app.createRestoreSession(file, { shoppingTripArchive: "merge" }))).toBe(0);
    });
    expect(JSON.parse(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)!).entries).toHaveLength(2);
    for (const [key, raw] of Object.entries(ORIGINALS)) expect(stored(key)).toBe(raw);
    await React.act(async () => { expect(app.undoKeptCopy("restore").undone).toBe(true); });
    expect(JSON.parse(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)!).entries).toHaveLength(1);
    for (const [key, raw] of Object.entries(ORIGINALS)) expect(stored(key)).toBe(raw);
  });

  it("opens with every readable card and keeps the original when a later change saves", async () => {
    const raw = JSON.stringify({ version: 1, items: [milk, { id: "bad" }], reset: emptyReset(NOW) });
    const container = await mount({ [STORAGE_KEY]: raw });
    expect(app.items.map((item) => item.id)).toEqual(["milk"]);
    expect(stored(DAMAGED_CARDS_STORAGE_KEY)).toBe(raw);
    expect(container.textContent).toContain("1 saved card could not be read. The other 1 is fine.");
    await React.act(async () => { app.toggleResetStep("anything"); });
    expect(parsePersisted(stored(STORAGE_KEY), NOW)?.items).toHaveLength(1);
    expect(stored(DAMAGED_CARDS_STORAGE_KEY)).toBe(raw);
    await React.act(async () => { expect(app.resetAll()).toBe(true); });
    expect(stored(DAMAGED_CARDS_STORAGE_KEY)).toBeNull();
    await React.act(async () => { expect(app.undoKeptCopy("safety").undone).toBe(true); });
    expect(stored(DAMAGED_CARDS_STORAGE_KEY)).toBe(raw);
  });

  it("deletes a kept original only after confirming, and can undo it", async () => {
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [ITEM_HISTORY_STORAGE_KEY]: HISTORY });
    const key = damagedOriginalKey("itemHistory");
    const open = () => React.act(async () => byAria("Delete original saved item history rows", container).click());
    await open();
    await confirm("Cancel");
    expect(stored(key)).toBe(HISTORY);
    await open();
    await confirm("Delete original");
    expect(stored(key)).toBeNull();
    expect(app.itemHistory.map((entry) => entry.id)).toEqual(["h"]);
    expect(container.textContent).not.toContain("could not be read");
    await React.act(async () => buttonByText("Undo", toastByTitle("Original deleted")).click());
    expect(toastByTitle("Original is back")).toBeTruthy();
    expect(stored(key)).toBe(HISTORY);
  });

  it("repairs damage that could not be set aside, and can undo it", async () => {
    const spy = blockOriginals();
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [ITEM_HISTORY_STORAGE_KEY]: HISTORY });
    spy.mockRestore();
    expect(stored(ITEM_HISTORY_STORAGE_KEY)).toBe(HISTORY);
    await React.act(async () => byAria("Repair saved item history rows", container).click());
    expect(document.querySelector("dialog[open]")!.textContent).toContain("This removes 1 unreadable row and keeps the other 1.");
    await confirm("Repair");
    expect(app.itemHistory.map((entry) => entry.id)).toEqual(["h"]);
    expect(findDamagedData(stored)).toEqual([]);
    await React.act(async () => buttonByText("Undo", toastByTitle("Data repaired")).click());
    expect(stored(ITEM_HISTORY_STORAGE_KEY)).toBe(HISTORY);
    expect(container.textContent).toContain("could not be read");
  });

  it("changes nothing when the browser blocks the repair", async () => {
    const spy = blockOriginals();
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: TRIPS });
    await React.act(async () => byAria("Repair saved shopping trips", container).click());
    spy.mockImplementation(() => { throw new Error("Blocked"); });
    await confirm("Repair");
    spy.mockRestore();
    expect(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(TRIPS);
    expect(toastByTitle("Could not repair this data")).toBeTruthy();
  });

  it("does not repair data that changed after the list was shown", async () => {
    const spy = blockOriginals();
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: TRIPS });
    spy.mockRestore();
    await React.act(async () => byAria("Repair saved shopping trips", container).click());
    const healthy = JSON.stringify({ version: 1, entries: [trip] });
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, healthy);
    await confirm("Repair");
    expect(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(healthy);
    expect(toastByTitle("Nothing was repaired")).toBeTruthy();
  });

  it("adds rows from an original file without touching an open shopping trip, and undoes it", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), "daystack:test-marker": "x" });
    const soup = makeScenarioItem(NOW, { id: "soup", title: "Soup" });
    const found = readOriginalFile(JSON.stringify({ version: 1, items: [milk, soup, { id: "bad" }] }))!;
    const session = app.createRestoreSession(emptyParsedBackup(app.items, app.reset));
    const plan = planOriginalFileRestore(found, session.local);
    window.localStorage.setItem(SHOPPING_TRIP_STORAGE_KEY, "open trip");
    await React.act(async () => { expect(app.applyRestore({ ...session, parsed: plan.parsed, addOnly: true })).toBe(2); });
    expect(app.items.map((item) => item.id)).toEqual(["milk", "soup"]);
    expect(stored(SHOPPING_TRIP_STORAGE_KEY)).toBe("open trip");
    await React.act(async () => { expect(app.undoKeptCopy("restore").undone).toBe(true); });
    expect(app.items.map((item) => item.id)).toEqual(["milk"]);
  });
});
