// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { BackupControls } from "../components/backup-controls";
import { ToastProvider } from "../components/ui/toast";
import { addDays } from "../lib/dates";
import {
  normalizePantryWeekPlan,
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  parsePantryWeekPlan,
  serializePantryWeekPlan,
  weekPlanDayKeys,
  weekPlanStartKey,
  type PantryWeekPlan,
} from "../lib/pantry-week-plan";
import {
  emptyShoppingOrder,
  normalizeShoppingOrder,
  parseShoppingOrder,
  serializeShoppingOrder,
  SHOPPING_ORDER_STORAGE_KEY,
  type ShoppingOrderState,
} from "../lib/shopping-order";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, serializeShoppingTripArchive } from "../lib/shopping-trip-archive";
import { buildWeekDigest } from "../lib/week-digest";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, emptyWeekDigestArchive, saveWeekDigestToArchive, serializeWeekDigestArchive } from "../lib/week-digest-archive";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  installDialogClosePolyfill();
});

const roots: Root[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

interface BackupFixture {
  now: Date;
  localItems: ReturnType<typeof makeScenarioItem>[];
  backupItems: ReturnType<typeof makeScenarioItem>[];
  localPlan: PantryWeekPlan;
  backupPlan: PantryWeekPlan;
  localOrder: ShoppingOrderState;
  backupOrder: ShoppingOrderState;
  raw: string;
}

function makeFixture(): BackupFixture {
  const now = new Date();
  const dayKeys = weekPlanDayKeys(now);
  const localItems = [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      locationHint: "Fridge",
      expiresAt: addDays(now, 3).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      quantity: 1,
      unit: "box",
      locationHint: "Cupboard",
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ];
  const backupItems = [
    { ...localItems[0], quantity: 2 },
    makeScenarioItem(now, {
      id: "eggs",
      title: "Eggs",
      quantity: 6,
      unit: "box",
      locationHint: "Fridge",
      expiresAt: addDays(now, 6).toISOString(),
    }),
  ];
  const localPlan: PantryWeekPlan = {
    version: 1,
    startKey: weekPlanStartKey(now),
    days: { [dayKeys[0]!]: ["milk"] },
  };
  const backupPlan: PantryWeekPlan = {
    version: 1,
    startKey: weekPlanStartKey(now),
    days: { [dayKeys[2]!]: ["milk", "eggs"] },
    servings: { [dayKeys[2]!]: 2 },
  };
  const localOrder = normalizeShoppingOrder({
    ...emptyShoppingOrder(),
    enabled: false,
  });
  const backupOrder = normalizeShoppingOrder({
    version: 1,
    enabled: true,
    sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
    assignments: { milk: "dairy" },
    rowOrder: { dairy: ["milk"] },
  });
  const raw = serializeBackup({ items: backupItems, reset: emptyReset(now) }, now, {
    weekPlan: backupPlan,
    shoppingOrder: backupOrder,
  });
  return { now, localItems, backupItems, localPlan, backupPlan, localOrder, backupOrder, raw };
}

function seedFixture(fixture: BackupFixture): void {
  seedStorage({
    ...buildKeptUndoBaseStorage(fixture.now, fixture.localItems),
    [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan(fixture.localPlan),
    [SHOPPING_ORDER_STORAGE_KEY]: serializeShoppingOrder(fixture.localOrder),
  });
}

async function mountBackup(captured: { api: ReturnType<typeof useApp> | null }): Promise<HTMLDivElement> {
  function Probe() {
    captured.api = useApp();
    return null;
  }
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(BackupControls),
        React.createElement(Probe),
      ),
    ),
  );
  roots.push(root);
  return container;
}

async function pickBackupFile(container: HTMLDivElement, raw: string): Promise<HTMLDialogElement> {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([raw], "backup-v6.json", { type: "application/json" });
  if (typeof file.text !== "function") {
    Object.defineProperty(file, "text", { value: async () => raw });
  }
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await React.act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!dialog) throw new Error("Restore preview dialog did not open");
  return dialog;
}

async function clickChoice(
  dialog: HTMLDialogElement,
  sectionLabel: string,
  option: "Replace" | "Keep",
): Promise<void> {
  const group = byAria(`${sectionLabel} restore choice`, dialog);
  await React.act(async () => {
    buttonByText(option, group).click();
  });
}

describe("backup version 6 with shop order and week plan", () => {
  it("exports a trip archive and restores it after Reset All", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const archive = { version: 1 as const, entries: [{ id: "trip", completedAt: fixture.now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] };
    const rawArchive = serializeShoppingTripArchive(archive);
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, rawArchive);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    const exported = captured.api!.exportBackup().text;
    expect(parseBackup(exported)?.shoppingTripArchive).toEqual(archive);
    await React.act(async () => { expect(captured.api!.resetAll()).toBe(true); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBeNull();
    const dialog = await pickBackupFile(container, exported);
    await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(rawArchive);
  });
  it("restores trip archive and returns the previous trips with Restore Undo", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const makeArchive = (id: string) => ({ version: 1 as const, entries: [{ id, completedAt: fixture.now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: [id] }] });
    const local = makeArchive("local");
    const saved = makeArchive("saved");
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, serializeShoppingTripArchive(local));
    const raw = serializeBackup({ items: fixture.backupItems, reset: emptyReset(fixture.now) }, fixture.now, { shoppingTripArchive: saved });
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    const dialog = await pickBackupFile(container, raw);
    expect(byAria("Shopping trip archive restore choice", dialog)).toBeTruthy();
    expect(byAria("Shopping trip archive preview", dialog).textContent).toContain("Shopping trip");
    await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(serializeShoppingTripArchive(saved));
    await React.act(async () => { expect(captured.api!.undoRestore()).toBe(true); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(serializeShoppingTripArchive(local));
  });

  it("keeps the current trip archive for an older file or when Keep is chosen", async () => {
    const fixture = makeFixture();
    const local = { version: 1 as const, entries: [{ id: "local", completedAt: fixture.now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] };
    const saved = { version: 1 as const, entries: [] };
    seedFixture(fixture);
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, serializeShoppingTripArchive(local));
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    let dialog = await pickBackupFile(container, fixture.raw);
    await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(serializeShoppingTripArchive(local));
    const raw = serializeBackup({ items: fixture.backupItems, reset: emptyReset(fixture.now) }, fixture.now, { shoppingTripArchive: saved });
    dialog = await pickBackupFile(container, raw);
    await clickChoice(dialog, "Shopping trip archive", "Keep");
    await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(serializeShoppingTripArchive(local));
  });

  it("rolls back both archives if the trip archive cannot be saved", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const saved = { version: 1 as const, entries: [{ id: "saved", completedAt: fixture.now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] };
    const digest = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], fixture.now), fixture.now, "imported").archive;
    const localDigest = serializeWeekDigestArchive(saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], fixture.now), fixture.now, "local").archive);
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, localDigest);
    const raw = serializeBackup({ items: fixture.backupItems, reset: emptyReset(fixture.now) }, fixture.now, { shoppingTripArchive: saved, weekDigestArchive: digest });
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    const dialog = await pickBackupFile(container, raw);
    const original = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.setItem = function (key, value) {
      if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return original.call(this, key, value);
    };
    try {
      await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
      expect(captured.api!.items.map((item) => item.id).sort()).toEqual(["milk", "pasta"]);
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(localDigest);
      expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBeNull();
    } finally { Storage.prototype.setItem = original; warn.mockRestore(); }
  });
  it("previews saved digests and aborts restore if the archive write fails", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], fixture.now), fixture.now, "imported").archive;
    const localArchive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], fixture.now), fixture.now, "local").archive;
    const localRaw = serializeWeekDigestArchive(localArchive);
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, localRaw);
    const raw = serializeBackup({ items: fixture.backupItems, reset: emptyReset(fixture.now) }, fixture.now, { weekDigestArchive: archive });
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    const dialog = await pickBackupFile(container, raw);
    expect(byAria("Saved week digests restore choice", dialog)).toBeTruthy();
    expect(byAria("Saved week digests preview", dialog).textContent).toContain(archive.entries[0]!.digest.rangeLabel);
    const original = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.setItem = function (key, value) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("Quota exceeded");
      return original.call(this, key, value);
    };
    try {
      await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
      expect(captured.api!.items.map((item) => item.id).sort()).toEqual(["milk", "pasta"]);
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(localRaw);
      expect(captured.api!.restoreUndo).toBeNull();
    } finally {
      Storage.prototype.setItem = original;
      warn.mockRestore();
    }
  });
  it("previews and restores both sections by default, then Undo brings the old ones back", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    expect(captured.api!.weekPlan).toEqual(normalizePantryWeekPlan(fixture.localPlan));
    expect(captured.api!.shoppingOrder).toEqual(fixture.localOrder);

    const dialog = await pickBackupFile(container, fixture.raw);
    expect(dialog.textContent).toContain("backup-v6.json has 2 cards and 13 sections.");
    expect(dialog.textContent).toContain("Week plan");
    expect(dialog.textContent).toContain("2 rows · 1 planned day");
    expect(dialog.textContent).toContain("Shop order");
    expect(dialog.textContent).toContain("3 changes · Sections on · 1 item section · 1 row order");
    expect(byAria("Week plan restore choice", dialog)).toBeTruthy();
    expect(byAria("Shop order restore choice", dialog)).toBeTruthy();

    // Preview shows the week plan days and the saved section order, row order, and item section.
    const planPreview = byAria("Week plan preview", dialog);
    expect(planPreview.textContent).toContain("2 rows · 2 servings");
    const orderPreview = byAria("Shop order preview", dialog);
    expect(orderPreview.textContent).toContain("Sections and order");
    expect(orderPreview.textContent).toContain("On · Dairy · Produce · Frozen · Bakery …");
    expect(orderPreview.textContent).toContain("Dairy row order");
    expect(orderPreview.textContent).toContain("Milk");
    expect(orderPreview.textContent).toContain("Dairy");
    // Nothing is written while the preview is open.
    expect(captured.api!.weekPlan).toEqual(normalizePantryWeekPlan(fixture.localPlan));
    expect(captured.api!.shoppingOrder).toEqual(fixture.localOrder);

    await React.act(async () => {
      buttonByText("Restore backup", dialog).click();
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(captured.api!.weekPlan).toEqual(normalizePantryWeekPlan(fixture.backupPlan));
    expect(captured.api!.shoppingOrder).toEqual(fixture.backupOrder);
    expect(captured.api!.items.map((item) => item.id).sort()).toEqual(["eggs", "milk"]);
    expect(parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY))).toEqual(
      normalizePantryWeekPlan(fixture.backupPlan),
    );
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY))).toEqual(
      fixture.backupOrder,
    );
    expect(captured.api!.restoreUndo).not.toBeNull();

    await React.act(async () => {
      expect(captured.api!.undoRestore()).toBe(true);
    });
    expect(captured.api!.weekPlan).toEqual(normalizePantryWeekPlan(fixture.localPlan));
    expect(captured.api!.shoppingOrder).toEqual(fixture.localOrder);
    expect(parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY))).toEqual(
      normalizePantryWeekPlan(fixture.localPlan),
    );
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY))).toEqual(
      fixture.localOrder,
    );
  });

  it("restores saved digests from backup and returns the old archive with Restore Undo", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const saved = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], fixture.now), fixture.now, "imported").archive;
    const local = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest(fixture.localItems, [], fixture.now), fixture.now, "local").archive;
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, serializeWeekDigestArchive(local));
    const raw = serializeBackup({ items: fixture.backupItems, reset: emptyReset(fixture.now) }, fixture.now, { weekDigestArchive: saved });
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);
    const dialog = await pickBackupFile(container, raw);
    await React.act(async () => { buttonByText("Restore backup", dialog).click(); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(serializeWeekDigestArchive(saved));
    await React.act(async () => { expect(captured.api!.undoRestore()).toBe(true); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(serializeWeekDigestArchive(local));
  });

  it("keeps the local week plan and shop order when Keep is chosen for both sections", async () => {
    const fixture = makeFixture();
    seedFixture(fixture);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountBackup(captured);

    const dialog = await pickBackupFile(container, fixture.raw);
    await clickChoice(dialog, "Week plan", "Keep");
    await clickChoice(dialog, "Shop order", "Keep");
    expect(dialog.querySelector('[aria-label="Week plan preview"]')).toBeNull();
    expect(dialog.querySelector('[aria-label="Shop order preview"]')).toBeNull();

    await React.act(async () => {
      buttonByText("Restore backup", dialog).click();
    });
    expect(captured.api!.weekPlan).toEqual(normalizePantryWeekPlan(fixture.localPlan));
    expect(captured.api!.shoppingOrder).toEqual(fixture.localOrder);
    expect(parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY))).toEqual(
      normalizePantryWeekPlan(fixture.localPlan),
    );
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY))).toEqual(
      fixture.localOrder,
    );
    // Cards still come from the file.
    expect(captured.api!.items.map((item) => item.id).sort()).toEqual(["eggs", "milk"]);
    expect(captured.api!.items.find((item) => item.id === "milk")?.quantity).toBe(2);
  });
});
