// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { FocusProvider } from "../components/focus-provider";
import { ItemCard } from "../components/item-card";
import { RepeatSummaryLine } from "../components/repeat-quick-menu";
import { ToastProvider } from "../components/ui/toast";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import { addDays, formatShortDate, toDateInputValue } from "../lib/dates";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { skipNextRepeatDates } from "../lib/repeat";
import { repeatSummaryLine } from "../lib/repeat-actions";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { ScoredItem } from "../lib/stack";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

beforeEach(() => {
  window.localStorage.clear();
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
});

function seedItems(items: ReturnType<typeof makeScenarioItem>[]) {
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items, reset: emptyReset(new Date()) }),
  );
}

function buttonByLabel(label: string, scope: ParentNode): HTMLButtonElement | null {
  return scope.querySelector(`button[aria-label="${label}"]`);
}

async function renderWithApp(node: React.ReactElement, captured?: { api: ReturnType<typeof useApp> | null }) {
  function Probe() {
    const api = useApp();
    if (captured) captured.api = api;
    return node;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(
      React.createElement(
        AppProvider,
        null,
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            FocusProvider,
            null,
            React.createElement(CalendarSettingsProvider, null, React.createElement(Probe)),
          ),
        ),
      ),
    );
  });
  return container;
}

describe("recurring card last-done and next-due lines UI", () => {
  it("shows the last-done and next-due line on a card, skips this cycle with one tap, and keeps one Undo copy", async () => {
    const now = new Date();
    const lastDoneAt = addDays(now, -7).toISOString();
    const active = makeScenarioItem(now, {
      id: "plants",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      dueAt: addDays(now, 4).toISOString(),
      dueTime: "17:00",
      lastDoneAt,
    });
    seedItems([active]);
    const captured = { api: null as ReturnType<typeof useApp> | null };

    function CardProbe() {
      const api = useApp();
      captured.api = api;
      const item = api.items.find((entry) => entry.id === "plants") ?? active;
      const entry: ScoredItem = {
        item,
        score: 80,
        bucket: "now",
        reason: { label: "Due soon", tone: "warn" },
      };
      return React.createElement(ItemCard, { entry, now });
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              FocusProvider,
              null,
              React.createElement(CalendarSettingsProvider, null, React.createElement(CardProbe)),
            ),
          ),
        ),
      );
    });

    const lineBefore = repeatSummaryLine(active, now)!;
    expect(lineBefore).toContain(`Last done: ${formatShortDate(addDays(now, -7))}`);
    expect(lineBefore).toContain("Next date:");
    expect(container.textContent).toContain(lineBefore);
    const skipButton = buttonByLabel("Skip this cycle for Water the plants", container);
    if (!skipButton) throw new Error("missing skip button");
    expect(skipButton.disabled).toBe(false);
    expect(skipButton.className).toContain("min-h-11");
    expect(skipButton.textContent).toBe("Skip this cycle");

    await React.act(async () => {
      skipButton.click();
      await Promise.resolve();
    });

    const skipped = captured.api!.items.find((item) => item.id === "plants")!;
    expect(skipped.dueAt).toBe(skipNextRepeatDates(active, now)!.dueAt);
    expect(skipped.lastDoneAt).toBe(lastDoneAt);
    expect(toDateInputValue(new Date(skipped.dueAt ?? ""))).toBe(
      toDateInputValue(addDays(new Date(active.dueAt!), 7)),
    );
    expect(document.body.textContent).toContain("Skipped this cycle");
    expect(document.body.textContent).toContain(repeatSummaryLine(skipped, now)!);
    expect(container.textContent).toContain(
      `Last done: ${formatShortDate(addDays(now, -7))}`,
    );

    const copies = captured.api!.keptUndoActiveCopies.filter((entry) => entry.id === "repeat");
    expect(copies).toHaveLength(1);
    expect(copies[0]?.copy.command).toBe("Repeat change for “Water the plants”");
    expect(copies[0]?.copy.notice.message).toContain("kept for Undo for 24 hours");
    const recovery = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), now).find(
      (entry) => entry.id === "repeat",
    );
    expect(recovery?.restores).toBe(
      "Repeat schedule for “Water the plants” from before skipping to the next repeat",
    );

    // One Undo puts the due date back and clears the single copy.
    await React.act(async () => {
      const outcome = captured.api!.undoKeptCopy("repeat");
      expect(outcome.undone).toBe(true);
    });
    const restored = captured.api!.items.find((item) => item.id === "plants")!;
    expect(restored.dueAt).toBe(active.dueAt);
    expect(restored.lastDoneAt).toBe(lastDoneAt);
    expect(captured.api!.keptUndoActiveCopies.some((entry) => entry.id === "repeat")).toBe(false);
    expect(container.textContent).toContain(lineBefore);
  });

  it("shows the line on done cards, disables skip while paused, and hides it for plain cards", async () => {
    const now = new Date();
    const completedAt = addDays(now, -2).toISOString();
    const lastDoneAt = addDays(now, -9).toISOString();
    const done = makeScenarioItem(now, {
      id: "done-repeat",
      title: "Clean the filter",
      repeatCycle: "monthly",
      status: "done",
      completedAt,
      dueAt: addDays(now, -1).toISOString(),
    });
    const paused = makeScenarioItem(now, {
      id: "paused-repeat",
      title: "Water the herbs",
      repeatCycle: "weekly",
      dueAt: addDays(now, 3).toISOString(),
      repeatPaused: true,
      repeatPausedBy: "you",
      lastDoneAt,
    });
    const plain = makeScenarioItem(now, {
      id: "plain",
      title: "Plain card",
      repeatCycle: "none",
      dueAt: addDays(now, 1).toISOString(),
    });
    seedItems([done, paused, plain]);

    function LinesProbe() {
      const api = useApp();
      const byId = (id: string, fallback: typeof done) =>
        api.items.find((item) => item.id === id) ?? fallback;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "div",
          { "data-testid": "done" },
          React.createElement(RepeatSummaryLine, { item: byId("done-repeat", done), now }),
        ),
        React.createElement(
          "div",
          { "data-testid": "paused" },
          React.createElement(RepeatSummaryLine, { item: byId("paused-repeat", paused), now }),
        ),
        React.createElement(
          "div",
          { "data-testid": "plain" },
          React.createElement(RepeatSummaryLine, { item: byId("plain", plain), now }),
        ),
      );
    }

    const container = await renderWithApp(React.createElement(LinesProbe));
    const doneBox = container.querySelector('[data-testid="done"]') as HTMLElement;
    const doneLine = repeatSummaryLine(done, now)!;
    expect(doneLine).toContain(`Last done: ${formatShortDate(addDays(now, -2))}`);
    expect(doneBox.textContent).toContain(doneLine);
    expect(buttonByLabel("Skip this cycle for Clean the filter", doneBox)).toBeNull();

    const pausedBox = container.querySelector('[data-testid="paused"]') as HTMLElement;
    expect(pausedBox.textContent).toContain(`Last done: ${formatShortDate(addDays(now, -9))}`);
    expect(pausedBox.textContent).toContain("Paused by you");
    const pausedSkip = buttonByLabel("Skip this cycle for Water the herbs", pausedBox);
    if (!pausedSkip) throw new Error("missing paused skip button");
    expect(pausedSkip.disabled).toBe(true);
    expect(pausedSkip.title).toBe("Resume the repeat before skipping");

    const plainBox = container.querySelector('[data-testid="plain"]') as HTMLElement;
    expect(plainBox.querySelector("[data-repeat-summary]")).toBeNull();
    expect(plainBox.textContent).toBe("");
    expect(buttonByLabel("Skip this cycle for Plain card", plainBox)).toBeNull();
  });
});
