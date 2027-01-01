// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { PantryWeekPlanSection } from "../components/pantry-week-plan";
import { ToastProvider } from "../components/ui/toast";
import {
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  parsePantryWeekPlan,
  weekPlanDayKeys,
} from "../lib/pantry-week-plan";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";
import { byAria, toastByTitle } from "./helpers/storage-full-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const DAY = 24 * 60 * 60 * 1000;

beforeAll(() => {
  if (typeof HTMLDialogElement === "undefined") return;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function close(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event("close"));
    },
  });
});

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

function seedFood() {
  const now = new Date();
  const pasta = makeScenarioItem(now, {
    id: "pasta",
    title: "Pasta",
    locationHint: "Cupboard",
    quantity: 1,
    unit: "box",
    expiresAt: new Date(now.getTime() + 2 * DAY).toISOString(),
  });
  const rice = makeScenarioItem(now, {
    id: "rice",
    title: "Rice",
    locationHint: "Cupboard",
    quantity: 2,
    unit: "bag",
    expiresAt: new Date(now.getTime() + 20 * DAY).toISOString(),
  });
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items: [pasta, rice], reset: emptyReset(now) }),
  );
  return now;
}

async function click(element: HTMLElement) {
  await React.act(async () => {
    element.click();
    await Promise.resolve();
  });
}

async function select(selectElement: HTMLSelectElement, value: string) {
  await React.act(async () => {
    selectElement.value = value;
    selectElement.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

async function renderSection(now: Date) {
  const captured = { api: null as ReturnType<typeof useApp> | null };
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
  return { container, captured };
}

function toastUndo(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast ${title}`);
  return button;
}

describe("pantry week plan add and remove rows UI", () => {
  it("adds any stocked food by hand, removes a planned row, and undoes each change once", async () => {
    const now = seedFood();
    const { container, captured } = await renderSection(now);
    await click(byAria("Plan use-it-up week", container));

    const addSection = container.querySelector<HTMLElement>("[data-week-plan-add]")!;
    expect(addSection).toBeTruthy();
    const foodSelect = byAria("Food to add to the plan", container) as HTMLSelectElement;
    const daySelect = byAria("Day for the added food", container) as HTMLSelectElement;
    const addButton = byAria("Add row to plan", container) as HTMLButtonElement;
    expect(foodSelect).toBeTruthy();
    expect(daySelect).toBeTruthy();
    expect(addButton.disabled).toBe(true);
    expect(addButton.className).toContain("h-11");
    expect(foodSelect.className).toContain("h-11");
    expect(
      Array.from(foodSelect.options).some((option) => option.textContent?.startsWith("Rice · Expires in ")),
    ).toBe(true);

    const days = weekPlanDayKeys(now);
    const pastaDay = captured.api!.weekPlan.days ? Object.keys(captured.api!.weekPlan.days)[0]! : days[0]!;
    await select(foodSelect, "rice");
    await select(daySelect, pastaDay);
    await React.act(async () => {
      byAria("Add row to plan", container).click();
      await Promise.resolve();
    });

    const addedToast = toastByTitle("Added to plan · Rice");
    expect(addedToast.textContent).toContain("now plans this row.");
    expect(addedToast.textContent).toContain("1 ingredient added to the shopping list.");
    expect(captured.api!.weekPlan.days[pastaDay]).toEqual(["pasta", "rice"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title).sort()).toEqual([
      "Frozen vegetables",
      "Pasta sauce",
    ]);
    expect(container.querySelector('[data-week-plan-row="rice"]')).toBeTruthy();
    expect(addSection.textContent).toContain("No stocked Pantry food is free to add.");
    expect(container.querySelector('button[aria-label="Add row to plan"]')).toBeNull();

    const addCopy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(addCopy?.copy.command).toBe("Week plan (2 rows, 1 extra)");
    await click(toastUndo("Added to plan · Rice"));
    expect(toastByTitle("Week plan undone")).toBeTruthy();
    expect(captured.api!.weekPlan.days[pastaDay]).toEqual(["pasta"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title)).toEqual(["Pasta sauce"]);
    expect(document.activeElement).toBe(addSection);

    // Remove the remaining planned row with a 44px button, then Undo brings it back.
    const removeButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label^="Remove Pasta from"]',
    )!;
    expect(removeButton).toBeTruthy();
    expect(removeButton.className).toContain("min-h-11");
    await click(removeButton);
    const removedToast = toastByTitle("Removed from plan · Pasta");
    expect(removedToast.textContent).toContain("no longer plans this row.");
    expect(removedToast.textContent).toContain("1 ingredient removed from the shopping list.");
    expect(captured.api!.weekPlan.days[pastaDay]).toBeUndefined();
    expect(captured.api!.shoppingExtras.extras).toEqual([]);
    expect(container.querySelector('[data-week-plan-row="pasta"]')).toBeNull();
    const stored = parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY));
    expect(stored.days[pastaDay]).toBeUndefined();

    const removeCopy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(removeCopy?.copy.command).toBe("Week plan (0 rows, 1 extra)");
    expect(document.activeElement).toBe(byAria("Food to add to the plan", container));
    await click(toastUndo("Removed from plan · Pasta"));
    expect(toastByTitle("Week plan undone")).toBeTruthy();
    expect(captured.api!.weekPlan.days[pastaDay]).toEqual(["pasta"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title)).toEqual(["Pasta sauce"]);
  });

  it("shows the manual add form when nothing expires soon and no plan exists", async () => {
    const now = new Date();
    const milk = makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      locationHint: "Fridge",
      quantity: 1,
      unit: "carton",
      expiresAt: new Date(now.getTime() + 20 * DAY).toISOString(),
    });
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({ items: [milk], reset: emptyReset(now) }),
    );
    const { container, captured } = await renderSection(now);
    expect(container.textContent).toContain("No food expires in the next 7 days.");
    expect(container.querySelector('button[aria-label="Plan use-it-up week"]')).toBeNull();
    const addSection = container.querySelector<HTMLElement>("[data-week-plan-add]");
    expect(addSection).toBeTruthy();
    const foodSelect = byAria("Food to add to the plan", container) as HTMLSelectElement;
    expect(
      Array.from(foodSelect.options).some((option) => option.textContent?.startsWith("Milk · Expires in ")),
    ).toBe(true);
    const daySelect = byAria("Day for the added food", container) as HTMLSelectElement;
    const dayKey = weekPlanDayKeys(now)[0]!;
    await select(foodSelect, "milk");
    await select(daySelect, dayKey);
    const addButton = byAria("Add row to plan", container) as HTMLButtonElement;
    expect(addButton.disabled).toBe(false);
    await React.act(async () => {
      addButton.click();
      await Promise.resolve();
    });
    expect(captured.api!.weekPlan.days[dayKey]).toEqual(["milk"]);
    expect(toastByTitle("Added to plan · Milk").textContent).toContain("now plans this row.");
    expect(container.querySelector('[data-week-plan-row="milk"]')).toBeTruthy();
    expect(container.querySelector("[data-week-plan-add]")?.textContent).toContain(
      "No stocked Pantry food is free to add.",
    );
    // No free food remains, so keyboard focus moves to the add section instead of the page body.
    expect(document.activeElement).toBe(container.querySelector("[data-week-plan-add]"));
  });
});
