import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillPriceHistoryLine } from "../components/bill-price-history";
import { CookFirst } from "../components/cook-first";
import { billPriceHistory, groupPaidBills } from "../lib/bill-price-history";
import { buildCookFirst } from "../lib/cook-first";
import { addDays } from "../lib/dates";
import type { Item } from "../lib/types";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2027, 0, 10, 9);
let next = 0;
const bill = (title: string, amount: number | null, month: number, more: Partial<Item> = {}) =>
  makeScenarioItem(NOW, { id: `b${(next += 1)}`, title, category: "Money", amount, dueAt: new Date(2026, month, 5, 9).toISOString(), ...more });
const paid = (title: string, amount: number | null, month: number, more: Partial<Item> = {}) =>
  bill(title, amount, month, { status: "done", completedAt: new Date(2026, month, 6).toISOString(), ...more });
const food = (title: string, days: number | null, more: Partial<Item> = {}) =>
  makeScenarioItem(NOW, { id: `f${(next += 1)}`, title, category: "Food", quantity: 1, dueAt: null, expiresAt: days === null ? null : addDays(NOW, days).toISOString(), ...more });

describe("bill price history", () => {
  const show = (current: Item, others: Item[]) => billPriceHistory(current, groupPaidBills([current, ...others]));

  it("compares a bill with the last one paid, newest first", () => {
    const history = show(bill("Internet", 66, 12), [paid("internet ", 55, 9), paid("Internet", 60, 11), paid("Internet", 58, 10), paid("Water", 20, 11)])!;
    expect(history.paid.map((price) => price.amount)).toEqual([60, 58, 55]);
    expect(history.change).toEqual({ from: 60, difference: 6, percent: 10 });
    const html = renderToStaticMarkup(React.createElement(BillPriceHistoryLine, { history }));
    expect(html).toContain("Up $6 from $60 last time (10%)");
    expect(html).toContain("Dec 5, 2026");
  });

  it("handles cents, a lower price, and the same price", () => {
    const text = (now: number, before: number) =>
      renderToStaticMarkup(React.createElement(BillPriceHistoryLine, { history: show(bill("Gas", now, 12), [paid("Gas", before, 11)])! }));
    expect(text(10.1, 10.4)).toContain("Down $0.30 from $10.40 last time (3%)");
    expect(text(10, 10)).toContain("Same price as last time");
  });

  it("shows nothing without an earlier amount, and only the list when this bill has none", () => {
    expect(show(bill("Rent", 900, 12), [paid("Rent", null, 11), bill("Rent", 800, 11), { ...paid("Rent", 5, 11), category: "Food" } as Item])).toBeNull();
    expect(show(bill("Rent", null, 12), [paid("Rent", 900, 11)])).toMatchObject({ change: null, paid: [{ amount: 900 }] });
  });

  it("uses the paid date when there was no due date, and keeps six rows", () => {
    expect(show(bill("Gym", 30, 12), [paid("Gym", 30, 11, { dueAt: null })])?.paid[0]?.date).toBe(new Date(2026, 11, 6).toISOString());
    expect(show(bill("Gym", 30, 12), Array.from({ length: 9 }, (_, month) => paid("Gym", 30 + month, month)))?.paid).toHaveLength(6);
  });
});

describe("cook what expires first", () => {
  it("starts with the food that expires soonest", () => {
    const ideas = buildCookFirst([food("Eggs", 6), food("Cheddar", 20), food("Salmon", 1), food("Potatoes", null)], NOW);
    expect(ideas.map((idea) => idea.title)).toEqual(["Baked fish and potatoes", "Cheese omelette", "Spinach omelette"]);
    expect(ideas[0]!.uses).toEqual([{ title: "Salmon", expires: "Expires tomorrow" }, { title: "Potatoes", expires: null }]);
    expect(ideas[0]!.missing).toEqual([]);
    expect(ideas[2]!.missing).toEqual(["Greens"]);
  });

  it("uses the older of two equal foods", () => {
    expect(buildCookFirst([food("Eggs (new)", 9), food("Eggs (old)", 2), food("Feta", 30)], NOW)[0]!.uses[0]!.title).toBe("Eggs (old)");
  });

  it("never uses expired, finished, or closed food", () => {
    expect(buildCookFirst([food("Chicken", -1), food("Rice", 2, { quantity: 0 }), food("Eggs", 2, { status: "done" }), food("Carrots", 30)], NOW)).toEqual([]);
  });

  it("does not suggest anything for food that is not close to its date", () => {
    expect(buildCookFirst([food("Eggs", 8), food("Cheese", null)], NOW)).toEqual([]);
    expect(buildCookFirst([food("Eggs", 7), food("Cheese", null)], NOW)).toHaveLength(2);
  });

  it("does not mistake one food for another", () => {
    const wrong = ["Eggplant", "Coconut milk", "Chicken stock", "Rice vinegar", "Black pepper", "Coffee beans", "Tomato ketchup", "Apple juice", "Potato chips"];
    for (const title of wrong) {
      const uses = buildCookFirst([food(title, 1), food("Rice", null), food("Yogurt", null), food("Cheese", null)], NOW).flatMap((idea) => idea.uses.map((use) => use.title));
      expect(uses, title).not.toContain(title);
    }
  });

  it("shows what is missing, and nothing at all without an idea", () => {
    const html = renderToStaticMarkup(React.createElement(CookFirst, { items: [food("Chicken", 0), food("Rice", null)], now: NOW }));
    expect(html).toContain("You still need: Vegetables");
    expect(html).toContain("Expires today");
    expect(renderToStaticMarkup(React.createElement(CookFirst, { items: [], now: NOW }))).toBe("");
  });
});
