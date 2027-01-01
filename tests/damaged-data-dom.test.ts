// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { DamagedDataCard } from "../components/damaged-data-card";
import { ToastProvider } from "../components/ui/toast";
import { DAMAGED_CARDS_STORAGE_KEY, findDamagedData } from "../lib/damaged-data";
import { FOCUS_GOAL_STORAGE_KEY } from "../lib/focus-goal";
import { FOCUS_LOG_STORAGE_KEY } from "../lib/focus-log";
import { ITEM_HISTORY_STORAGE_KEY, buildPantryHistoryEntry } from "../lib/item-history";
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

describe("damaged data in the app", () => {
  it("runs Reset All, clears the damaged text, and Undo puts it back exactly", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED });
    await React.act(async () => { expect(app.resetAll()).toBe(true); });
    for (const key of Object.keys(DAMAGED)) expect(stored(key) ?? "").not.toBe(DAMAGED[key as keyof typeof DAMAGED]);
    expect(findDamagedData(stored)).toEqual([]);
    await React.act(async () => { expect(app.undoKeptCopy("safety").undone).toBe(true); });
    for (const [key, raw] of Object.entries(DAMAGED)) expect(stored(key)).toBe(raw);
    expect(app.items.map((item) => item.id)).toEqual(["milk"]);
  });

  it("restores a backup over damaged data and Undo puts it back exactly", async () => {
    await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), ...DAMAGED });
    const file = parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { shoppingTripArchive: { version: 1, entries: [{ ...trip, id: "file" }] } }), NOW)!;
    await React.act(async () => {
      expect(app.applyRestore(app.createRestoreSession(file, { shoppingTripArchive: "merge" }))).toBe(0);
    });
    expect(JSON.parse(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)!).entries).toHaveLength(2);
    expect(stored(FOCUS_LOG_STORAGE_KEY)).not.toBe(DAMAGED[FOCUS_LOG_STORAGE_KEY]);
    await React.act(async () => { expect(app.undoKeptCopy("restore").undone).toBe(true); });
    for (const [key, raw] of Object.entries(DAMAGED)) expect(stored(key)).toBe(raw);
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

  it("repairs only after confirming, updates the open app, and can be undone", async () => {
    const good = buildPantryHistoryEntry("added", null, milk, NOW.toISOString(), "h");
    const raw = JSON.stringify({ version: 1, entries: [good, { id: "bad" }] });
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [ITEM_HISTORY_STORAGE_KEY]: raw });
    expect(app.itemHistory).toEqual([]);
    await React.act(async () => byAria("Repair saved item history rows", container).click());
    const dialog = document.querySelector<HTMLElement>("dialog[open]")!;
    expect(dialog.textContent).toContain("This removes 1 unreadable row and keeps the other 1.");
    await React.act(async () => buttonByText("Cancel", dialog).click());
    expect(stored(ITEM_HISTORY_STORAGE_KEY)).toBe(raw);

    await React.act(async () => byAria("Repair saved item history rows", container).click());
    await React.act(async () => buttonByText("Repair", document.querySelector<HTMLElement>("dialog[open]")!).click());
    expect(app.itemHistory.map((entry) => entry.id)).toEqual(["h"]);
    expect(findDamagedData(stored)).toEqual([]);
    expect(container.textContent).not.toContain("could not be read");

    await React.act(async () => buttonByText("Undo", toastByTitle("Data repaired")).click());
    expect(toastByTitle("Repair undone")).toBeTruthy();
    expect(stored(ITEM_HISTORY_STORAGE_KEY)).toBe(raw);
    expect(container.textContent).toContain("could not be read");
  });

  it("changes nothing when the browser blocks the repair", async () => {
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: TRIPS });
    await React.act(async () => byAria("Repair saved shopping trips", container).click());
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked"); });
    await React.act(async () => buttonByText("Repair", document.querySelector<HTMLElement>("dialog[open]")!).click());
    spy.mockRestore();
    expect(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(TRIPS);
    expect(toastByTitle("Could not repair this data")).toBeTruthy();
  });

  it("does not repair data that changed after the list was shown", async () => {
    const container = await mount({ ...buildKeptUndoBaseStorage(NOW, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: TRIPS });
    await React.act(async () => byAria("Repair saved shopping trips", container).click());
    const healthy = JSON.stringify({ version: 1, entries: [trip] });
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, healthy);
    await React.act(async () => buttonByText("Repair", document.querySelector<HTMLElement>("dialog[open]")!).click());
    expect(stored(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(healthy);
    expect(toastByTitle("Nothing was repaired")).toBeTruthy();
  });
});
