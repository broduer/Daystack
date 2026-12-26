// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarReminderCard, CalendarSettingsProvider } from "../components/calendar-settings";
import { FocusProvider, useFocus } from "../components/focus-provider";
import { SearchView } from "../components/search-view";
import { WeekView } from "../components/week-view";
import { ToastProvider } from "../components/ui/toast";
import {
  FOCUS_HEATMAP_STORAGE_KEY,
  serializeFocusHeatmapRange,
} from "../lib/focus-heatmap";
import { FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal } from "../lib/focus-goal";
import { CALENDAR_STORAGE_KEY, serializeCalendarSettings } from "../lib/ics-settings";
import {
  SAVED_SEARCHES_STORAGE_KEY,
  parseSavedSearches,
} from "../lib/saved-searches";
import { STORAGE_SAVE_FAILED_TITLE } from "../lib/storage-write";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";
import {
  allowStorageWrites,
  buttonByText,
  expectSharedFullStorageNotice,
  failAllStorageWrites,
  hasToast,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  spyStorageWarnings,
} from "./helpers/storage-full-dom";

const { replaceMock } = vi.hoisted(() => ({ replaceMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: replaceMock,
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

const roots: Root[] = [];
let warnSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeAll(() => {
  installDialogClosePolyfill();
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  replaceMock.mockClear();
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

function changeInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submitButton(button: HTMLButtonElement): void {
  const form = button.form;
  if (!form) throw new Error(`Button "${button.textContent}" is not in a form`);
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

describe("shared storage-full message for other localStorage writers", () => {
  it("shows the full-storage message when a saved search fails, keeps the name, and saves on retry", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
    const { container, root } = await mountAsync(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(SearchView),
        ),
      ),
    );
    roots.push(root);

    const searchInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Search cards"]',
    )!;
    const nameInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Saved search name"]',
    )!;
    await React.act(async () => {
      changeInput(searchInput, "Milk");
      changeInput(nameInput, "Milk run");
    });

    failAllStorageWrites();
    await React.act(async () => {
      submitButton(buttonByText("Save search", container));
    });

    expectSharedFullStorageNotice(STORAGE_SAVE_FAILED_TITLE);
    expect(hasToast("Search saved")).toBe(false);
    expect(window.localStorage.getItem(SAVED_SEARCHES_STORAGE_KEY)).toBeNull();
    expect(
      container.querySelector('button[title^="Apply saved search"]'),
    ).toBeNull();
    expect(nameInput.value).toBe("Milk run");

    allowStorageWrites();
    await React.act(async () => {
      submitButton(buttonByText("Save search", container));
    });

    expect(hasToast("Search saved")).toBe(true);
    const raw = window.localStorage.getItem(SAVED_SEARCHES_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(parseSavedSearches(raw)).toHaveLength(1);
    expect(parseSavedSearches(raw)[0]?.name).toBe("Milk run");
    const chip = container.querySelector<HTMLButtonElement>(
      'button[title="Apply saved search Milk run"]',
    );
    expect(chip).not.toBeNull();
    expect(nameInput.value).toBe("");
  });

  it("shows the full-storage message when the focus goal fails, then saves the same goal on retry", async () => {
    const now = new Date();
    const priorGoal = serializeFocusGoal(30);
    seedStorage(
      buildKeptUndoBaseStorage(now, [], undefined, {
        [FOCUS_GOAL_STORAGE_KEY]: priorGoal,
      }),
    );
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
            React.createElement(
              CalendarSettingsProvider,
              null,
              React.createElement(WeekView),
            ),
          ),
        ),
      ),
    );
    roots.push(root);

    const goalInput = container.querySelector<HTMLInputElement>("#focus-goal-minutes")!;
    expect(goalInput.value).toBe("30");
    await React.act(async () => {
      changeInput(goalInput, "45");
    });

    failAllStorageWrites();
    await React.act(async () => {
      submitButton(buttonByText("Save goal", container));
    });

    expectSharedFullStorageNotice(STORAGE_SAVE_FAILED_TITLE);
    expect(hasToast("Daily goal saved")).toBe(false);
    expect(window.localStorage.getItem(FOCUS_GOAL_STORAGE_KEY)).toBe(priorGoal);
    expect(container.textContent).toContain("Aim for 30 min a day");

    allowStorageWrites();
    await React.act(async () => {
      submitButton(buttonByText("Save goal", container));
    });

    expect(hasToast("Daily goal saved")).toBe(true);
    expect(window.localStorage.getItem(FOCUS_GOAL_STORAGE_KEY)).toBe(
      serializeFocusGoal(45),
    );
    expect(container.textContent).toContain("Aim for 45 min a day");
  });

  it("persists focus goal when the value did not change, so a retry after failure works", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [], undefined, {
        [FOCUS_GOAL_STORAGE_KEY]: serializeFocusGoal(30),
      }),
    );
    let result: boolean | null = null;
    function GoalProbe() {
      const { setGoalMinutes } = useFocus();
      return React.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            result = setGoalMinutes(30);
          },
        },
        "Save same goal",
      );
    }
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
            React.createElement(GoalProbe),
          ),
        ),
      ),
    );
    roots.push(root);

    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Save same goal", container).click();
    });
    expect(result).toBe(false);
    expect(window.localStorage.getItem(FOCUS_GOAL_STORAGE_KEY)).toBe(
      serializeFocusGoal(30),
    );

    allowStorageWrites();
    await React.act(async () => {
      buttonByText("Save same goal", container).click();
    });
    expect(result).toBe(true);
    expect(window.localStorage.getItem(FOCUS_GOAL_STORAGE_KEY)).toBe(
      serializeFocusGoal(30),
    );
  });

  it("shows the full-storage message when the heatmap range fails, keeps the old range, then saves the same choice on retry", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, []));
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
            React.createElement(
              CalendarSettingsProvider,
              null,
              React.createElement(WeekView),
            ),
          ),
        ),
      ),
    );
    roots.push(root);

    expect(buttonByText("30 days", container).getAttribute("aria-pressed")).toBe("true");
    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("90 days", container).click();
    });

    expectSharedFullStorageNotice(STORAGE_SAVE_FAILED_TITLE);
    expect(window.localStorage.getItem(FOCUS_HEATMAP_STORAGE_KEY)).toBeNull();
    expect(container.textContent).toContain("30-day heatmap");
    expect(buttonByText("30 days", container).getAttribute("aria-pressed")).toBe("true");

    allowStorageWrites();
    await React.act(async () => {
      buttonByText("90 days", container).click();
    });

    expect(window.localStorage.getItem(FOCUS_HEATMAP_STORAGE_KEY)).toBe(
      serializeFocusHeatmapRange(90),
    );
    expect(container.textContent).toContain("90-day heatmap");
    expect(buttonByText("90 days", container).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the full-storage message when a calendar reminder fails, keeps the old value, then saves the same choice on retry", async () => {
    seedStorage({});
    const { container, root } = await mountAsync(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            CalendarSettingsProvider,
            null,
            React.createElement(CalendarReminderCard),
          ),
        ),
      ),
    );
    roots.push(root);

    const select = container.querySelector<HTMLSelectElement>("#calendar-reminder-select")!;
    expect(select.value).toBe("0");
    failAllStorageWrites();
    await React.act(async () => {
      select.value = "60";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expectSharedFullStorageNotice(STORAGE_SAVE_FAILED_TITLE);
    expect(window.localStorage.getItem(CALENDAR_STORAGE_KEY)).toBeNull();
    expect(select.value).toBe("0");

    allowStorageWrites();
    await React.act(async () => {
      select.value = "60";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(window.localStorage.getItem(CALENDAR_STORAGE_KEY)).toBe(
      serializeCalendarSettings({ version: 1, reminderMinutes: 60 }),
    );
    expect(select.value).toBe("60");
  });
});
