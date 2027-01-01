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
