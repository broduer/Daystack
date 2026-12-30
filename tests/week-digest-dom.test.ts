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
import { addDays, toDateInputValue } from "../lib/dates";
import { serializeReviewMoveLog, REVIEW_MOVE_LOG_STORAGE_KEY } from "../lib/review-log";
import {
  buttonByText,
  byAria,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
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
let originalPrint: typeof window.print;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  originalPrint = window.print;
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
  window.print = originalPrint;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mountWeek(): Promise<HTMLDivElement> {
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
  return container;
}

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!dialog) throw new Error("Missing open dialog");
  return dialog;
}

describe("Week digest print sheet UI", () => {
  it("opens a plain local summary and prints it without network calls", async () => {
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
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const print = vi.fn();
    window.print = print;

    const container = await mountWeek();
    await React.act(async () => {
      byAria("Open week digest print sheet", container).click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("Week digest print sheet");
    expect(dialog.textContent).toContain("Plain Week summary made on this device.");
    expect(dialog.textContent).toContain("Overdue (1)");
    expect(dialog.textContent).toContain("Overdue bill");
    expect(dialog.textContent).toContain("Due this week (1)");
    expect(dialog.textContent).toContain("Today call");
    expect(dialog.textContent).toContain("Loops closed (1)");
    expect(dialog.textContent).toContain("Saved soup");
    expect(dialog.textContent).toContain("$12.50");
    expect(dialog.textContent).toContain("Move log (1)");
    expect(dialog.textContent).toContain("Overdue bill");

    const sheet = dialog.querySelector<HTMLElement>("[data-print-week-digest]")!;
    expect(sheet.hasAttribute("data-print-sheet")).toBe(true);
    expect(sheet.textContent).toContain("Daystack week digest");
    expect(sheet.textContent).toContain("Overdue (1)");
    expect(sheet.querySelectorAll("li").length).toBeGreaterThanOrEqual(3);

    await React.act(async () => {
      buttonByText("Print digest", dialog).click();
    });
    expect(print).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/https?:\/\//);
  });
});
