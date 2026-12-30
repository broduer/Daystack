// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { PantryWeekPlanSection } from "../components/pantry-week-plan";
import { ToastProvider } from "../components/ui/toast";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, parsePantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const DAY = 24 * 60 * 60 * 1000;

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

function seedPasta() {
  const now = new Date();
  const pasta = makeScenarioItem(now, {
    id: "pasta",
    title: "Pasta",
    locationHint: "Cupboard",
    quantity: 1,
    unit: "box",
    expiresAt: new Date(now.getTime() + 2 * DAY).toISOString(),
  });
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items: [pasta], reset: emptyReset(now) }),
  );
  return pasta;
}

function buttonByLabel(label: string, scope: ParentNode): HTMLButtonElement {
  const button = scope.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  if (!button) throw new Error(`missing button ${label}`);
  return button;
}

describe("pantry use-it-up week plan UI", () => {
  it("plans the week, adds missing ingredients, and undoes as one counted copy", async () => {
    seedPasta();
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const now = new Date();
    function Probe() {
      const api = useApp();
      captured.api = api;
      return React.createElement(
        "div",
        null,
        React.createElement(PantryWeekPlanSection, { items: api.items, now }),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(AppProvider, null, React.createElement(Probe)),
        ),
      );
    });

    expect(container.textContent).toContain("Use-it-up week plan");
    expect(container.textContent).toContain("Offline");
    expect(container.textContent).toContain("1 row expiring in the next 7 days");
    expect(container.textContent).not.toContain("Week at a glance");

    await React.act(async () => {
      buttonByLabel("Plan use-it-up week", container).click();
      await Promise.resolve();
    });

    expect(captured.api!.weekPlan.days).toBeTruthy();
    expect(Object.values(captured.api!.weekPlan.days).flat()).toEqual(["pasta"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Pasta sauce",
    ]);
    expect(container.textContent).toContain("Week at a glance");
    expect(container.textContent).toContain("Needs Pasta sauce");
    expect(container.textContent).toContain("Pasta sauce · added");
    const copy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(copy?.copy.command).toBe("Week plan (1 row, 1 extra)");
    expect(copy?.copy.notice.message).toContain("kept for Undo for 24 hours");
    expect(parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY)).days).toEqual(
      captured.api!.weekPlan.days,
    );
    const tokenBeforeRepeat = copy?.token;

    // A second Plan tap is a no-op and must not replace the working Undo copy.
    await React.act(async () => {
      buttonByLabel("Plan use-it-up week", container).click();
      await Promise.resolve();
    });
    const copyAfterRepeat = captured.api!.keptUndoActiveCopies.find(
      (entry) => entry.id === "pantryWeekPlan",
    );
    expect(copyAfterRepeat?.token).toBe(tokenBeforeRepeat);
    expect(copyAfterRepeat?.copy.command).toBe("Week plan (1 row, 1 extra)");

    // One Undo puts the plan and shopping list back and clears the single copy.
    await React.act(async () => {
      const outcome = captured.api!.undoKeptCopy("pantryWeekPlan");
      expect(outcome.undone).toBe(true);
    });
    expect(captured.api!.weekPlan.days).toEqual({});
    expect(captured.api!.shoppingExtras.extras).toEqual([]);
    expect(captured.api!.keptUndoActiveCopies.some((entry) => entry.id === "pantryWeekPlan")).toBe(
      false,
    );
    expect(container.textContent).not.toContain("Week at a glance");
  });

  it("shows the empty plan note when nothing expires in the next 7 days", async () => {
    const now = new Date();
    const milk = makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      expiresAt: new Date(now.getTime() + 20 * DAY).toISOString(),
    });
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({ items: [milk], reset: emptyReset(now) }),
    );
    function Probe() {
      const api = useApp();
      return React.createElement(PantryWeekPlanSection, { items: api.items, now });
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(AppProvider, null, React.createElement(Probe)),
        ),
      );
    });
    expect(container.textContent).toContain("No food expires in the next 7 days.");
  });
});
