import { describe, expect, it } from "vitest";
import {
  defaultSearchFilters,
  searchItems,
  searchPrimaryDate,
  searchStatusCounts,
  searchStatusOf,
  type SearchFilters,
} from "../lib/search";
import { addDays, endOfDay } from "../lib/dates";
import type { Item, ItemStatus } from "../lib/types";

// Monday, June 15, 2026.
const now = new Date(2026, 5, 15, 9, 0, 0);

function makeItem(overrides: Partial<Item> & { id: string; title: string }): Item {
  return {
    category: "Errand",
    nextAction: "Do the next small step.",
    dueAt: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: now.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function statusItem(status: ItemStatus, overrides: Partial<Item> & { id: string; title: string }): Item {
  return makeItem({
    status,
    completedAt: status === "done" ? now.toISOString() : null,
    snoozedUntil: status === "snoozed" ? addDays(now, 1).toISOString() : null,
    ...overrides,
  });
}

function sampleItems(): Item[] {
  return [
    makeItem({
      id: "electric",
      title: "Electric bill",
      category: "Money",
      nextAction: "Pay City Power online before Friday.",
      amount: 142,
      dueAt: endOfDay(addDays(now, 2)).toISOString(), // Wed Jun 17
      locationHint: "City Power online",
      createdAt: new Date(2026, 5, 1, 9).toISOString(),
    }),
    makeItem({
      id: "milk",
      title: "Milk",
      category: "Food",
      nextAction: "Use milk before it expires.",
      amount: 4.5,
      expiresAt: endOfDay(addDays(now, 1)).toISOString(), // Tue Jun 16
      locationHint: "Fridge",
      createdAt: new Date(2026, 4, 28, 9).toISOString(),
    }),
    makeItem({
      id: "dentist",
      title: "Call the dentist",
      category: "Errand",
      nextAction: "Book a cleaning for next month.",
      createdAt: new Date(2026, 5, 10, 9).toISOString(),
    }),
    statusItem("done", {
      id: "rent",
      title: "Pay rent",
      category: "Money",
      nextAction: "Send the transfer to the landlord.",
      amount: 1200,
      dueAt: endOfDay(addDays(now, -5)).toISOString(), // Wed Jun 10
      completedAt: new Date(2026, 5, 11, 14).toISOString(), // Thu Jun 11
      locationHint: "Bank app",
      createdAt: new Date(2026, 4, 20, 9).toISOString(),
    }),
    statusItem("done", {
      id: "spinach",
      title: "Spinach",
      category: "Food",
      nextAction: "Use spinach in dinner.",
      amount: 3,
      expiresAt: endOfDay(addDays(now, -4)).toISOString(), // Wed Jun 11
      completedAt: new Date(2026, 5, 13, 18).toISOString(), // Sat Jun 13
      createdAt: new Date(2026, 5, 8, 9).toISOString(),
    }),
    statusItem("snoozed", {
      id: "plants",
      title: "Water the plants",
      category: "Home",
      nextAction: "Water the balcony plants.",
      dueAt: endOfDay(now).toISOString(), // Mon Jun 15
      createdAt: new Date(2026, 5, 12, 9).toISOString(),
    }),
    statusItem("snoozed", {
      id: "woke",
      title: "Renew library card",
      category: "Errand",
      nextAction: "Bring ID to the library.",
      snoozedUntil: new Date(now.getTime() - 60_000).toISOString(),
      createdAt: new Date(2026, 5, 9, 9).toISOString(),
    }),
  ];
}

function filters(overrides: Partial<SearchFilters> = {}): SearchFilters {
  return { ...defaultSearchFilters(), ...overrides };
}

describe("search screen filters", () => {
  it("returns every card with default filters, most recent first", () => {
    const results = searchItems(sampleItems(), defaultSearchFilters(), now);
    expect(results.map((item) => item.id)).toEqual([
      "spinach",
      "plants",
      "rent",
      "dentist",
      "woke",
      "electric",
      "milk",
    ]);
  });

  it("finds cards by text in the title, next step, place, and amount", () => {
    const items = sampleItems();
    expect(searchItems(items, filters({ query: "ELECTRIC" }), now).map((item) => item.id)).toEqual(["electric"]);
    expect(searchItems(items, filters({ query: "city power" }), now).map((item) => item.id)).toEqual(["electric"]);
    expect(searchItems(items, filters({ query: "cleaning" }), now).map((item) => item.id)).toEqual(["dentist"]);
    expect(searchItems(items, filters({ query: "bank app" }), now).map((item) => item.id)).toEqual(["rent"]);
    expect(searchItems(items, filters({ query: "$142" }), now).map((item) => item.id)).toEqual(["electric"]);
    expect(searchItems(items, filters({ query: "landlord 1200" }), now).map((item) => item.id)).toEqual(["rent"]);
    expect(searchItems(items, filters({ query: "spinach dinner" }), now).map((item) => item.id)).toEqual(["spinach"]);
  });

  it("combines two filters together", () => {
    const items = sampleItems();
    expect(searchItems(items, filters({ status: "done", category: "Food" }), now).map((item) => item.id)).toEqual([
      "spinach",
    ]);
    expect(
      searchItems(items, filters({ query: "transfer", category: "Money" }), now).map((item) => item.id),
    ).toEqual(["rent"]);
    expect(
      searchItems(items, filters({ status: "active", minAmount: 100, maxAmount: 150 }), now).map((item) => item.id),
    ).toEqual(["electric"]);
  });

  it("returns an empty result when nothing matches", () => {
    const items = sampleItems();
    expect(searchItems(items, filters({ query: "no such card" }), now)).toEqual([]);
    expect(searchItems(items, filters({ query: "rent", category: "Food" }), now)).toEqual([]);
    expect(searchItems(items, filters({ minAmount: 5000, maxAmount: 10 }), now)).toEqual([]);
    expect(searchItems(items, filters({ query: "electric", status: "done" }), now)).toEqual([]);
  });

  it("splits cards into active, done, and snoozed, counting woken snoozed cards as active", () => {
    const items = sampleItems();
    expect(searchStatusCounts(items, now)).toEqual({ all: 7, active: 4, done: 2, snoozed: 1 });
    expect(searchStatusOf(items.find((item) => item.id === "woke")!, now)).toBe("active");
    expect(searchStatusOf(items.find((item) => item.id === "plants")!, now)).toBe("snoozed");

    expect(searchItems(items, filters({ status: "active" }), now).map((item) => item.id).sort()).toEqual([
      "dentist",
      "electric",
      "milk",
      "woke",
    ]);
    expect(searchItems(items, filters({ status: "done" }), now).map((item) => item.id)).toEqual(["spinach", "rent"]);
    expect(searchItems(items, filters({ status: "snoozed" }), now).map((item) => item.id)).toEqual(["plants"]);
  });

  it("filters by a date range using the completion date for done cards and the due or expiry date otherwise", () => {
    const items = sampleItems();
    const rent = items.find((item) => item.id === "rent")!;
    const electric = items.find((item) => item.id === "electric")!;
    expect(searchPrimaryDate(rent)?.getDate()).toBe(11);
    expect(searchPrimaryDate(electric)?.getDate()).toBe(17);

    // Rent was due Jun 10 but closed Jun 11, so it lands inside Jun 11-13.
    expect(
      searchItems(items, filters({ fromDate: "2026-06-11", toDate: "2026-06-13" }), now).map((item) => item.id),
    ).toEqual(["spinach", "rent"]);
    expect(searchItems(items, filters({ fromDate: "2026-06-16" }), now).map((item) => item.id)).toEqual([
      "electric",
      "milk",
    ]);
    expect(searchItems(items, filters({ toDate: "2026-06-10" }), now).map((item) => item.id)).toEqual([
      "dentist",
      "woke",
    ]);
    // Invalid date strings are ignored instead of hiding every card.
    expect(searchItems(items, filters({ fromDate: "not-a-date" }), now)).toHaveLength(7);
  });

  it("filters by amount and leaves cards without an amount out when a bound is set", () => {
    const items = sampleItems();
    const ids = (overrides: Partial<SearchFilters>) =>
      searchItems(items, filters(overrides), now)
        .map((item) => item.id)
        .sort();
    expect(ids({ minAmount: 100 })).toEqual(["electric", "rent"]);
    expect(ids({ maxAmount: 10 })).toEqual(["milk", "spinach"]);
    expect(ids({ minAmount: 4, maxAmount: 150 })).toEqual(["electric", "milk"]);
    expect(ids({ minAmount: 0 })).toEqual(["electric", "milk", "rent", "spinach"]);
    expect(ids({ minAmount: null, maxAmount: null })).toHaveLength(7);
  });

  it("keeps closed cards searchable after they are done", () => {
    const items = sampleItems();
    const results = searchItems(items, filters({ query: "rent" }), now);
    expect(results.map((item) => item.id)).toEqual(["rent"]);
    expect(results[0].status).toBe("done");
    expect(results[0].completedAt).toBe(new Date(2026, 5, 11, 14).toISOString());
  });
});
