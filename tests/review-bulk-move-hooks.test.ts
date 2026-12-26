// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import { reviewBulkMoveUndoStore } from "../lib/kept-action-undo";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { Item } from "../lib/types";
import { toDateInputValue } from "../lib/dates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
let root: Root | null = null;

function makeItem(overrides: Partial<Item> = {}): Item {
  const now = new Date();
  return {
    id: "a",
    title: "Card A",
    category: "Home",
    nextAction: "Do it.",
    dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 10,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date(now.getTime() - 5 * DAY).toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    ...overrides,
  };
}

function readStoredItems(): Item[] {
  const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
    items?: Item[];
  };
  return parsed.items ?? [];
}

async function mountApp() {
  const captured: { app: ReturnType<typeof useApp> | null } = { app: null };
  function Probe() {
    captured.app = useApp();
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await React.act(async () => {
    root!.render(React.createElement(AppProvider, null, React.createElement(Probe)));
  });
  if (!captured.app?.hydrated) throw new Error("app did not hydrate");
  return {
    get app() {
      if (!captured.app) throw new Error("missing app");
      return captured.app;
    },
  };
}

async function unmountApp() {
  if (!root) return;
  const active = root;
  root = null;
  await React.act(async () => {
    active.unmount();
  });
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  await unmountApp();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("App kept Undo for Week review moves", () => {
  it("saves one copy on a bulk move, refuses an old toast token, and Undo with the toast token restores old days", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    const oldB = new Date(now.getTime() - 3 * DAY).toISOString();
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [
          makeItem({ id: "a", title: "Card A", dueAt: oldA }),
          makeItem({ id: "b", title: "Card B", dueAt: oldB }),
        ],
        reset: emptyReset(now),
      }),
    );
    const session = await mountApp();

    await React.act(async () => {
      session.app.moveReviewToToday(["a", "b"]);
    });
    const movedItems = readStoredItems();
    expect(movedItems.find((item) => item.id === "a")?.dueAt).not.toBe(oldA);
    expect(movedItems.find((item) => item.id === "b")?.dueAt).not.toBe(oldB);

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("2 moved cards");
    expect(stored.payload.entries.map((entry: { id: string }) => entry.id)).toEqual(["a", "b"]);
    // Other kept slots must stay untouched.
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();
    expect(session.app.keptActionInfo("reviewBulkMove")?.title).toBe("2 moved cards");
    const toastToken = session.app.getKeptActionToken("reviewBulkMove");
    expect(toastToken).not.toBeNull();
    expect(session.app.undoKeptAction("reviewBulkMove", "stale-token")).toBe(false);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

    let undone = false;
    await React.act(async () => {
      undone = session.app.undoKeptAction("reviewBulkMove", toastToken ?? undefined);
    });
    expect(undone).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(session.app.keptActionInfo("reviewBulkMove")).toBeNull();
    const restored = readStoredItems();
    expect(restored.find((item) => item.id === "a")?.dueAt).toBe(oldA);
    expect(restored.find((item) => item.id === "b")?.dueAt).toBe(oldB);
  });

  it("keeps a copy for a single-card move to today and Undo restores its old day", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [
          makeItem({ id: "a", title: "Card A", dueAt: oldA }),
          makeItem({ id: "b", title: "Card B", dueAt: oldA }),
        ],
        reset: emptyReset(now),
      }),
    );
    const session = await mountApp();
    await React.act(async () => {
      session.app.moveReviewToToday(["a"]);
    });
    const moved = readStoredItems();
    expect(moved.find((item) => item.id === "a")?.dueAt).not.toBe(oldA);
    expect(moved.find((item) => item.id === "b")?.dueAt).toBe(oldA);
    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("1 moved card");
    expect(stored.payload.entries.map((entry: { id: string }) => entry.id)).toEqual(["a"]);
    expect(session.app.keptActionInfo("reviewBulkMove")?.title).toBe("1 moved card");
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    const recovery = loadKeptUndoRecoveryEntries(storage, new Date());
    expect(recovery.find((entry) => entry.id === "reviewBulkMove")).toMatchObject({
      label: "Week review move",
      restores: "1 card back on its old day",
    });
    const token = session.app.getKeptActionToken("reviewBulkMove");
    expect(token).not.toBeNull();
    await React.act(async () => {
      expect(session.app.undoKeptAction("reviewBulkMove", token ?? undefined)).toBe(true);
    });
    expect(readStoredItems().find((item) => item.id === "a")?.dueAt).toBe(oldA);
    expect(readStoredItems().find((item) => item.id === "b")?.dueAt).toBe(oldA);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("keeps a one-card reschedule copy and Undo restores its old day", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [makeItem({ id: "a", title: "Card A", dueAt: oldA })],
        reset: emptyReset(now),
      }),
    );
    const session = await mountApp();
    const targetKey = toDateInputValue(new Date(now.getTime() + 2 * DAY));
    await React.act(async () => {
      session.app.rescheduleReview(["a"], targetKey);
    });
    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("1 moved card");
    expect(stored.payload.entries).toHaveLength(1);
    expect(readStoredItems().find((item) => item.id === "a")?.dueAt).not.toBe(oldA);
    await React.act(async () => {
      expect(session.app.undoKeptAction("reviewBulkMove")).toBe(true);
    });
    expect(readStoredItems().find((item) => item.id === "a")?.dueAt).toBe(oldA);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("keeps a reschedule copy across reload and Undo restores every old day", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    const oldBExpiry = new Date(now.getTime() - 3 * DAY).toISOString();
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [
          makeItem({ id: "a", title: "Card A", dueAt: oldA }),
          makeItem({ id: "b", title: "Card B", dueAt: null, expiresAt: oldBExpiry }),
        ],
        reset: emptyReset(now),
      }),
    );
    const first = await mountApp();
    const targetKey = toDateInputValue(new Date(now.getTime() + 2 * DAY));
    await React.act(async () => {
      first.app.rescheduleReview(["a", "b"], targetKey);
    });
    expect(JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!).title).toBe(
      "2 moved cards",
    );
    await unmountApp();

    // Reload: a fresh provider loads the saved copy and Recovery lists it once.
    const second = await mountApp();
    expect(second.app.keptActionInfo("reviewBulkMove")?.title).toBe("2 moved cards");
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    const recovery = loadKeptUndoRecoveryEntries(storage, new Date());
    expect(recovery.filter((entry) => entry.id === "reviewBulkMove")).toHaveLength(1);
    expect(recovery.find((entry) => entry.id === "reviewBulkMove")).toMatchObject({
      label: "Bulk move (2 cards)",
      restores: "2 cards back on their old days",
    });

    await React.act(async () => {
      expect(second.app.undoKeptAction("reviewBulkMove")).toBe(true);
    });
    const restored = readStoredItems();
    expect(restored.find((item) => item.id === "a")?.dueAt).toBe(oldA);
    expect(restored.find((item) => item.id === "b")).toMatchObject({
      dueAt: null,
      expiresAt: oldBExpiry,
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("prunes a hand-changed card from the copy and Undo only restores the untouched card", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    const oldB = new Date(now.getTime() - 3 * DAY).toISOString();
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [
          makeItem({ id: "a", title: "Card A", dueAt: oldA }),
          makeItem({ id: "b", title: "Card B", dueAt: oldB }),
        ],
        reset: emptyReset(now),
      }),
    );
    const session = await mountApp();
    await React.act(async () => {
      session.app.moveReviewToToday(["a", "b"]);
    });
    const token = session.app.getKeptActionToken("reviewBulkMove");
    expect(token).not.toBeNull();
    const movedA = readStoredItems().find((item) => item.id === "a")!;

    await React.act(async () => {
      session.app.updateItem("a", {
        title: "Card A changed by hand",
        nextAction: "Do it.",
        category: "Home",
        dueDate: toDateInputValue(new Date(movedA.dueAt!)),
        dueTime: "",
        amount: "",
        effortMins: "10",
        expiryDate: "",
        repeatCycle: "none",
      });
    });
    const pruned = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(pruned.title).toBe("1 moved card");
    expect(pruned.payload.entries.map((entry: { id: string }) => entry.id)).toEqual(["b"]);
    // The toast token stays valid when only the count shrinks.
    expect(session.app.getKeptActionToken("reviewBulkMove")).toBe(token);
    expect(session.app.keptActionInfo("reviewBulkMove")?.title).toBe("1 moved card");

    await React.act(async () => {
      expect(session.app.undoKeptAction("reviewBulkMove", token ?? undefined)).toBe(true);
    });
    const restored = readStoredItems();
    const a = restored.find((item) => item.id === "a")!;
    const b = restored.find((item) => item.id === "b")!;
    expect(a.title).toBe("Card A changed by hand");
    expect(a.dueAt).not.toBe(oldA);
    expect(b.dueAt).toBe(oldB);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("removes an expired bulk move copy on reload without changing moved cards", async () => {
    const now = new Date();
    const oldA = new Date(now.getTime() - 2 * DAY).toISOString();
    const oldB = new Date(now.getTime() - 3 * DAY).toISOString();
    const movedA = { ...makeItem({ id: "a", title: "Card A", dueAt: oldA }), dueAt: new Date(now.getTime() + HOUR).toISOString() };
    const movedB = { ...makeItem({ id: "b", title: "Card B", dueAt: oldB }), dueAt: new Date(now.getTime() + HOUR).toISOString() };
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({ items: [movedA, movedB], reset: emptyReset(now) }),
    );
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    reviewBulkMoveUndoStore.persist(storage, {
      savedAt: new Date(now.getTime() - 25 * HOUR).toISOString(),
      title: "2 moved cards",
      payload: {
        entries: [
          { id: "a", before: { dueAt: oldA, expiresAt: null }, after: movedA },
          { id: "b", before: { dueAt: oldB, expiresAt: null }, after: movedB },
        ],
      },
    });

    const session = await mountApp();
    expect(session.app.keptActionInfo("reviewBulkMove")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(loadKeptUndoRecoveryEntries(storage, new Date())).toEqual([]);
    expect(readStoredItems().find((item) => item.id === "a")?.dueAt).toBe(movedA.dueAt);
    expect(readStoredItems().find((item) => item.id === "b")?.dueAt).toBe(movedB.dueAt);
  });
});
