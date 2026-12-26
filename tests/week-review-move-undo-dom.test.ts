// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { WeekReviewPanel } from "../components/week-review-panel";
import { ToastProvider } from "../components/ui/toast";
import { addDays, toDateInputValue } from "../lib/dates";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { STORAGE_KEY } from "../lib/storage";
import type { Item } from "../lib/types";
import {
  buildKeptUndoBaseStorage,
  makeScenarioItem,
} from "./helpers/kept-undo-scenarios";
import {
  byAria,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 24 * 60 * 60 * 1000;
const roots: Root[] = [];

beforeAll(() => {
  installDialogClosePolyfill();
});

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
});

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function overdueItem(now: Date, id: string, title: string): Item {
  return makeScenarioItem(now, {
    id,
    title,
    dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
    expiresAt: null,
  });
}

function readItems(): Item[] {
  const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
    items?: Item[];
  };
  return parsed.items ?? [];
}

async function mountPanel(items: Item[], now: Date): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(WeekReviewPanel, { items, now }),
      ),
    ),
  );
  roots.push(root);
  return container;
}

function toastButton(toast: HTMLElement, label: string): HTMLButtonElement {
  const match = Array.from(toast.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing toast button: ${label}`);
  return match;
}

describe("Week review single-card kept Undo", () => {
  it("saves a one-card copy for Move to today and toast Undo restores the old date", async () => {
    const now = new Date();
    const item = overdueItem(now, "overdue-a", "Overdue A");
    const oldDueAt = item.dueAt;
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountPanel([item], now);

    await React.act(async () => {
      byAria("Move Overdue A to today", container).click();
    });

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("1 moved card");
    expect(stored.payload.entries.map((entry: { id: string }) => entry.id)).toEqual([
      "overdue-a",
    ]);
    const toast = toastByTitle("Moved to today");
    expect(toast.textContent).toContain("Overdue dates for “Overdue A” are now today.");
    expect(toastButton(toast, "Undo")).toBeTruthy();
    expect(readItems().find((entry) => entry.id === "overdue-a")?.dueAt).not.toBe(oldDueAt);

    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(document.body.textContent).toContain("Move undone");
    expect(document.body.textContent).toContain("“Overdue A” is back on its old date.");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(readItems().find((entry) => entry.id === "overdue-a")?.dueAt).toBe(oldDueAt);
  });

  it("saves a one-card copy for Pick new date and Undo restores both old dates", async () => {
    const now = new Date();
    const oldDueAt = new Date(now.getTime() - 2 * DAY).toISOString();
    const oldExpiresAt = new Date(now.getTime() - DAY).toISOString();
    const item = makeScenarioItem(now, {
      id: "overdue-b",
      title: "Overdue B",
      dueAt: oldDueAt,
      expiresAt: oldExpiresAt,
    });
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountPanel([item], now);

    await React.act(async () => {
      byAria("Pick a new date for Overdue B", container).click();
    });
    const dateInput = document.querySelector<HTMLInputElement>("#reschedule-date");
    if (!dateInput) throw new Error("Reschedule date input is missing");
    await React.act(async () => {
      changeInput(dateInput, toDateInputValue(addDays(now, 2)));
    });
    const form = document.getElementById("reschedule-form");
    if (!(form instanceof HTMLFormElement)) throw new Error("Reschedule form is missing");
    await React.act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("1 moved card");
    const toast = toastByTitle("New date saved");
    expect(toast.textContent).toContain("“Overdue B”");
    const moved = readItems().find((entry) => entry.id === "overdue-b");
    expect(moved?.dueAt).not.toBe(oldDueAt);
    expect(moved?.expiresAt).not.toBe(oldExpiresAt);

    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });

    expect(document.body.textContent).toContain("Move undone");
    const restored = readItems().find((entry) => entry.id === "overdue-b");
    expect(restored?.dueAt).toBe(oldDueAt);
    expect(restored?.expiresAt).toBe(oldExpiresAt);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("refuses an older single-card toast Undo after a newer move replaces the copy", async () => {
    const now = new Date();
    const first = overdueItem(now, "overdue-a", "Overdue A");
    const second = overdueItem(now, "overdue-b", "Overdue B");
    seedStorage(buildKeptUndoBaseStorage(now, [first, second]));
    const container = await mountPanel([first, second], now);

    await React.act(async () => {
      byAria("Move Overdue A to today", container).click();
    });
    const firstToast = toastByTitle("Moved to today");
    await React.act(async () => {
      byAria("Move Overdue B to tomorrow", container).click();
    });
    const secondToast = toastByTitle("New date saved");

    await React.act(async () => {
      toastButton(firstToast, "Undo").click();
    });
    expect(document.body.textContent).toContain("Could not undo move");
    expect(document.body.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();
    const afterRefusal = readItems();
    expect(afterRefusal.find((entry) => entry.id === "overdue-a")?.dueAt).not.toBe(first.dueAt);
    expect(afterRefusal.find((entry) => entry.id === "overdue-b")?.dueAt).not.toBe(second.dueAt);

    await React.act(async () => {
      toastButton(secondToast, "Undo").click();
    });
    expect(document.body.textContent).toContain("Move undone");
    expect(readItems().find((entry) => entry.id === "overdue-b")?.dueAt).toBe(second.dueAt);
    expect(readItems().find((entry) => entry.id === "overdue-a")?.dueAt).not.toBe(first.dueAt);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("saves a one-card copy for the Tomorrow shortcut and toast Undo restores the old date", async () => {
    const now = new Date();
    const item = overdueItem(now, "overdue-c", "Overdue C");
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountPanel([item], now);

    await React.act(async () => {
      byAria("Move Overdue C to tomorrow", container).click();
    });

    const stored = JSON.parse(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)!);
    expect(stored.title).toBe("1 moved card");
    const toast = toastByTitle("New date saved");
    expect(toastButton(toast, "Undo")).toBeTruthy();
    expect(readItems().find((entry) => entry.id === "overdue-c")?.dueAt).not.toBe(item.dueAt);

    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });
    expect(document.body.textContent).toContain("Move undone");
    expect(readItems().find((entry) => entry.id === "overdue-c")?.dueAt).toBe(item.dueAt);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  });

  it("says the Undo copy is missing after its key is removed", async () => {
    const now = new Date();
    const item = overdueItem(now, "overdue-d", "Overdue D");
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountPanel([item], now);

    await React.act(async () => {
      byAria("Move Overdue D to today", container).click();
    });
    const toast = toastByTitle("Moved to today");
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewBulkMove);

    await React.act(async () => {
      toastButton(toast, "Undo").click();
    });
    expect(document.body.textContent).toContain("Could not undo move");
    expect(document.body.textContent).toContain(
      "This Undo copy is no longer available. Nothing changed.",
    );
    expect(readItems().find((entry) => entry.id === "overdue-d")?.dueAt).not.toBe(item.dueAt);
  });
});
