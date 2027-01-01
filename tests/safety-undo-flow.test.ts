// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { serializePantrySection, pantrySectionStorageKey } from "../lib/pantry-store";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, serializePantryWeekPlan } from "../lib/pantry-week-plan";
import { SAFETY_UNDO_STORAGE_KEY } from "../lib/safety-undo";
import { parsePersisted, serializePersisted, STORAGE_KEY } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";
import { buildWeekDigest } from "../lib/week-digest";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, emptyWeekDigestArchive, saveWeekDigestToArchive, serializeWeekDigestArchive } from "../lib/week-digest-archive";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, serializeShoppingTripArchive } from "../lib/shopping-trip-archive";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const NOW = new Date();

beforeEach(() => {
  window.localStorage.clear();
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
});

function seedBeforeReset() {
  const milk = makeScenarioItem(NOW, {
    id: "milk",
    title: "Milk",
    nextAction: "Use it.",
  });
  const history = [
    {
      id: "hist-milk",
      itemId: "milk",
      itemTitle: "Milk",
      changedAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
      kind: "added" as const,
      quantityAdded: 1,
      quantityBefore: 0,
      quantityAfter: 1,
      unit: "L",
      expiryBefore: null,
      expiryAfter: milk.expiresAt,
    },
  ];
  const plan = {
    version: 1 as const,
    startKey: "2026-12-30",
    days: { "2026-12-31": ["milk"] },
  };
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({
      items: [milk],
      reset: { weekKey: "2026-12-28", done: ["bills"] },
    }),
  );
  window.localStorage.setItem(
    pantrySectionStorageKey("itemHistory"),
    serializePantrySection("itemHistory", history),
  );
  window.localStorage.setItem(PANTRY_WEEK_PLAN_STORAGE_KEY, serializePantryWeekPlan(plan));
}

async function mountApp() {
  const captured = { api: null as ReturnType<typeof useApp> | null };
  function Probe() {
    const api = useApp();
    captured.api = api;
    return React.createElement(
      "p",
      null,
      `${api.hydrated}:${api.items.length}:${api.safetyUndo ? api.safetyUndo.kind : "none"}`,
    );
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(
      React.createElement(AppProvider, null, React.createElement(Probe)),
    );
  });
  if (!captured.api) throw new Error("app did not render");
  return captured;
}

function storedItemIds(): string[] {
  const parsed = parsePersisted(window.localStorage.getItem(STORAGE_KEY), new Date());
  return parsed?.items.map((item) => item.id) ?? [];
}

describe("Reset All and Load Demo safety Undo", () => {
  for (const action of ["reset", "demo"] as const) {
    it(`restores trip archives after ${action} with Safety Undo`, async () => {
      seedBeforeReset();
      const archive = { version: 1 as const, entries: [{ id: "trip", completedAt: NOW.toISOString(), count: 1, totalQuantity: 2, added: [{ itemId: "milk", title: "Milk", unit: "L", quantityAdded: 2 }], clearedExtras: [] }] };
      const raw = serializeShoppingTripArchive(archive);
      window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, raw);
      const captured = await mountApp();
      await React.act(async () => {
        if (action === "reset") expect(captured.api!.resetAll()).toBe(true);
        else expect(captured.api!.loadDemo()).toBeGreaterThan(0);
      });
      expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBeNull();
      await React.act(async () => { expect(captured.api!.undoSafety()).toBe(true); });
      expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(raw);
    });
  }

  it("keeps both archives and cards if trip archive removal fails", async () => {
    seedBeforeReset();
    const digest = serializeWeekDigestArchive(saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "digest").archive);
    const trip = serializeShoppingTripArchive({ version: 1, entries: [{ id: "trip", completedAt: NOW.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] });
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, digest);
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, trip);
    const captured = await mountApp();
    const original = Storage.prototype.removeItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.removeItem = function (key) {
      if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return original.call(this, key);
    };
    try {
      await React.act(async () => { expect(captured.api!.resetAll()).toBe(false); });
      expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
      expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(trip);
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(digest);
    } finally { Storage.prototype.removeItem = original; warn.mockRestore(); }
  });

  it("keeps a recovery copy if archive removal and rollback are both blocked", async () => {
    seedBeforeReset();
    const digest = serializeWeekDigestArchive(saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "digest").archive);
    const trip = serializeShoppingTripArchive({ version: 1, entries: [{ id: "trip", completedAt: NOW.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] });
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, digest);
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, trip);
    const captured = await mountApp();
    const remove = Storage.prototype.removeItem;
    const set = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.removeItem = function (key) {
      if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("blocked removal");
      return remove.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("blocked rollback");
      return set.call(this, key, value);
    };
    try {
      await React.act(async () => { expect(captured.api!.resetAll()).toBe(false); });
      expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).not.toBeNull();
      expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
    } finally {
      Storage.prototype.removeItem = remove;
      Storage.prototype.setItem = set;
      warn.mockRestore();
    }
    await React.act(async () => { expect(captured.api!.undoSafety()).toBe(true); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(digest);
  });

  it("keeps the safety copy and rolls back the digest if trip archive restoration fails", async () => {
    seedBeforeReset();
    const digest = serializeWeekDigestArchive(saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "digest").archive);
    const trip = serializeShoppingTripArchive({ version: 1, entries: [{ id: "trip", completedAt: NOW.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Milk"] }] });
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, digest);
    window.localStorage.setItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, trip);
    const captured = await mountApp();
    await React.act(async () => { expect(captured.api!.resetAll()).toBe(true); });
    const original = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.setItem = function (key, value) {
      if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return original.call(this, key, value);
    };
    try {
      await React.act(async () => { expect(captured.api!.undoSafety()).toBe(false); });
      expect(captured.api!.items).toEqual([]);
      expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).not.toBeNull();
      expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBeNull();
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBeNull();
    } finally { Storage.prototype.setItem = original; warn.mockRestore(); }
    await React.act(async () => { expect(captured.api!.undoSafety()).toBe(true); });
    expect(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(trip);
  });
  it("saves the digest archive before Reset All and restores it with Safety Undo", async () => {
    seedBeforeReset();
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "saved-digest").archive;
    const raw = serializeWeekDigestArchive(archive);
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, raw);
    const captured = await mountApp();
    await React.act(async () => { expect(captured.api!.resetAll()).toBe(true); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBeNull();
    await React.act(async () => { expect(captured.api!.undoSafety()).toBe(true); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(raw);
  });

  it("keeps saved digests and cards if archive removal is blocked", async () => {
    seedBeforeReset();
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "saved-digest").archive;
    const raw = serializeWeekDigestArchive(archive);
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, raw);
    const captured = await mountApp();
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return original.call(this, key);
    };
    try {
      await React.act(async () => { expect(captured.api!.resetAll()).toBe(false); });
      expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(raw);
    } finally {
      Storage.prototype.removeItem = original;
    }
  });

  it("keeps the previous safety copy if removing the archive fails", async () => {
    seedBeforeReset();
    const captured = await mountApp();
    await React.act(async () => { expect(captured.api!.loadDemo()).toBeGreaterThan(0); });
    const previous = window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY);
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "saved").archive;
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, serializeWeekDigestArchive(archive));
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return original.call(this, key);
    };
    try {
      await React.act(async () => { expect(captured.api!.resetAll({ replaceSafety: true })).toBe(false); });
      expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).toBe(previous);
    } finally { Storage.prototype.removeItem = original; }
  });

  it("keeps the safety copy and reset state when restoring digests fails", async () => {
    seedBeforeReset();
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "saved-digest").archive;
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, serializeWeekDigestArchive(archive));
    const captured = await mountApp();
    await React.act(async () => { expect(captured.api!.resetAll()).toBe(true); });
    const original = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Storage.prototype.setItem = function (key, value) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("Quota exceeded");
      return original.call(this, key, value);
    };
    try {
      await React.act(async () => { expect(captured.api!.undoSafety()).toBe(false); });
      expect(captured.api!.items).toEqual([]);
      expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).not.toBeNull();
      expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBeNull();
    } finally {
      Storage.prototype.setItem = original;
      warn.mockRestore();
    }
    await React.act(async () => { expect(captured.api!.undoSafety()).toBe(true); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(serializeWeekDigestArchive(archive));
  });
  it("Reset All keeps one 24-hour copy and Undo restores cards and sections", async () => {
    seedBeforeReset();
    const captured = await mountApp();
    expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);

    await React.act(async () => {
      captured.api!.resetAll();
    });
    expect(captured.api!.items).toEqual([]);
    expect(storedItemIds()).toEqual([]);
    expect(captured.api!.safetyUndo).toMatchObject({ kind: "reset", cardCount: 1 });
    expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).not.toBeNull();
    expect(captured.api!.itemHistory).toEqual([]);
    expect(captured.api!.weekPlan.days).toEqual({});

    await React.act(async () => {
      expect(captured.api!.undoSafety()).toBe(true);
    });
    expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
    expect(storedItemIds()).toEqual(["milk"]);
    expect(captured.api!.itemHistory.map((entry) => entry.id)).toEqual(["hist-milk"]);
    expect(captured.api!.weekPlan.days).toEqual({ "2026-12-31": ["milk"] });
    expect(captured.api!.safetyUndo).toBeNull();
    expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).toBeNull();
  });

  it("Load Demo refuses to replace an active copy without confirmation", async () => {
    seedBeforeReset();
    const captured = await mountApp();

    let demoCount = -1;
    await React.act(async () => {
      demoCount = captured.api!.loadDemo();
    });
    expect(demoCount).toBeGreaterThan(0);
    expect(captured.api!.items).toHaveLength(demoCount);
    expect(captured.api!.safetyUndo).toMatchObject({ kind: "demo", cardCount: 1 });
    const firstSavedAt = captured.api!.safetyUndo!.savedAt;

    await React.act(async () => {
      expect(captured.api!.loadDemo()).toBe(-1);
      captured.api!.resetAll();
    });
    expect(captured.api!.items).toHaveLength(demoCount);
    expect(captured.api!.safetyUndo?.savedAt).toBe(firstSavedAt);

    await React.act(async () => {
      expect(captured.api!.undoSafety()).toBe(true);
    });
    expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
    expect(captured.api!.itemHistory.map((entry) => entry.id)).toEqual(["hist-milk"]);
    expect(captured.api!.weekPlan.days).toEqual({ "2026-12-31": ["milk"] });
  });

  it("aborts Reset All and Load Demo when no safety copy can be saved", async () => {
    seedBeforeReset();
    const captured = await mountApp();
    const originalSetItem = Storage.prototype.setItem;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      Storage.prototype.setItem = function blockedSetItem() {
        throw new Error("Quota exceeded.");
      };
      await React.act(async () => {
        expect(captured.api!.loadDemo()).toBe(-1);
      });
      expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
      expect(captured.api!.safetyUndo).toBeNull();
      await React.act(async () => {
        expect(captured.api!.resetAll()).toBe(false);
      });
      expect(captured.api!.items.map((item) => item.id)).toEqual(["milk"]);
      expect(window.localStorage.getItem(SAFETY_UNDO_STORAGE_KEY)).toBeNull();
    } finally {
      Storage.prototype.setItem = originalSetItem;
      warn.mockRestore();
    }
  });

  it("replaces an older safety copy only when told to replace it", async () => {
    seedBeforeReset();
    const captured = await mountApp();

    await React.act(async () => {
      captured.api!.resetAll();
    });
    expect(captured.api!.safetyUndo).toMatchObject({ kind: "reset", cardCount: 1 });
    expect(captured.api!.items).toEqual([]);

    let demoCount = -1;
    await React.act(async () => {
      demoCount = captured.api!.loadDemo({ replaceSafety: true });
    });
    expect(demoCount).toBeGreaterThan(0);
    expect(captured.api!.items).toHaveLength(demoCount);
    // The older Reset All copy of Milk was replaced by the empty state before Demo loaded.
    expect(captured.api!.safetyUndo).toMatchObject({ kind: "demo", cardCount: 0 });

    await React.act(async () => {
      expect(captured.api!.undoSafety()).toBe(true);
    });
    expect(captured.api!.items).toEqual([]);
  });
});
