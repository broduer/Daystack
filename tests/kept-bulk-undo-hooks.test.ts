// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { useKeptPantryUndos } from "../components/use-kept-pantry-undos";
import { usePantryActions } from "../components/use-pantry-actions";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { emptyRestockState } from "../lib/pantry";
import type { PantryStoredSections } from "../lib/pantry-store";
import { emptyShoppingState } from "../lib/shopping";
import { emptyReset, type PersistedState } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date();

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "a",
    title: "Card A",
    category: "Home",
    nextAction: "Do it.",
    dueAt: null,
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
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    ...overrides,
  };
}

function setup(items: Item[]) {
  const stateRef: { current: PersistedState } = {
    current: { items, reset: emptyReset(NOW) },
  };
  let sections: PantryStoredSections = {
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  };
  const options = {
    stateRef,
    commit: (next: PersistedState) => {
      stateRef.current = next;
    },
    getPantrySections: () => sections,
    setPantrySections: (next: Partial<PantryStoredSections>) => {
      sections = { ...sections, ...next };
    },
  };
  const captured: {
    kept: ReturnType<typeof useKeptPantryUndos> | null;
    actions: ReturnType<typeof usePantryActions> | null;
  } = { kept: null, actions: null };

  function Probe() {
    const kept = useKeptPantryUndos(options);
    const actions = usePantryActions({ ...options, keptUndo: kept.recorder });
    captured.kept = kept;
    captured.actions = actions;
    return React.createElement("p", null, "ok");
  }

  renderToStaticMarkup(React.createElement(Probe));
  return { stateRef, getSections: () => sections, kept: captured.kept!, actions: captured.actions! };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("kept Undo for Search bulk close and snooze", () => {
  it("saves one multi-card close copy and Undo restores every closed card", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "a", title: "Card A" }),
      makeItem({ id: "b", title: "Card B" }),
      makeItem({ id: "c", title: "Card C" }),
    ]);
    const payload = actions.bulkCloseItems(["a", "b"]);
    expect(payload?.kind).toBe("close");
    expect(payload?.entries).toHaveLength(2);
    expect(stateRef.current.items.map((item) => `${item.id}:${item.status}`)).toEqual([
      "a:done",
      "b:done",
      "c:open",
    ]);

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)!);
    expect(stored.title).toBe("2 closed cards");
    expect(stored.payload.kind).toBe("close");
    expect(stored.payload.entries).toHaveLength(2);
    // Bulk close must not overwrite the single-card complete copy.
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();

    const token = kept.getKeptActionToken("bulkCards");
    expect(token).not.toBeNull();
    expect(kept.undoKeptAction("bulkCards", token ?? undefined)).toBe(true);
    expect(stateRef.current.items.map((item) => `${item.id}:${item.status}`)).toEqual([
      "a:open",
      "b:open",
      "c:open",
    ]);
    expect(stateRef.current.items.every((item) => item.completedAt === null)).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(kept.undoKeptAction("bulkCards")).toBe(false);
  });

  it("saves one multi-card snooze copy and Undo restores each earlier snooze state", () => {
    const previousSnooze = new Date(NOW.getTime() + 36 * 60 * 60 * 1000).toISOString();
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "a", title: "Card A" }),
      makeItem({
        id: "b",
        title: "Card B",
        status: "snoozed",
        snoozedUntil: previousSnooze,
      }),
    ]);
    const payload = actions.bulkSnoozeItems(["a", "b"]);
    expect(payload?.kind).toBe("snooze");
    expect(payload?.entries).toHaveLength(2);
    const snoozed = stateRef.current.items;
    expect(snoozed.every((item) => item.status === "snoozed")).toBe(true);
    expect(new Set(snoozed.map((item) => item.snoozedUntil)).size).toBe(1);
    expect(snoozed[0].snoozedUntil).not.toBe(previousSnooze);

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)!);
    expect(stored.title).toBe("2 snoozed cards");
    expect(stored.payload.kind).toBe("snooze");
    expect(stored.payload.entries).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();

    const token = kept.getKeptActionToken("bulkCards");
    expect(kept.undoKeptAction("bulkCards", token ?? undefined)).toBe(true);
    const restored = stateRef.current.items;
    expect(restored.find((item) => item.id === "a")).toMatchObject({
      status: "open",
      snoozedUntil: null,
    });
    expect(restored.find((item) => item.id === "b")).toMatchObject({
      status: "snoozed",
      snoozedUntil: previousSnooze,
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  });

  it("replaces the copy on a second bulk change and refuses the older toast token", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "a", title: "Card A" }),
      makeItem({ id: "b", title: "Card B" }),
      makeItem({ id: "c", title: "Card C" }),
      makeItem({ id: "d", title: "Card D" }),
    ]);
    actions.bulkCloseItems(["a", "b"]);
    const firstToken = kept.getKeptActionToken("bulkCards");
    expect(firstToken).not.toBeNull();

    actions.bulkSnoozeItems(["c", "d"]);
    const secondToken = kept.getKeptActionToken("bulkCards");
    expect(secondToken).not.toBeNull();
    expect(secondToken).not.toBe(firstToken);
    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)!);
    expect(stored.payload.kind).toBe("snooze");
    expect(stored.payload.entries.map((entry: { after: { id: string } }) => entry.after.id)).toEqual([
      "c",
      "d",
    ]);

    // The older close toast cannot undo the newer snooze copy.
    expect(kept.undoKeptAction("bulkCards", firstToken ?? undefined)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "a")?.status).toBe("done");
    expect(stateRef.current.items.find((item) => item.id === "b")?.status).toBe("done");
    expect(stateRef.current.items.find((item) => item.id === "c")?.status).toBe("snoozed");
    expect(kept.getKeptActionToken("bulkCards")).toBe(secondToken);

    expect(kept.undoKeptAction("bulkCards", secondToken ?? undefined)).toBe(true);
    expect(stateRef.current.items.find((item) => item.id === "c")?.status).toBe("open");
    expect(stateRef.current.items.find((item) => item.id === "d")?.status).toBe("open");
    expect(stateRef.current.items.find((item) => item.id === "a")?.status).toBe("done");
  });

  it("keeps a card changed by hand unchanged while Undo restores the other changed card", () => {
    const { stateRef, getSections, kept, actions } = setup([
      makeItem({ id: "a", title: "Card A" }),
      makeItem({ id: "b", title: "Card B" }),
    ]);
    actions.bulkCloseItems(["a", "b"]);
    const token = kept.getKeptActionToken("bulkCards");
    expect(token).not.toBeNull();

    // Another action or tab changes Card A by hand after the bulk close.
    stateRef.current = {
      ...stateRef.current,
      items: stateRef.current.items.map((item) =>
        item.id === "a" ? { ...item, title: "Card A changed by hand" } : item,
      ),
    };
    kept.recorder.pruneStale({ items: stateRef.current.items, ...getSections() });
    // The copy survives because Card B still matches, and the toast token stays valid.
    const pruned = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)!);
    expect(pruned.title).toBe("1 closed card");
    expect(pruned.payload.entries).toHaveLength(1);
    expect(kept.getKeptActionToken("bulkCards")).toBe(token);

    expect(kept.undoKeptAction("bulkCards", token ?? undefined)).toBe(true);
    const a = stateRef.current.items.find((item) => item.id === "a")!;
    const b = stateRef.current.items.find((item) => item.id === "b")!;
    expect(a.title).toBe("Card A changed by hand");
    expect(a.status).toBe("done");
    expect(b.status).toBe("open");
    expect(b.completedAt).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  });

  it("closes a repeating card and Undo removes its spawned repeat copy", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({
        id: "repeat",
        title: "Water plants",
        nextAction: "Water them.",
        repeatCycle: "daily",
      }),
    ]);
    const beforeIds = stateRef.current.items.map((item) => item.id).sort();
    const payload = actions.bulkCloseItems(["repeat"]);
    if (!payload || payload.kind !== "close") throw new Error("missing bulk close payload");
    const entry = payload.entries[0];
    if (!entry) throw new Error("missing bulk close entry");
    expect(entry.spawnedItem).not.toBeNull();
    const spawnedId = entry.spawnedItem!.id;
    expect(stateRef.current.items.some((item) => item.id === spawnedId)).toBe(true);
    expect(stateRef.current.items.find((item) => item.id === "repeat")?.status).toBe("done");

    const token = kept.getKeptActionToken("bulkCards");
    expect(token).not.toBeNull();
    expect(kept.undoKeptAction("bulkCards", token ?? undefined)).toBe(true);
    expect(stateRef.current.items.some((item) => item.id === spawnedId)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "repeat")?.status).toBe("open");
    expect(stateRef.current.items.map((item) => item.id).sort()).toEqual(beforeIds);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  });

  it("prunes the whole bulk copy when every saved card changed by hand", () => {
    const { stateRef, getSections, kept, actions } = setup([
      makeItem({ id: "a", title: "Card A" }),
      makeItem({ id: "b", title: "Card B" }),
    ]);
    actions.bulkCloseItems(["a", "b"]);
    const token = kept.getKeptActionToken("bulkCards");
    stateRef.current = {
      ...stateRef.current,
      items: stateRef.current.items.map((item) => ({ ...item, title: `${item.title} changed` })),
    };
    kept.recorder.pruneStale({ items: stateRef.current.items, ...getSections() });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(kept.getKeptActionToken("bulkCards")).toBeNull();
    expect(kept.undoKeptAction("bulkCards", token ?? undefined)).toBe(false);
    expect(stateRef.current.items.every((item) => item.status === "done")).toBe(true);
  });
});
