// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { ItemCard } from "../components/item-card";
import { ToastProvider } from "../components/ui/toast";
import { addDays, formatShortDate } from "../lib/dates";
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

describe("recurring card finish count UI", () => {
  it("shows Finished N times with the last date, and the count grows after Done", async () => {
    const now = new Date();
    const dueAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0, 0).toISOString();
    const items = [
      makeScenarioItem(now, {
        id: "plants-done-1",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(now, -14).toISOString(),
        dueAt: null,
        expiresAt: null,
      }),
      makeScenarioItem(now, {
        id: "plants-done-2",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(now, -7).toISOString(),
        dueAt: null,
        expiresAt: null,
      }),
      makeScenarioItem(now, {
        id: "plants",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        dueAt,
        dueTime: "17:00",
        lastDoneAt: addDays(now, -7).toISOString(),
        expiresAt: null,
      }),
    ];
    seedItems(items);
    const captured = { api: null as ReturnType<typeof useApp> | null };

    function ActiveCardProbe() {
      const api = useApp();
      captured.api = api;
      const active = api.items.find(
        (item) => item.status === "open" && item.title === "Water the plants",
      );
      if (!active) return React.createElement("p", null, "No active copy");
      const entry: ScoredItem = {
        item: active,
        score: 80,
        bucket: "now",
        reason: { label: "Due today", tone: "warn" },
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
            React.createElement(CalendarSettingsProvider, null, React.createElement(ActiveCardProbe)),
          ),
        ),
      );
    });

    const line = container.querySelector("[data-repeat-finish-count]");
    expect(line?.textContent).toBe(
      `Finished 2 times · Last ${formatShortDate(addDays(now, -7))}`,
    );
    expect(container.textContent).toContain("Last done:");

    // Completing the open copy saves it as done and spawns a new open copy,
    // so the same series now shows three finished copies.
    await React.act(async () => {
      const active = captured.api!.items.find(
        (item) => item.status === "open" && item.title === "Water the plants",
      )!;
      captured.api!.completeItem(active.id);
      await Promise.resolve();
    });
    const updated = container.querySelector("[data-repeat-finish-count]");
    expect(updated?.textContent).toBe(
      `Finished 3 times · Last ${formatShortDate(now)}`,
    );
    expect(
      captured.api!.items.filter(
        (item) => item.status === "done" && item.title === "Water the plants",
      ),
    ).toHaveLength(3);
  });

  it("keeps separate counts for cards with different titles or categories", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, {
        id: "plants-done-1",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(now, -7).toISOString(),
      }),
      makeScenarioItem(now, {
        id: "plants-done-2",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(now, -14).toISOString(),
      }),
      makeScenarioItem(now, {
        id: "herbs-done-1",
        title: "Water the herbs",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(now, -3).toISOString(),
      }),
      makeScenarioItem(now, {
        id: "plants",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        dueAt: addDays(now, 1).toISOString(),
        lastDoneAt: addDays(now, -7).toISOString(),
      }),
      makeScenarioItem(now, {
        id: "herbs",
        title: "Water the herbs",
        category: "Home",
        repeatCycle: "weekly",
        dueAt: addDays(now, 2).toISOString(),
        lastDoneAt: addDays(now, -3).toISOString(),
      }),
    ];
    seedItems(items);

    function Probe() {
      const api = useApp();
      const plants = api.items.find((item) => item.id === "plants");
      const herbs = api.items.find((item) => item.id === "herbs");
      if (!plants || !herbs) return null;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "div",
          { "data-testid": "plants" },
          React.createElement(ItemCard, {
            entry: {
              item: plants,
              score: 60,
              bucket: "week",
              reason: { label: "This week", tone: "neutral" },
            },
            now,
          }),
        ),
        React.createElement(
          "div",
          { "data-testid": "herbs" },
          React.createElement(ItemCard, {
            entry: {
              item: herbs,
              score: 60,
              bucket: "week",
              reason: { label: "This week", tone: "neutral" },
            },
            now,
          }),
        ),
      );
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
            React.createElement(CalendarSettingsProvider, null, React.createElement(Probe)),
          ),
        ),
      );
    });
    expect(
      container.querySelector('[data-testid="plants"] [data-repeat-finish-count]')?.textContent,
    ).toBe(`Finished 2 times · Last ${formatShortDate(addDays(now, -7))}`);
    expect(
      container.querySelector('[data-testid="herbs"] [data-repeat-finish-count]')?.textContent,
    ).toBe(`Finished 1 time · Last ${formatShortDate(addDays(now, -3))}`);
  });
});
