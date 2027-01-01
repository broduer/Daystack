// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { PantryWeekPlanSection } from "../components/pantry-week-plan";
import { ToastProvider } from "../components/ui/toast";
import {
  buildPantryWeekPlanView,
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  parsePantryWeekPlan,
} from "../lib/pantry-week-plan";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";
import { byAria, toastByTitle } from "./helpers/storage-full-dom";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";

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
    quantity: 3,
    unit: "loaf",
    expiresAt: new Date(now.getTime() + 2 * DAY).toISOString(),
  });
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items: [pasta, bread], reset: emptyReset(now) }),
  );
  return now;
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

function toastUndo(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast ${title}`);
  return button;
}

describe("pantry week plan Cooked UI", () => {
  it("lowers stock, logs history, clears the day, and Undo brings all of it back", async () => {
    const now = seedFood();
    const { container, captured } = await renderSection(now);
    await click(byAria("Plan use-it-up week", container));

    const day = buildPantryWeekPlanView(captured.api!.items, captured.api!.weekPlan, now).days.find(
      (entry) => entry.items.length > 0,
    )!;
    const label = `${day.weekday} ${day.dateLabel}`;
    expect(day.items.map((item) => item.id).sort()).toEqual(["bread", "pasta"]);

    // Scale to 2 servings, then mark the day Cooked.
    await click(byAria(`More servings for ${label}`, container));
    expect(captured.api!.weekPlan.servings).toEqual({ [day.key]: 2 });
    await click(byAria(`Mark ${label} cooked`, container));

    const title = `Cooked · ${label}`;
    const cookedToast = toastByTitle(title);
    expect(cookedToast.textContent).toContain("Lowered 2 rows by 2 servings.");
    expect(cookedToast.textContent).toContain("2 ingredients removed from the shopping list.");
    expect(captured.api!.items.find((item) => item.id === "pasta")?.quantity).toBe(0);
    expect(captured.api!.items.find((item) => item.id === "bread")?.quantity).toBe(1);
    expect(captured.api!.weekPlan.days[day.key]).toBeUndefined();
    expect(captured.api!.weekPlan.servings).toBeUndefined();
    expect(captured.api!.shoppingExtras.extras).toEqual([]);
    expect(captured.api!.itemHistory.filter((entry) => entry.kind === "used")).toHaveLength(2);
    expect(
      captured.api!.itemHistory.find((entry) => entry.itemId === "bread"),
    ).toMatchObject({ kind: "used", quantityBefore: 3, quantityAfter: 1 });
    const stored = parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY));
    expect(stored.days[day.key]).toBeUndefined();
    expect(container.textContent).not.toContain(`Mark ${label} cooked`);

    const copy = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "pantryWeekPlan");
    expect(copy?.copy.command).toBe("Cooked day (2 rows, 2 extras)");
    expect(captured.api!.getKeptUndoCopyMeta("pantryWeekPlan")?.notice.message).toBe(
      "Cooked day (2 rows, 2 extras) is kept for Undo for 24 hours.",
    );
    const recovery = loadKeptUndoRecoveryEntries(window.localStorage, new Date()).find(
      (entry) => entry.id === "pantryWeekPlan",
    );
    expect(recovery?.restores).toBe(
      "Cooked day (2 rows, 2 extras): stock, history, days, and shopping ingredients",
    );

    // One Undo restores stock, history, the plan, and the shopping extras.
    await click(toastUndo(title));
    expect(toastByTitle("Week plan undone")).toBeTruthy();
    expect(captured.api!.items.find((item) => item.id === "pasta")?.quantity).toBe(1);
    expect(captured.api!.items.find((item) => item.id === "bread")?.quantity).toBe(3);
    expect(captured.api!.weekPlan.days[day.key]?.sort()).toEqual(["bread", "pasta"]);
    expect(captured.api!.weekPlan.servings).toEqual({ [day.key]: 2 });
    expect(captured.api!.shoppingExtras.extras.map((extra) => extra.title).sort()).toEqual([
      "Eggs",
      "Pasta sauce",
    ]);
    expect(captured.api!.itemHistory.filter((entry) => entry.kind === "used")).toHaveLength(0);
    expect(parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY)).days[day.key]).toEqual([
      "bread",
      "pasta",
    ]);
  });
});
