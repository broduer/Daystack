// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { FocusProvider } from "../components/focus-provider";
import { ToastProvider } from "../components/ui/toast";
import { WeekView } from "../components/week-view";
import { addDays, formatShortDate, toDateInputValue } from "../lib/dates";
import { getWeekDays } from "../lib/week";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, applyCookWeekPlanDay, serializePantryWeekPlan, weekPlanDayKeys, weekPlanStartKey } from "../lib/pantry-week-plan";
import { createPantryWeekPlanUndoRecord, pantryWeekPlanUndoStore, PANTRY_WEEK_PLAN_UNDO_STORAGE_KEY } from "../lib/kept-action-undo";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { serializeReviewMoveLog, REVIEW_MOVE_LOG_STORAGE_KEY } from "../lib/review-log";
import {
  parseWeekDigestArchive,
  WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
} from "../lib/week-digest-archive";
import {
  buttonByText,
  byAria,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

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
  usePathname: () => "/week",
}));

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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mountWeek(): Promise<{ container: HTMLDivElement; root: Root }> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(
          FocusProvider,
          null,
          React.createElement(CalendarSettingsProvider, null, React.createElement(WeekView)),
        ),
      ),
    ),
  );
  roots.push(root);
  return { container, root };
}

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!dialog) throw new Error("Missing open dialog");
  return dialog;
}

function seedWeek() {
  const now = new Date();
  const yesterday = addDays(now, -1);
  const items = [
    makeScenarioItem(now, {
      id: "overdue",
      title: "Overdue bill",
      category: "Money",
      dueAt: yesterday.toISOString(),
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "today",
      title: "Today call",
      dueAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17).toISOString(),
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "soup",
      title: "Saved soup",
      status: "done",
      completedAt: now.toISOString(),
      expiresAt: addDays(now, 2).toISOString(),
      estimatedValue: 12.5,
      quantity: 0,
    }),
  ];
  const log = [
    {
      id: "move-1",
      movedAt: now.toISOString(),
      itemId: "overdue",
      itemTitle: "Overdue bill",
      fromDate: toDateInputValue(yesterday),
      toDate: toDateInputValue(now),
    },
  ];
  seedStorage({
    ...buildKeptUndoBaseStorage(now, items),
    [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog(log),
  });
  const days = getWeekDays(now);
  return `${formatShortDate(days[0]!.date)} – ${formatShortDate(days[6]!.date)}`;
}

describe("Week digest copy and archive UI", () => {
  it("includes the live plan in the preview, print sheet, copied text, and saved snapshot", async () => {
    const now = new Date();
    const pasta = makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 2 });
    const dayKey = weekPlanDayKeys(now)[0]!;
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [pasta]),
      [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan({
        version: 1, startKey: weekPlanStartKey(now), days: { [dayKey]: ["pasta"] },
      }),
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await mountWeek();
    await React.act(async () => { byAria("Open week digest print sheet", document.body).click(); });
    const dialog = openDialog();
    const preview = dialog.querySelector('[aria-label="Week plan summary"]');
    expect(preview?.textContent).toContain("Use-it-up Pasta");
    expect(preview?.textContent).toContain("Missing ingredients: Pasta sauce");
    expect(preview?.textContent).toContain("Recorded cooked food rows this week: 0");
    expect(dialog.querySelector("[data-print-week-digest]")?.textContent).toContain("Use-it-up Pasta");
    await React.act(async () => { buttonByText("Copy as text", dialog).click(); await Promise.resolve(); });
    expect(writeText.mock.calls[0]?.[0]).toContain("Missing ingredients: Pasta sauce");
    await React.act(async () => { buttonByText("Save digest", dialog).click(); });
    const saved = parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY));
    expect(saved.entries[0]?.digest.weekPlan?.days[0]).toMatchObject({ id: dayKey, detail: "Use-it-up Pasta · 1 serving" });
    expect(saved.entries[0]?.digest.weekPlan?.missingIngredients).toEqual(["Pasta sauce"]);
    const details = Array.from(dialog.querySelectorAll<HTMLDetailsElement>('[data-week-digest-archive-entry] details'))
      .find((entry) => entry.querySelector("summary")?.textContent?.includes("Saved week plan"));
    expect(details?.querySelector("summary")?.textContent).toContain("Saved week plan");
    expect(details?.textContent).toContain("Use-it-up Pasta");
  });
  it("shows only a usable Cooked Undo and freezes its count in the snapshot", async () => {
    const now = new Date();
    const pasta = makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 3 });
    const dayKey = weekPlanDayKeys(now)[0]!;
    const base = {
      items: [pasta], itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(),
      shoppingExtras: emptyShoppingExtras(), weekPlan: { version: 1 as const, startKey: weekPlanStartKey(now), days: { [dayKey]: ["pasta"] } },
    };
    const cooked = applyCookWeekPlanDay(base, dayKey, now, () => "cooked-history");
    if (!cooked.ok) throw new Error("cook failed");
    const rawUndo = pantryWeekPlanUndoStore.serialize(createPantryWeekPlanUndoRecord({ change: cooked.change }, now));
    seedStorage({
      ...buildKeptUndoBaseStorage(now, cooked.data.items, cooked.data),
      [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan(cooked.data.weekPlan),
      [PANTRY_WEEK_PLAN_UNDO_STORAGE_KEY]: rawUndo,
    });
    await mountWeek();
    await React.act(async () => { byAria("Open week digest print sheet", document.body).click(); });
    const dialog = openDialog();
    expect(dialog.querySelector('[aria-label="Week plan summary"]')?.textContent).toContain("Recorded cooked food rows this week: 1");
    await React.act(async () => { buttonByText("Save digest", dialog).click(); });
    const saved = parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY));
    expect(saved.entries[0]?.digest.weekPlan?.cookedCount).toBe(1);
  });

  it("copies plain text, saves and updates the week, removes with Undo, and keeps the archive over reload", async () => {
    const weekRangeLabel = seedWeek();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await mountWeek();
    await React.act(async () => {
      byAria("Open week digest print sheet", document.body).click();
      await Promise.resolve();
    });
    let dialog = openDialog();
    expect(dialog.textContent).toContain("0 of 4");
    expect(dialog.textContent).toContain("No saved digests yet.");

    const copyButton = buttonByText("Copy as text", dialog);
    expect(copyButton.className).toContain("h-11");
    await React.act(async () => {
      copyButton.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = String(writeText.mock.calls[0]?.[0] ?? "");
    expect(copied).toContain("Daystack week digest");
    expect(copied).toContain("Overdue (1)");
    expect(copied).toContain("- Overdue bill: Overdue by 1 day");
    expect(copied).toContain("Food saved");
    expect(copied).toContain("$12.50 estimated food saved from waste.");
    expect(copied).toContain("Move log (1)");
    expect(copied).not.toMatch(/https?:\/\//);
    expect(toastByTitle("Digest copied").textContent).toContain("plain-text digest");
    const copiedStatus = dialog.querySelector<HTMLElement>('[data-week-digest-status="success"]');
    expect(copiedStatus?.textContent).toContain("Digest copied");
    expect(document.activeElement).toBe(copiedStatus);

    // Save the digest to the local archive.
    const saveButton = buttonByText("Save digest", dialog);
    expect(saveButton.className).toContain("h-11");
    await React.act(async () => {
      saveButton.click();
      await Promise.resolve();
    });
    expect(toastByTitle("Digest saved").textContent).toContain("up to 4 weekly digests");
    expect(dialog.querySelector("[data-week-digest-status]")?.textContent).toContain("Digest saved");
    expect(document.activeElement).toBe(dialog.querySelector("[data-week-digest-status]"));
    expect(dialog.textContent).toContain("1 of 4");
    expect(dialog.textContent).toContain("This week");
    expect(dialog.textContent).toContain("1 overdue · 1 due · 1 loop closed · $12.50 saved · 1 move");
    let stored = parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY));
    expect(stored.entries).toHaveLength(1);
    expect(stored.entries[0]?.digest.rangeLabel).toBe(weekRangeLabel);

    // Saving again updates the same week instead of adding a second row.
    await React.act(async () => {
      buttonByText("Save digest", dialog).click();
      await Promise.resolve();
    });
    expect(toastByTitle("Digest updated").textContent).toContain("updated");
    expect(dialog.querySelector("[data-week-digest-status]")?.textContent).toContain("Digest updated");
    expect(dialog.querySelectorAll("[data-week-digest-archive-entry]")).toHaveLength(1);
    stored = parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY));
    expect(stored.entries).toHaveLength(1);

    // Remove the saved digest, then use the inline Undo inside the sheet to put it back.
    const removeButton = dialog.querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove saved digest for"]',
    )!;
    expect(removeButton).toBeTruthy();
    expect(removeButton.className).toContain("min-h-11");
    await React.act(async () => {
      removeButton.click();
      await Promise.resolve();
    });
    expect(toastByTitle("Saved digest removed").textContent).toContain("is removed from this device");
    expect(dialog.querySelectorAll("[data-week-digest-archive-entry]")).toHaveLength(0);
    expect(parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).entries).toHaveLength(0);
    const undoRow = dialog.querySelector<HTMLElement>("[data-week-digest-undo]");
    expect(undoRow?.textContent).toContain("from the archive");
    expect(dialog.querySelector("[data-week-digest-status]")?.textContent).toContain("removed");
    const undo = byAria("Undo removing saved digest", dialog) as HTMLButtonElement;
    expect(undo.className).toContain("min-h-11");
    expect(document.activeElement).toBe(undo);
    await React.act(async () => {
      undo.click();
      await Promise.resolve();
    });
    expect(toastByTitle("Saved digest restored").textContent).toContain("is back");
    expect(dialog.querySelector("[data-week-digest-status]")?.textContent).toContain("restored");
    expect(document.activeElement).toBe(dialog.querySelector("[data-week-digest-status]"));
    expect(dialog.querySelector("[data-week-digest-undo]")).toBeNull();
    expect(dialog.querySelectorAll("[data-week-digest-archive-entry]")).toHaveLength(1);
    expect(parseWeekDigestArchive(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).entries).toHaveLength(1);

    // Unmount and mount again: the saved digest is still on this device.
    const firstRoot = roots.pop()!;
    await React.act(async () => {
      firstRoot.unmount();
    });
    document.body.innerHTML = "";
    await mountWeek();
    await React.act(async () => {
      byAria("Open week digest print sheet", document.body).click();
      await Promise.resolve();
    });
    dialog = openDialog();
    expect(dialog.textContent).toContain("1 of 4");
    expect(dialog.querySelectorAll("[data-week-digest-archive-entry]")).toHaveLength(1);
    expect(dialog.textContent).toContain(weekRangeLabel);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses to overwrite another tab's digest when undoing a removal", async () => {
    seedWeek();
    await mountWeek();
    await React.act(async () => { byAria("Open week digest print sheet", document.body).click(); });
    const dialog = openDialog();
    await React.act(async () => { buttonByText("Save digest", dialog).click(); });
    await React.act(async () => { dialog.querySelector<HTMLButtonElement>('button[aria-label^="Remove saved digest for"]')!.click(); });
    const newer = { version: 1, entries: [{ id: "newer", savedAt: new Date().toISOString(), digest: {
      rangeLabel: "New week", madeLabel: "Today", overdue: [], dueThisWeek: [], loopsClosed: [], savings: 0,
      savingsLabel: "$0", moveLog: [], counts: { overdue: 0, dueThisWeek: 0, loopsClosed: 0, moveLog: 0 },
    } }] };
    const raw = JSON.stringify(newer);
    window.localStorage.setItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, raw);
    await React.act(async () => { (byAria("Undo removing saved digest", dialog) as HTMLButtonElement).click(); });
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(raw);
    expect(dialog.querySelector('[data-week-digest-status="danger"]')?.textContent).toContain("changed");
  });

  it("keeps the archive unchanged and says so when browser storage refuses the save", async () => {
    seedWeek();
    await mountWeek();
    await React.act(async () => {
      byAria("Open week digest print sheet", document.body).click();
      await Promise.resolve();
    });
    const dialog = openDialog();
    const originalSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY) throw new Error("QuotaExceededError");
      originalSetItem.call(this, key, value);
    });
    await React.act(async () => {
      buttonByText("Save digest", dialog).click();
      await Promise.resolve();
    });
    expect(toastByTitle("Could not save digest").textContent).toContain("Nothing changed");
    const dangerStatus = dialog.querySelector<HTMLElement>('[data-week-digest-status="danger"]');
    expect(dangerStatus?.textContent).toContain("Could not save digest");
    expect(dangerStatus?.getAttribute("role")).toBe("alert");
    expect(dialog.textContent).toContain("0 of 4");
    expect(dialog.querySelectorAll("[data-week-digest-archive-entry]")).toHaveLength(0);
    expect(window.localStorage.getItem(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBeNull();
  });
});
