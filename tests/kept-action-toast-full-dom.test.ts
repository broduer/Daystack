// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { BackupControls } from "../components/backup-controls";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { DueReminderRunner } from "../components/due-reminder-runner";
import { FocusProvider } from "../components/focus-provider";
import { ItemCard } from "../components/item-card";
import { PantryView } from "../components/pantry-view";
import { RepeatQuickMenu } from "../components/repeat-quick-menu";
import { SearchView } from "../components/search-view";
import { SettingsView } from "../components/settings-view";
import { usePantryShopping, type PantryShoppingState } from "../components/use-pantry-shopping";
import { WeekReviewPanel } from "../components/week-review-panel";
import { WeekView } from "../components/week-view";
import { ToastProvider } from "../components/ui/toast";
import { addDays, formatShortDate, fromDateInputValue, toDateInputValue } from "../lib/dates";
import { FOCUS_LOG_STORAGE_KEY, serializeFocusLog, type FocusLogEntry } from "../lib/focus-log";
import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "../lib/kept-undo-keys";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../lib/review-log";
import { applyQuickRepeatAction } from "../lib/repeat-actions";
import { emptyReset, serializeBackup } from "../lib/storage";
import type { ScoredItem } from "../lib/stack";
import {
  buildKeptUndoBaseStorage,
  buildKeptUndoScenario,
  makeScenarioItem,
} from "./helpers/kept-undo-scenarios";
import {
  allowStorageWrites,
  byAria,
  buttonByText,
  expectTruthfulFullStorageToast,
  failAllStorageWrites,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  spyStorageWarnings,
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

const DAY = 24 * 60 * 60 * 1000;
const roots: Root[] = [];
let warnSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeAll(() => {
  installDialogClosePolyfill();
});

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  warnSpy = spyStorageWarnings();
});

afterEach(async () => {
  allowStorageWrites();
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  warnSpy?.mockRestore();
  warnSpy = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function oldCopy(kind: KeptUndoKeyName): string {
  const scenario = buildKeptUndoScenario(kind, new Date(Date.now() - 30 * 60 * 1000));
  return scenario.storage[scenario.copyKey]!;
}

async function mountApp(element: React.ReactElement): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(CalendarSettingsProvider, null, element),
      ),
    ),
  );
  roots.push(root);
  return container;
}

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function confirmDialogButton(label: string): HTMLButtonElement {
  const dialog = document.querySelector("dialog[open]");
  if (!dialog) throw new Error("No open confirm dialog");
  return buttonByText(label, dialog);
}

const REMINDER_ENTRIES: ReminderHistoryEntry[] = [
  {
    id: reminderOccurrenceId("card-1", new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()),
    itemId: "card-1",
    itemTitle: "Card 1",
    dueAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(Date.now() - 60 * 1000).toISOString(),
  },
];

const FOCUS_ENTRIES: FocusLogEntry[] = [
  {
    id: "f-1",
    itemId: "milk",
    itemTitle: "Milk",
    minutes: 25,
    finishedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  },
];

const REVIEW_MOVE: ReviewMoveLogEntry = {
  id: "move-1",
  movedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  itemId: "card-1",
  itemTitle: "Card 1",
  fromDate: "2026-12-20",
  toDate: "2026-12-23",
};

describe("truthful kept Undo toasts when storage is full", () => {
  it("Pantry delete never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [KEPT_UNDO_KEYS.deletedItem]: oldCopy("deletedItem"),
    });
    const container = await mountApp(React.createElement(PantryView));

    failAllStorageWrites();
    await React.act(async () => {
      byAria("Delete Milk from Pantry", container).click();
    });
    await React.act(async () => {
      confirmDialogButton("Delete item").click();
    });

    expectTruthfulFullStorageToast("Deleted · Milk");
  });

  it("restock buy never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { quantity: 1, lowStockThreshold: 2 }),
      ]),
      [KEPT_UNDO_KEYS.restock]: oldCopy("restock"),
    });
    const container = await mountApp(React.createElement(PantryView));

    failAllStorageWrites();
    await React.act(async () => {
      byAria("Buy Milk and add it to the shopping list", container).click();
    });

    expectTruthfulFullStorageToast("Added to shopping list");
  });

  it("restock complete never claims Undo was kept and leaves no stale Undo button", async () => {
    const scenario = buildKeptUndoScenario("restock", previousTime());
    seedStorage(scenario.storage);
    const container = await mountApp(React.createElement(PantryView));

    failAllStorageWrites();
    await React.act(async () => {
      byAria("Complete restock for Milk and add it to stock", container).click();
    });

    expectTruthfulFullStorageToast("Restocked · Milk");
  });

  it("got it on a shopping row never claims Undo was kept", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 0, lowStockThreshold: 1 }),
      ]),
      [KEPT_UNDO_KEYS.shoppingRow]: oldCopy("shoppingRow"),
    });
    const { shopping, act } = await mountShopping(now);

    failAllStorageWrites();
    await act(() => shopping().handleGotShopping(shoppingRow(shopping())));
    expectTruthfulFullStorageToast("Got it · Pasta");
  });

  it("add to Pantry from a shopping row never claims Undo was kept", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 0, lowStockThreshold: 2 }),
      ]),
      [KEPT_UNDO_KEYS.pantryAdd]: oldCopy("pantryAdd"),
    });
    const { shopping, act } = await mountShopping(now);

    failAllStorageWrites();
    await act(() => shopping().handlePantryAdd(shoppingRow(shopping())));
    expectTruthfulFullStorageToast("Added to Pantry · Pasta");
  });

  it("not found on a shopping row never claims Undo was kept", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 0, lowStockThreshold: 1 }),
      ]),
      [KEPT_UNDO_KEYS.shoppingRow]: oldCopy("shoppingRow"),
    });
    const { shopping, act } = await mountShopping(now);

    failAllStorageWrites();
    await act(() => shopping().handleShoppingNotFound(shoppingRow(shopping())));
    expectTruthfulFullStorageToast("Not found · Pasta");
  });

  it("clearing a Not found mark never claims Undo was kept, even with an older row copy", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 0, lowStockThreshold: 1 }),
      ]),
      [KEPT_UNDO_KEYS.shoppingRow]: oldCopy("shoppingRow"),
    });
    const { shopping, act } = await mountShopping(now);

    await act(() => shopping().handleShoppingNotFound(shoppingRow(shopping())));
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingRow)).not.toBeNull();
    const marked = shopping().shopping.find((entry) => entry.group !== "restock");
    if (!marked) throw new Error("marked row missing");

    failAllStorageWrites();
    await act(() => shopping().handleShoppingNotFound(marked));
    expectTruthfulFullStorageToast("Mark cleared · Pasta");
  });

  it("moving a shopping row to next week never claims Undo was kept", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 0, lowStockThreshold: 1 }),
      ]),
      [KEPT_UNDO_KEYS.shoppingRow]: oldCopy("shoppingRow"),
    });
    const { shopping, act } = await mountShopping(now);

    failAllStorageWrites();
    await act(() => shopping().handleMoveShoppingNextWeek(shoppingRow(shopping())));
    expectTruthfulFullStorageToast("Moved to next week · Pasta");
  });

  it("focus history clear never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [], undefined, {
        [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog(FOCUS_ENTRIES),
      }),
      [KEPT_UNDO_KEYS.focusHistory]: oldCopy("focusHistory"),
    });
    const container = await mountApp(
      React.createElement(
        FocusProvider,
        null,
        React.createElement(
          CalendarSettingsProvider,
          null,
          React.createElement(WeekView),
        ),
      ),
    );

    await React.act(async () => {
      buttonByText("Clear focus history", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      confirmDialogButton("Clear history").click();
    });

    expectTruthfulFullStorageToast("Focus history cleared");
  });

  it("reminder history clear never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [], undefined, {
        [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory(REMINDER_ENTRIES),
      }),
      [KEPT_UNDO_KEYS.reminderHistory]: oldCopy("reminderHistory"),
    });
    const container = await mountApp(
      React.createElement(
        FocusProvider,
        null,
        React.createElement(
          CalendarSettingsProvider,
          null,
          React.createElement(SettingsView),
        ),
      ),
    );

    await React.act(async () => {
      buttonByText("Clear history", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      confirmDialogButton("Clear history").click();
    });

    expectTruthfulFullStorageToast("Reminder history cleared");
  });

  it("review move log clear never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [], undefined, {
        [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([REVIEW_MOVE]),
      }),
      [KEPT_UNDO_KEYS.reviewLog]: oldCopy("reviewLog"),
    });
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: [], now }),
    );

    await React.act(async () => {
      buttonByText("Clear move log", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      confirmDialogButton("Clear log").click();
    });

    expectTruthfulFullStorageToast("Move log cleared");
  });

  it("bulk Week review move never claims Undo was kept", async () => {
    const now = new Date();
    const overdue = ["a", "b"].map((id) =>
      makeScenarioItem(now, {
        id: `overdue-${id}`,
        title: `Overdue ${id.toUpperCase()}`,
        dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
        expiresAt: null,
      }),
    );
    seedStorage({
      ...buildKeptUndoBaseStorage(now, overdue),
      [KEPT_UNDO_KEYS.reviewBulkMove]: oldCopy("reviewBulkMove"),
    });
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: overdue, now }),
    );

    await React.act(async () => {
      byAria("Select all overdue cards", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Move selected to today", container).click();
    });

    expectTruthfulFullStorageToast("2 cards moved to today");
  });

  it("single Week review move never claims Undo was kept", async () => {
    const now = new Date();
    const overdue = [
      makeScenarioItem(now, {
        id: "overdue-a",
        title: "Overdue A",
        dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
        expiresAt: null,
      }),
    ];
    seedStorage({
      ...buildKeptUndoBaseStorage(now, overdue),
      [KEPT_UNDO_KEYS.reviewBulkMove]: oldCopy("reviewBulkMove"),
    });
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: overdue, now }),
    );

    failAllStorageWrites();
    await React.act(async () => {
      byAria("Move Overdue A to today", container).click();
    });

    expectTruthfulFullStorageToast("Moved to today");
  });

  it("single Week review reschedule never claims Undo was kept", async () => {
    const now = new Date();
    const overdue = [
      makeScenarioItem(now, {
        id: "overdue-a",
        title: "Overdue A",
        dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
        expiresAt: null,
      }),
    ];
    seedStorage({
      ...buildKeptUndoBaseStorage(now, overdue),
      [KEPT_UNDO_KEYS.reviewBulkMove]: oldCopy("reviewBulkMove"),
    });
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: overdue, now }),
    );

    await React.act(async () => {
      byAria("Pick a new date for Overdue A", container).click();
    });
    const dateInput = document.querySelector<HTMLInputElement>("#reschedule-date");
    if (!dateInput) throw new Error("Reschedule date input is missing");
    await React.act(async () => {
      changeInput(dateInput, toDateInputValue(addDays(now, 2)));
    });
    failAllStorageWrites();
    const form = document.getElementById("reschedule-form");
    if (!(form instanceof HTMLFormElement)) throw new Error("Reschedule form is missing");
    await React.act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expectTruthfulFullStorageToast("New date saved");
  });

  it("bulk Week review reschedule never claims Undo was kept", async () => {
    const now = new Date();
    const overdue = ["a", "b"].map((id) =>
      makeScenarioItem(now, {
        id: `overdue-${id}`,
        title: `Overdue ${id.toUpperCase()}`,
        dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
        expiresAt: null,
      }),
    );
    seedStorage({
      ...buildKeptUndoBaseStorage(now, overdue),
      [KEPT_UNDO_KEYS.reviewBulkMove]: oldCopy("reviewBulkMove"),
    });
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: overdue, now }),
    );

    await React.act(async () => {
      byAria("Select all overdue cards", container).click();
    });
    await React.act(async () => {
      buttonByText("Pick a date for selected", container).click();
    });
    const dateInput = document.querySelector<HTMLInputElement>("#reschedule-date");
    if (!dateInput) throw new Error("Reschedule date input is missing");
    await React.act(async () => {
      changeInput(dateInput, toDateInputValue(addDays(now, 2)));
    });
    failAllStorageWrites();
    const form = document.getElementById("reschedule-form");
    if (!(form instanceof HTMLFormElement)) throw new Error("Reschedule form is missing");
    await React.act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expectTruthfulFullStorageToast("2 cards rescheduled");
  });

  it("bulk Search close never claims Undo was kept", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    seedStorage({
      ...buildKeptUndoBaseStorage(now, items),
      [KEPT_UNDO_KEYS.bulkCards]: oldCopy("bulkCards"),
    });
    const container = await mountApp(React.createElement(SearchView));

    await React.act(async () => {
      buttonByText("Select cards", container).click();
    });
    await React.act(async () => {
      byAria("Select Alpha", container).click();
      byAria("Select Beta", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Close", container).click();
    });

    expectTruthfulFullStorageToast("Closed 2 cards");
  });

  it("bulk Search snooze never claims Undo was kept", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    seedStorage({
      ...buildKeptUndoBaseStorage(now, items),
      [KEPT_UNDO_KEYS.bulkCards]: oldCopy("bulkCards"),
    });
    const container = await mountApp(React.createElement(SearchView));

    await React.act(async () => {
      buttonByText("Select cards", container).click();
    });
    await React.act(async () => {
      byAria("Select Alpha", container).click();
      byAria("Select Beta", container).click();
    });
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Snooze", container).click();
    });

    expectTruthfulFullStorageToast("Snoozed 2 cards");
  });

  it("card Done never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = makeScenarioItem(now);
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.cardComplete]: oldCopy("cardComplete"),
    });
    const entry: ScoredItem = {
      item,
      score: 80,
      bucket: "now",
      reason: { label: "Use it soon", tone: "warn" },
    };
    const container = await mountApp(React.createElement(ItemCard, { entry, now }));

    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Done", container).click();
      await new Promise((resolve) => setTimeout(resolve, 240));
    });

    expectTruthfulFullStorageToast("Done · Milk");
  });

  it("card Split never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = makeScenarioItem(now, { effortMins: 10 });
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.cardSplit]: oldCopy("cardSplit"),
    });
    const entry: ScoredItem = {
      item,
      score: 80,
      bucket: "now",
      reason: { label: "Use it soon", tone: "warn" },
    };
    const container = await mountApp(React.createElement(ItemCard, { entry, now }));

    failAllStorageWrites();
    await React.act(async () => {
      byAria("Split Milk into a 2-minute first step", container).click();
    });

    expectTruthfulFullStorageToast("Split into a 2-minute start");
  });

  it("card Edit never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = makeScenarioItem(now);
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.cardEdit]: oldCopy("cardEdit"),
    });
    const entry: ScoredItem = {
      item,
      score: 80,
      bucket: "now",
      reason: { label: "Use it soon", tone: "warn" },
    };
    const container = await mountApp(React.createElement(ItemCard, { entry, now }));

    await React.act(async () => {
      byAria("Edit Milk", container).click();
    });
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) throw new Error("Edit dialog did not open");
    const titleInput = dialog.querySelector<HTMLInputElement>('input[id$="-title"]')!;
    await React.act(async () => {
      changeInput(titleInput, "Oat milk");
    });
    failAllStorageWrites();
    const form = dialog.querySelector("form");
    if (!form) throw new Error("Edit form is missing");
    await React.act(async () => {
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expectTruthfulFullStorageToast("Card saved");
  });

  it("repeat pause never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = repeatingItem(now, "daily");
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.repeat]: oldCopy("repeat"),
    });
    await mountApp(React.createElement(RepeatQuickMenu, { item, now }));
    await openRepeatMenu(item);

    failAllStorageWrites();
    await React.act(async () => {
      menuItemByText("Pause repeat").click();
    });

    expectTruthfulFullStorageToast("Repeat paused");
  });

  it("repeat resume never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = applyQuickRepeatAction(repeatingItem(now, "daily"), "pause", now).item;
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.repeat]: oldCopy("repeat"),
    });
    await mountApp(React.createElement(RepeatQuickMenu, { item, now }));
    await openRepeatMenu(item);

    failAllStorageWrites();
    await React.act(async () => {
      menuItemByText("Resume repeat").click();
    });

    expectTruthfulFullStorageToast("Repeat resumed");
  });

  it("repeat skip never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = repeatingItem(now, "daily");
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.repeat]: oldCopy("repeat"),
    });
    await mountApp(React.createElement(RepeatQuickMenu, { item, now }));
    await openRepeatMenu(item);

    failAllStorageWrites();
    await React.act(async () => {
      menuItemByText("Skip next").click();
    });

    expectTruthfulFullStorageToast("Skipped to next repeat");
  });

  it("repeat cycle change never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = repeatingItem(now, "daily");
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.repeat]: oldCopy("repeat"),
    });
    await mountApp(React.createElement(RepeatQuickMenu, { item, now }));
    await openRepeatMenu(item);

    await React.act(async () => {
      menuItemByText("Change repeat cycle").click();
    });
    const group = byAria("Change repeat cycle");
    const select = group.querySelector("select")!;
    await React.act(async () => {
      select.value = "weekly";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Save cycle").click();
    });

    expectTruthfulFullStorageToast("Repeat cycle changed");
  });

  it("repeat pause until date never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const item = repeatingItem(now, "daily");
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [item]),
      [KEPT_UNDO_KEYS.repeat]: oldCopy("repeat"),
    });
    await mountApp(React.createElement(RepeatQuickMenu, { item, now }));
    await openRepeatMenu(item);

    await React.act(async () => {
      menuItemByText("Pause until date").click();
    });
    const dateKey = toDateInputValue(addDays(now, 3));
    const group = byAria("Pause repeat until");
    const input = group.querySelector<HTMLInputElement>('input[type="date"]')!;
    await React.act(async () => {
      changeInput(input, dateKey);
    });
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Pause until", group).click();
    });

    const label = formatShortDate(fromDateInputValue(dateKey)!);
    expectTruthfulFullStorageToast(`Repeat paused until ${label}`);
  });

  it("Done from a due reminder never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [KEPT_UNDO_KEYS.cardComplete]: oldCopy("cardComplete"),
    });
    window.history.replaceState({}, "", "/?reminderAction=done&reminderItem=milk");
    failAllStorageWrites();
    await mountApp(
      React.createElement(
        FocusProvider,
        null,
        React.createElement(
          CalendarSettingsProvider,
          null,
          React.createElement(DueReminderRunner),
        ),
      ),
    );

    expectTruthfulFullStorageToast("Done from reminder");
  });

  it("Backup restore never claims Undo was kept and leaves no stale Undo button", async () => {
    const now = new Date();
    const restored = makeScenarioItem(now, { id: "restored-card", title: "Restored card" });
    seedStorage({
      ...buildKeptUndoBaseStorage(now, []),
      [KEPT_UNDO_KEYS.restore]: oldCopy("restore"),
    });
    const raw = serializeBackup({ items: [restored], reset: emptyReset(now) }, now);
    const container = await mountApp(React.createElement(BackupControls));

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([raw], "backup.json", { type: "application/json" });
    if (typeof file.text !== "function") {
      Object.defineProperty(file, "text", { value: async () => raw });
    }
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    await React.act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (!document.querySelector("dialog[open]")) {
      throw new Error("Restore preview dialog did not open");
    }

    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Restore backup", document.querySelector("dialog[open]")!).click();
    });

    expectTruthfulFullStorageToast("Backup restored");
  });
});

function repeatingItem(now: Date, repeatCycle: "daily" | "weekly") {
  return makeScenarioItem(now, {
    repeatCycle,
    dueAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    expiresAt: null,
  });
}

async function openRepeatMenu(item: { title: string }): Promise<void> {
  await React.act(async () => {
    byAria(`Repeat options for ${item.title}`).click();
  });
}

function menuItemByText(text: string): HTMLElement {
  const match = Array.from(
    document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ).find((entry) => entry.textContent?.includes(text));
  if (!match) throw new Error(`Missing menu item: ${text}`);
  return match;
}

function previousTime(): Date {
  return new Date(Date.now() - 30 * 60 * 1000);
}

async function mountShopping(now: Date): Promise<{
  shopping: () => PantryShoppingState;
  act: (work: () => void) => Promise<void>;
}> {
  const latest: { current: PantryShoppingState | null } = { current: null };
  function ShoppingProbe() {
    const state = usePantryShopping(now);
    latest.current = state;
    return null;
  }
  await mountApp(React.createElement(ShoppingProbe));
  return {
    shopping: () => {
      if (!latest.current) throw new Error("shopping hook not ready");
      return latest.current;
    },
    act: async (work) => {
      await React.act(async () => {
        work();
      });
    },
  };
}

function shoppingRow(state: PantryShoppingState) {
  const entry = state.shopping.find((candidate) => candidate.group !== "restock");
  if (!entry) throw new Error("Missing shopping row");
  return entry;
}
