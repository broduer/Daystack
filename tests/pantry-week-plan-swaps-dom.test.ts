// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { PantryWeekPlanSection } from "../components/pantry-week-plan";
import { ToastProvider } from "../components/ui/toast";
import { addDays, toDateInputValue } from "../lib/dates";
import {
  buildPantryWeekPlanView,
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  parsePantryWeekPlan,
  weekPlanDayKeys,
} from "../lib/pantry-week-plan";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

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
  const bread = makeScenarioItem(now, {
    id: "bread",
    title: "Bread",
    locationHint: "Cupboard",
    quantity: 1,
    unit: "loaf",
    expiresAt: new Date(now.getTime() + 4 * DAY).toISOString(),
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
    serializePersisted({ items: [pasta, bread, rice], reset: emptyReset(now) }),
  );
  return now;
}

function buttonByLabel(label: string, scope: ParentNode): HTMLButtonElement {
  const button = scope.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  if (!button) throw new Error(`missing button ${label}`);
  return button;
}

function buttonByText(text: string, scope: ParentNode): HTMLButtonElement {
  const button = Array.from(scope.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) throw new Error(`missing button with text ${text}`);
  return button;
}

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector("dialog[open]") as HTMLDialogElement | null;
  if (!dialog) throw new Error("missing open dialog");
  return dialog;
}

async function selectOption(select: HTMLSelectElement, value: string) {
  await React.act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

async function click(element: HTMLElement) {
  await React.act(async () => {
    element.click();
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

describe("pantry week plan swaps, servings, and carry-forward UI", () => {
  it("scales servings, swaps a planned row for another Pantry item or day, and undoes each change", async () => {
    const now = seedFood();
    const { container, captured } = await renderSection(now);
    await click(buttonByLabel("Plan use-it-up week", container));

    const pastaDay = () =>
      buildPantryWeekPlanView(captured.api!.items, captured.api!.weekPlan, now).days.find((day) =>
        day.items.some((item) => item.id === "pasta"),
      )!;
    const day = pastaDay();
    const dayLabel = `${day.weekday} ${day.dateLabel}`;
    const breadDay = buildPantryWeekPlanView(captured.api!.items, captured.api!.weekPlan, now).days.find(
      (entry) => entry.items.some((item) => item.id === "bread"),
    )!;

    // More servings scales the missing ingredient on the card and in the shopping extra.
    await click(buttonByLabel(`More servings for ${dayLabel}`, container));
    expect(captured.api!.weekPlan.servings).toEqual({ [day.key]: 2 });
    expect(
      captured.api!.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity,
    ).toBe(2);
    expect(container.textContent).toContain("Needs Pasta sauce ×2");
    expect(container.textContent).toContain("Pasta sauce ×2 · added");
    const servingsCopy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(servingsCopy?.copy.command).toBe("Week plan (2 rows, 1 extra)");
    const stored = parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY));
    expect(stored.servings).toEqual({ [day.key]: 2 });

    await React.act(async () => {
      expect(captured.api!.undoKeptCopy("pantryWeekPlan").undone).toBe(true);
    });
    expect(captured.api!.weekPlan.servings).toBeUndefined();
    expect(
      captured.api!.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity,
    ).toBe(1);
    expect(container.textContent).not.toContain("Needs Pasta sauce ×2");

    // Swap Pasta for fresh Rice. The old extra leaves and the new one joins in one step.
    await click(buttonByLabel(`Swap Pasta on ${dayLabel}`, container));
    let dialog = openDialog();
    expect(dialog.querySelector("h2")?.textContent).toBe("Swap Pasta");
    const replaceSelect = dialog.querySelector(
      'select[aria-label="Replace Pasta with"]',
    ) as HTMLSelectElement;
    expect(Array.from(replaceSelect.options).map((option) => option.value)).toContain("rice");
    expect(Array.from(replaceSelect.options).map((option) => option.value)).not.toContain("bread");
    await selectOption(replaceSelect, "rice");
    await click(buttonByText("Swap item", dialog));

    expect(captured.api!.weekPlan.days[day.key]).toEqual(["rice"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Eggs",
      "Frozen vegetables",
    ]);
    expect(container.textContent).toContain("Needs Frozen vegetables");
    expect(container.textContent).toContain("Frozen vegetables · added");
    expect(container.textContent).not.toContain("Pasta sauce · added");
    expect(container.textContent).not.toContain("Needs Pasta sauce");
    expect(document.querySelector("dialog[open]")).toBeNull();
    const swapCopy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(swapCopy?.copy.command).toBe("Week plan (2 rows, 2 extras)");

    await React.act(async () => {
      expect(captured.api!.undoKeptCopy("pantryWeekPlan").undone).toBe(true);
    });
    expect(captured.api!.weekPlan.days[day.key]).toEqual(["pasta"]);
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Pasta sauce",
      "Eggs",
    ]);
    expect(container.textContent).toContain("Needs Pasta sauce");

    // Move the planned row to an empty day through the same swap sheet.
    await click(buttonByLabel(`Swap Pasta on ${dayLabel}`, container));
    dialog = openDialog();
    const moveSelect = dialog.querySelector('select[aria-label="Move Pasta to"]') as HTMLSelectElement;
    const targetKey = weekPlanDayKeys(now)[6]!;
    expect(moveSelect.value).toBe("");
    await selectOption(moveSelect, targetKey);
    await click(buttonByText("Move row", dialog));
    expect(captured.api!.weekPlan.days[targetKey]).toEqual(["pasta"]);
    expect(captured.api!.weekPlan.days[day.key]).toBeUndefined();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(breadDay.key).toBe(weekPlanDayKeys(now)[4]);

    await React.act(async () => {
      expect(captured.api!.undoKeptCopy("pantryWeekPlan").undone).toBe(true);
    });
    expect(captured.api!.weekPlan.days[day.key]).toEqual(["pasta"]);
    expect(captured.api!.weekPlan.days[targetKey]).toBeUndefined();
  });

  it("copies the week to next week and swaps two planned days, each with one counted Undo copy", async () => {
    const now = seedFood();
    const { container, captured } = await renderSection(now);
    await click(buttonByLabel("Plan use-it-up week", container));
    const view = buildPantryWeekPlanView(captured.api!.items, captured.api!.weekPlan, now);
    const pastaDay = view.days.find((day) => day.items.some((item) => item.id === "pasta"))!;
    const breadDay = view.days.find((day) => day.items.some((item) => item.id === "bread"))!;
    const pastaLabel = `${pastaDay.weekday} ${pastaDay.dateLabel}`;

    // Copy to next week keeps this week and shows a next-week preview.
    await click(buttonByLabel("Copy this week to next week", container));
    const nextStart = toDateInputValue(addDays(now, 7));
    const nextKeys = weekPlanDayKeys(addDays(now, 7));
    expect(captured.api!.weekPlan.startKey).toBe(view.startKey);
    expect(captured.api!.weekPlan.days[pastaDay.key]).toEqual(["pasta"]);
    expect(captured.api!.weekPlan.nextWeek).toMatchObject({
      startKey: nextStart,
      days: { [nextKeys[2]!]: ["pasta"], [nextKeys[4]!]: ["bread"] },
    });
    expect(captured.api!.weekPlan.nextWeek?.addedExtras).toHaveLength(2);
    const nextBlock = container.querySelector("[data-week-plan-next]");
    expect(nextBlock?.textContent).toContain("Next week is copied");
    expect(nextBlock?.textContent).toContain("2 rows with servings");
    const copyCopy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(copyCopy?.copy.command).toBe("Week plan (2 rows)");

    await React.act(async () => {
      expect(captured.api!.undoKeptCopy("pantryWeekPlan").undone).toBe(true);
    });
    expect(captured.api!.weekPlan.nextWeek).toBeUndefined();
    expect(container.querySelector("[data-week-plan-next]")).toBeNull();

    // Swap two planned days, including meals and servings.
    await click(buttonByLabel(`More servings for ${pastaLabel}`, container));
    await click(buttonByLabel(`Swap ${pastaLabel} with another day`, container));
    const dialog = openDialog();
    expect(dialog.querySelector("h2")?.textContent).toBe(`Swap ${pastaLabel} with another day`);
    const daySelect = dialog.querySelector(
      `select[aria-label="Swap ${pastaLabel} with"]`,
    ) as HTMLSelectElement;
    await selectOption(daySelect, breadDay.key);
    await click(buttonByText("Swap days", dialog));
    expect(captured.api!.weekPlan.days[pastaDay.key]).toEqual(["bread"]);
    expect(captured.api!.weekPlan.days[breadDay.key]).toEqual(["pasta"]);
    expect(captured.api!.weekPlan.servings).toEqual({ [breadDay.key]: 2 });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(
      captured.api!.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity,
    ).toBe(2);

    await React.act(async () => {
      expect(captured.api!.undoKeptCopy("pantryWeekPlan").undone).toBe(true);
    });
    expect(captured.api!.weekPlan.days[pastaDay.key]).toEqual(["pasta"]);
    expect(captured.api!.weekPlan.days[breadDay.key]).toEqual(["bread"]);
    expect(captured.api!.weekPlan.servings).toEqual({ [pastaDay.key]: 2 });
  });
});
