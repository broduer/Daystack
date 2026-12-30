// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeptUndoSlots } from "../components/use-kept-undo-slots";
import type { CardSnoozeUndoPayload } from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import type { Item } from "../lib/types";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
let root: Root | null = null;

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    const active = root;
    root = null;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
});

function snoozedAfter(now: Date, item: Item): Item {
  return {
    ...item,
    status: "snoozed",
    snoozedUntil: new Date(now.getTime() + 12 * HOUR).toISOString(),
  };
}

function snoozePayload(now: Date): CardSnoozeUndoPayload {
  const item = makeScenarioItem(now);
  return {
    kind: "snooze",
    itemId: item.id,
    previous: item,
    after: snoozedAfter(now, item),
  };
}

async function mountSlots(items: Item[]) {
  const dataRef: { current: PantryDataState } = {
    current: {
      items,
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    },
  };
  const captured: { slots: ReturnType<typeof useKeptUndoSlots> | null } = { slots: null };
  function Probe() {
    const slots = useKeptUndoSlots({
      readPantryData: () => dataRef.current,
      applyPantryData: (next) => {
        dataRef.current = next;
      },
    });
    captured.slots = slots;
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await React.act(async () => {
    root!.render(React.createElement(Probe));
  });
  const slots = (): ReturnType<typeof useKeptUndoSlots> => {
    if (!captured.slots) throw new Error("Slots hook not ready");
    return captured.slots;
  };
  return { slots, dataRef };
}

describe("kept Undo slot reasons after a copy leaves the slot", () => {
  it("says changed after pruning clears an action copy and keeps that reason on a retry", async () => {
    const now = new Date();
    const payload = snoozePayload(now);
    const { slots, dataRef } = await mountSlots([payload.after]);
    let token: string | null = null;
    await React.act(async () => {
      expect(slots().record("cardSnooze", payload)).toBe(true);
      token = slots().token("cardSnooze");
    });
    if (!token) throw new Error("Missing saved token");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).not.toBeNull();

    const changed = { ...payload.after, title: "Oat milk" };
    await React.act(async () => {
      dataRef.current = { ...dataRef.current, items: [changed] };
      slots().pruneStale(dataRef.current);
    });

    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(slots().token("cardSnooze")).toBeNull();
    expect(slots().undoWithReason("cardSnooze", token)).toEqual({
      undone: false,
      reason: "changed",
    });
    expect(slots().undoWithReason("cardSnooze", token)).toEqual({
      undone: false,
      reason: "changed",
    });
    expect(slots().undoWithReason("cardSnooze", "other-token")).toEqual({
      undone: false,
      reason: "missing",
    });
    expect(slots().undoWithReason("cardSnooze")).toEqual({
      undone: false,
      reason: "missing",
    });
    expect(dataRef.current.items[0]?.title).toBe("Oat milk");
    expect(dataRef.current.items[0]?.status).toBe("snoozed");
  });

  it("says expired after the 24-hour timer clears an action copy and keeps that reason on a retry", async () => {
    vi.useFakeTimers();
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    const payload = snoozePayload(new Date(base));
    const { slots } = await mountSlots([payload.after]);
    let token: string | null = null;
    await React.act(async () => {
      expect(slots().record("cardSnooze", payload)).toBe(true);
      token = slots().token("cardSnooze");
    });
    if (!token) throw new Error("Missing saved token");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).not.toBeNull();

    vi.setSystemTime(base + 25 * HOUR);
    await React.act(async () => {
      vi.advanceTimersByTime(25 * HOUR);
    });

    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(slots().token("cardSnooze")).toBeNull();
    expect(slots().undoWithReason("cardSnooze", token)).toEqual({
      undone: false,
      reason: "expired",
    });
    expect(slots().undoWithReason("cardSnooze", token)).toEqual({
      undone: false,
      reason: "expired",
    });
  });

  it("keeps the changed reason when Undo refuses because the data changed before pruning", async () => {
    const now = new Date();
    const payload = snoozePayload(now);
    const { slots, dataRef } = await mountSlots([payload.after]);
    let token: string | null = null;
    await React.act(async () => {
      expect(slots().record("cardSnooze", payload)).toBe(true);
      token = slots().token("cardSnooze");
    });
    if (!token) throw new Error("Missing saved token");

    const changed = { ...payload.after, title: "Oat milk" };
    dataRef.current = { ...dataRef.current, items: [changed] };
    let first: ReturnType<ReturnType<typeof useKeptUndoSlots>["undoWithReason"]> | null = null;
    let second: ReturnType<ReturnType<typeof useKeptUndoSlots>["undoWithReason"]> | null = null;
    await React.act(async () => {
      first = slots().undoWithReason("cardSnooze", token!);
    });
    expect(first).toEqual({ undone: false, reason: "changed" });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(dataRef.current.items[0]?.title).toBe("Oat milk");

    await React.act(async () => {
      second = slots().undoWithReason("cardSnooze", token!);
    });
    expect(second).toEqual({ undone: false, reason: "changed" });
    expect(dataRef.current.items[0]?.title).toBe("Oat milk");
    expect(dataRef.current.items[0]?.status).toBe("snoozed");
  });

  it("keeps the replaced reason for an older copy after a newer copy is pruned", async () => {
    const now = new Date();
    const payload = snoozePayload(now);
    const { slots, dataRef } = await mountSlots([payload.after]);
    let olderToken: string | null = null;
    let newerToken: string | null = null;
    await React.act(async () => {
      expect(slots().record("cardSnooze", payload)).toBe(true);
      olderToken = slots().token("cardSnooze");
      expect(slots().record("cardSnooze", payload)).toBe(true);
      newerToken = slots().token("cardSnooze");
    });
    if (!olderToken || !newerToken) throw new Error("Missing saved tokens");
    expect(olderToken).not.toBe(newerToken);

    const changed = { ...payload.after, title: "Oat milk" };
    await React.act(async () => {
      dataRef.current = { ...dataRef.current, items: [changed] };
      slots().pruneStale(dataRef.current);
    });

    expect(slots().undoWithReason("cardSnooze", olderToken)).toEqual({
      undone: false,
      reason: "replaced",
    });
    expect(slots().undoWithReason("cardSnooze", newerToken)).toEqual({
      undone: false,
      reason: "changed",
    });
  });
});
