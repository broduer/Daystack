// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CardEditDialog } from "../components/card-edit-button";
import { DraftCard } from "../components/draft-card";
import { ToastProvider } from "../components/ui/toast";
import { fromDateInputValue, parseIso, toDateInputValue } from "../lib/dates";
import { quickDateShortcutKey } from "../lib/quick-dates";
import { parsePersisted, STORAGE_KEY } from "../lib/storage";
import type { Item, ItemDraft } from "../lib/types";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  installDialogClosePolyfill();
});

const roots: Root[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    React.act(() => root.unmount());
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function inputByLabel(scope: ParentNode, labelText: string): HTMLInputElement {
  const label = Array.from(scope.querySelectorAll("label")).find(
    (entry) => entry.textContent?.trim() === labelText,
  );
  if (!label?.htmlFor) throw new Error(`Missing label: ${labelText}`);
  const input = scope.querySelector<HTMLInputElement>(`#${label.htmlFor}`);
  if (!input) throw new Error(`Missing input for label: ${labelText}`);
  return input;
}

describe("quick due-date chips in the card edit sheet", () => {
  it("fills and clears the due date, then saves the picked date", async () => {
    const now = new Date();
    const item: Item = makeScenarioItem(now, {
      id: "call-landlord",
      title: "Call the landlord",
      category: "Home",
      expiresAt: null,
      dueAt: null,
      dueTime: null,
      locationHint: null,
      quantity: 1,
      unit: null,
      lowStockThreshold: null,
    });
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const onClose = vi.fn();
    const { root } = await mountAsync(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(CardEditDialog, { item, onClose }),
        ),
      ),
    );
    roots.push(root);

    const dialog = document.querySelector("dialog[open]");
    if (!dialog) throw new Error("Edit sheet did not open");
    const dueInput = inputByLabel(dialog, "Due date");
    const chips = byAria("Quick due dates", dialog);
    expect(dueInput.value).toBe("");
    expect(Array.from(chips.querySelectorAll("button")).map((button) => button.textContent)).not.toContain(
      "Clear date",
    );

    await React.act(async () => {
      buttonByText("Tomorrow", chips).click();
    });
    expect(dueInput.value).toBe(quickDateShortcutKey("tomorrow", now));
    expect(buttonByText("Tomorrow", chips).getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("Clear date", chips)).toBeTruthy();

    await React.act(async () => {
      buttonByText("Clear date", chips).click();
    });
    expect(dueInput.value).toBe("");
    expect(Array.from(chips.querySelectorAll("button")).map((button) => button.textContent)).not.toContain(
      "Clear date",
    );

    await React.act(async () => {
      buttonByText("Next Monday", chips).click();
    });
    const expectedKey = quickDateShortcutKey("next-monday", now);
    expect(dueInput.value).toBe(expectedKey);

    await React.act(async () => {
      buttonByText("Save changes", dialog).click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    const saved = parsePersisted(window.localStorage.getItem(STORAGE_KEY), now);
    const savedItem = saved?.items.find((entry) => entry.id === "call-landlord");
    expect(savedItem?.dueAt).toBeTruthy();
    expect(toDateInputValue(parseIso(savedItem!.dueAt!)!)).toBe(expectedKey);
  });
});

describe("quick due-date chips in Dump review", () => {
  it("shows the chips in the draft editor and saves the picked due date", async () => {
    const now = new Date();
    const draft: ItemDraft = {
      title: "Book the dentist",
      category: "Errand",
      nextAction: "Call in the morning.",
      dueAt: null,
      dueTime: null,
      expiresAt: null,
      amount: null,
      effortMins: 5,
      locationHint: null,
      repeatCycle: "none",
      quantity: 1,
      confidence: 0.9,
      unit: null,
      lowStockThreshold: null,
      estimatedValue: null,
    };
    const onChange = vi.fn();
    const { container, root } = await mountAsync(
      React.createElement(DraftCard, {
        draft,
        index: 0,
        total: 1,
        now,
        onChange,
        onRemove: vi.fn(),
      }),
    );
    roots.push(root);

    await React.act(async () => {
      buttonByText("Edit details", container).click();
    });

    const dueInput = inputByLabel(container, "Due date");
    const chips = byAria("Quick due dates for draft 1", container);
    expect(dueInput.value).toBe("");

    await React.act(async () => {
      buttonByText("In a week", chips).click();
    });
    const expectedKey = quickDateShortcutKey("in-a-week", now);
    expect(dueInput.value).toBe(expectedKey);
    expect(buttonByText("In a week", chips).getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("Clear date", chips)).toBeTruthy();

    await React.act(async () => {
      buttonByText("Save changes", container).click();
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0] as ItemDraft;
    expect(next.dueAt).toBe(fromDateInputValue(expectedKey)?.toISOString());
  });
});
