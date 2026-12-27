// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { CardEditButton } from "../components/card-edit-button";
import { FocusProvider } from "../components/focus-provider";
import { ItemCard } from "../components/item-card";
import { SearchView } from "../components/search-view";
import { TodayView } from "../components/today-view";
import { ToastProvider } from "../components/ui/toast";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { STORAGE_KEY } from "../lib/storage";
import type { ScoredItem } from "../lib/stack";
import type { Item } from "../lib/types";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/search",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const roots: Root[] = [];

beforeAll(() => {
  installDialogClosePolyfill();
});

beforeEach(() => {
  window.history.replaceState({}, "", "/");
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
});

function entryFor(item: Item): ScoredItem {
  return {
    item,
    score: 80,
    bucket: "now",
    reason: { label: "Use it soon", tone: "warn" },
  };
}

async function mountApp(
  element: React.ReactElement,
  options: { focus?: boolean; calendar?: boolean } = {},
): Promise<HTMLDivElement> {
  let inner: React.ReactElement = element;
  if (options.calendar) {
    inner = React.createElement(CalendarSettingsProvider, null, inner);
  }
  if (options.focus) {
    inner = React.createElement(FocusProvider, null, inner);
  }
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(AppProvider, null, inner),
    ),
  );
  roots.push(root);
  return container;
}

function readItems(): Item[] {
  const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
    items?: Item[];
  };
  return parsed.items ?? [];
}

function toastButton(toast: HTMLElement, label: string): HTMLButtonElement {
  const match = Array.from(toast.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing toast button: ${label}`);
  return match;
}

function openDialogs(): HTMLDialogElement[] {
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]"));
}

function dialogButton(dialog: ParentNode, label: string): HTMLButtonElement {
  return buttonByText(label, dialog);
}

async function waitForAct(ms: number): Promise<void> {
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("single-card snooze and wake kept Undo", () => {
  it("keeps a 24-hour Undo for Snooze and puts the card back on the stack", async () => {
    const now = new Date();
    const item = makeScenarioItem(now);
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountApp(
      React.createElement(ItemCard, { entry: entryFor(item), now }),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Snooze Milk until tomorrow morning", container).click();
    });
    await waitForAct(240);

    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze);
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw!) as { payload: { kind: string; itemId: string } };
    expect(stored.payload).toMatchObject({ kind: "snooze", itemId: "milk" });
    expect(readItems()[0]?.status).toBe("snoozed");
    expect(readItems()[0]?.snoozedUntil).toBeTruthy();

    const toast = toastByTitle("Snoozed · Milk");
    expect(toast.textContent).toContain("It comes back tomorrow at");
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(toastByTitle("Snooze undone").textContent).toContain("“Milk” is back on your stack.");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(readItems()[0]?.status).toBe("open");
    expect(readItems()[0]?.snoozedUntil).toBeNull();
  });

  it("keeps a 24-hour Undo for Wake and returns the card to the snoozed list", async () => {
    const now = new Date();
    const snoozedUntil = new Date(now.getTime() + 12 * HOUR).toISOString();
    const item = makeScenarioItem(now, { status: "snoozed", snoozedUntil });
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountApp(
      React.createElement(
        CalendarSettingsProvider,
        null,
        React.createElement(FocusProvider, null, React.createElement(TodayView)),
      ),
      { focus: true },
    );

    await React.act(async () => {
      buttonByText("Wake", container).click();
    });

    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze);
    expect(raw).not.toBeNull();
    expect((JSON.parse(raw!) as { payload: { kind: string } }).payload.kind).toBe("wake");
    expect(readItems()[0]?.status).toBe("open");
    const toast = toastByTitle("Back on the stack · Milk");
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(toastByTitle("Wake undone").textContent).toContain(
      "“Milk” is back on the snoozed list.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(readItems()[0]?.status).toBe("snoozed");
    expect(readItems()[0]?.snoozedUntil).toBe(snoozedUntil);
  });

  it("says the snooze Undo copy is missing after its key is removed", async () => {
    const now = new Date();
    const item = makeScenarioItem(now);
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountApp(
      React.createElement(ItemCard, { entry: entryFor(item), now }),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Snooze Milk until tomorrow morning", container).click();
    });
    await waitForAct(240);
    const toast = toastByTitle("Snoozed · Milk");
    window.localStorage.removeItem(KEPT_UNDO_KEYS.cardSnooze);
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(toastByTitle("Could not undo snooze").textContent).toContain(
      "This Undo copy is no longer available. Nothing changed.",
    );
    expect(readItems()[0]?.status).toBe("snoozed");
  });
});

describe("reason-aware refused Undo toasts for action slots", () => {
  it("tells the user that a newer split replaced the older toast copy", async () => {
    const now = new Date();
    const first = makeScenarioItem(now, { id: "one", title: "Split one", effortMins: 10 });
    const second = makeScenarioItem(now, { id: "two", title: "Split two", effortMins: 10 });
    seedStorage(buildKeptUndoBaseStorage(now, [first, second]));
    const container = await mountApp(
      React.createElement(
        "div",
        null,
        React.createElement(ItemCard, { entry: entryFor(first), now }),
        React.createElement(ItemCard, { entry: entryFor(second), now }),
      ),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Split Split one into a 2-minute first step", container).click();
    });
    const firstToast = toastByTitle("Split into a 2-minute start");
    await React.act(async () => {
      byAria("Split Split two into a 2-minute first step", container).click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSplit)).not.toBeNull();

    await React.act(async () => {
      toastButton(firstToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo split");
    expect(refused.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSplit)).not.toBeNull();
  });
});

describe("delete any saved card with a kept Undo", () => {
  it("deletes a non-Food card from the edit sheet and Undo restores it", async () => {
    const now = new Date();
    const bill = makeScenarioItem(now, {
      id: "bill",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
      dueAt: new Date(now.getTime() + DAY).toISOString(),
    });
    seedStorage(buildKeptUndoBaseStorage(now, [bill]));
    const container = await mountApp(
      React.createElement(CardEditButton, { item: bill }),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Edit Water bill", container).click();
    });
    const editDialog = openDialogs()[0];
    if (!editDialog) throw new Error("Edit dialog did not open");
    await React.act(async () => {
      dialogButton(editDialog, "Delete card").click();
    });
    const confirmDialog = openDialogs().at(-1);
    if (!confirmDialog || confirmDialog === editDialog) {
      throw new Error("Delete confirm dialog did not open");
    }
    expect(confirmDialog.textContent).toContain("Delete Water bill?");
    expect(confirmDialog.textContent).toContain(
      "This removes “Water bill” from this device. You can undo this for 24 hours.",
    );

    await React.act(async () => {
      dialogButton(confirmDialog, "Delete card").click();
    });

    expect(readItems()).toEqual([]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    const toast = toastByTitle("Deleted · Water bill");
    expect(toast.textContent).toContain("Removed from this device. Undo is kept for 24 hours.");
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(toastByTitle("Card restored").textContent).toContain(
      "“Water bill” is back in its old place.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(readItems().map((item) => item.id)).toEqual(["bill"]);
    expect(readItems()[0]?.category).toBe("Money");
  });

  it("keeps the edit sheet and draft when the delete confirmation is canceled", async () => {
    const now = new Date();
    const bill = makeScenarioItem(now, {
      id: "bill",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
    });
    seedStorage(buildKeptUndoBaseStorage(now, [bill]));
    const container = await mountApp(
      React.createElement(CardEditButton, { item: bill }),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Edit Water bill", container).click();
    });
    const editDialog = openDialogs()[0];
    if (!editDialog) throw new Error("Edit dialog did not open");
    const titleInput = editDialog.querySelector<HTMLInputElement>('input[id$="-title"]');
    if (!titleInput) throw new Error("Title input is missing");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await React.act(async () => {
      setter.call(titleInput, "Water bill draft");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await React.act(async () => {
      dialogButton(editDialog, "Delete card").click();
    });
    const confirmDialog = openDialogs().at(-1);
    if (!confirmDialog || confirmDialog === editDialog) {
      throw new Error("Delete confirm dialog did not open");
    }

    await React.act(async () => {
      dialogButton(confirmDialog, "Cancel").click();
    });

    const stillOpen = openDialogs();
    expect(stillOpen).toHaveLength(1);
    expect(stillOpen[0]).toBe(editDialog);
    expect(editDialog.querySelector<HTMLInputElement>('input[id$="-title"]')?.value).toBe(
      "Water bill draft",
    );
    expect(readItems().map((item) => item.id)).toEqual(["bill"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  });

  it("deletes Food from the edit sheet with Pantry wording and Undo restores its stock", async () => {
    const now = new Date();
    const milk = makeScenarioItem(now, { quantity: 2, unit: "L" });
    seedStorage(buildKeptUndoBaseStorage(now, [milk]));
    const container = await mountApp(
      React.createElement(CardEditButton, { item: milk }),
      { calendar: true },
    );

    await React.act(async () => {
      byAria("Edit Milk", container).click();
    });
    const editDialog = openDialogs()[0];
    if (!editDialog) throw new Error("Edit dialog did not open");
    await React.act(async () => {
      dialogButton(editDialog, "Delete card").click();
    });
    const confirmDialog = openDialogs().at(-1);
    if (!confirmDialog || confirmDialog === editDialog) {
      throw new Error("Delete confirm dialog did not open");
    }
    expect(confirmDialog.textContent).toContain(
      "This removes “Milk” and its stock (2 L) from Pantry. Its item history stays. You can undo this for 24 hours.",
    );

    await React.act(async () => {
      dialogButton(confirmDialog, "Delete item").click();
    });

    expect(readItems()).toEqual([]);
    const toast = toastByTitle("Deleted · Milk");
    expect(toast.textContent).toContain(
      "Removed from Pantry. Its item history is kept. Undo is kept for 24 hours.",
    );
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });
    expect(toastByTitle("Item restored").textContent).toContain(
      "The deleted item is back in Pantry.",
    );
    expect(readItems().map((item) => item.id)).toEqual(["milk"]);
    expect(readItems()[0]?.quantity).toBe(2);
  });

  it("deletes selected active and done cards in Search and one Undo brings both back", async () => {
    const now = new Date();
    const milk = makeScenarioItem(now);
    const eggs = makeScenarioItem(now, {
      id: "eggs",
      title: "Eggs",
      unit: null,
      quantity: 6,
      status: "done",
      completedAt: new Date(now.getTime() - HOUR).toISOString(),
    });
    const water = makeScenarioItem(now, {
      id: "water",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
    });
    seedStorage(buildKeptUndoBaseStorage(now, [milk, eggs, water]));
    const container = await mountApp(React.createElement(SearchView), { calendar: true });

    await React.act(async () => {
      buttonByText("Select cards", container).click();
    });
    await React.act(async () => {
      byAria("Select Milk", container).click();
      byAria("Select Eggs", container).click();
    });
    const toolbar = container.querySelector<HTMLElement>('[role="toolbar"]');
    if (!toolbar) throw new Error("Bulk toolbar is missing");
    await React.act(async () => {
      buttonByText("Delete", toolbar).click();
    });
    const confirmDialog = openDialogs().at(-1);
    if (!confirmDialog) throw new Error("Bulk delete confirm dialog did not open");
    expect(confirmDialog.textContent).toContain("Delete 2 cards?");
    expect(confirmDialog.textContent).toContain(
      "This removes the picked cards from this device. You can undo this for 24 hours.",
    );

    await React.act(async () => {
      dialogButton(confirmDialog, "Delete cards").click();
    });

    expect(readItems().map((item) => item.id)).toEqual(["water"]);
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards);
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw!) as {
      title: string;
      payload: { kind: string; entries: Array<{ item: { id: string }; index: number }> };
    };
    expect(stored.title).toBe("2 deleted cards");
    expect(stored.payload.kind).toBe("delete");
    expect(
      stored.payload.entries
        .map((entry) => [entry.item.id, entry.index] as const)
        .sort((a, b) => a[1] - b[1]),
    ).toEqual([
      ["milk", 0],
      ["eggs", 1],
    ]);
    const toast = toastByTitle("Deleted 2 cards");
    expect(toast.textContent).toContain("Removed from this device. Undo is kept for 24 hours.");
    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(toastByTitle("Delete undone").textContent).toContain(
      "The deleted cards are back as they were.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().map((item) => item.id)).toEqual(["milk", "eggs", "water"]);
    expect(readItems().find((item) => item.id === "eggs")?.status).toBe("done");
  });
});
