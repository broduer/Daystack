import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PantryMealIdeas, mealIdeaAt } from "../components/pantry-meal-ideas";
import { addDays, endOfDay } from "../lib/dates";
import type { MealIdea } from "../lib/pantry";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "spinach",
    title: "Spinach",
    category: "Food",
    nextAction: "Eat it.",
    dueAt: null,
    expiresAt: endOfDay(addDays(NOW, 1)).toISOString(),
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "bag",
    lowStockThreshold: 1,
    ...overrides,
  };
}

describe("PantryMealIdeas module", () => {
  it("picks meal ideas with wrap-around and handles an empty list", () => {
    const ideas: MealIdea[] = [
      { title: "One", description: "First", minutes: 10, uses: [] },
      { title: "Two", description: "Second", minutes: 15, uses: [] },
    ];
    expect(mealIdeaAt(ideas, 0)?.title).toBe("One");
    expect(mealIdeaAt(ideas, 1)?.title).toBe("Two");
    expect(mealIdeaAt(ideas, 2)?.title).toBe("One");
    expect(mealIdeaAt(ideas, -1)?.title).toBe("Two");
    expect(mealIdeaAt(ideas, Number.NaN)?.title).toBe("One");
    expect(mealIdeaAt([], 0)).toBeNull();
  });

  it("renders the cook tonight section with a meal idea for food to finish", () => {
    const html = renderToStaticMarkup(
      React.createElement(PantryMealIdeas, { items: [item()], now: NOW }),
    );
    expect(html).toContain("Cook tonight");
    expect(html).toContain("Meal idea");
    expect(html).toContain("Another idea");
    expect(html).toContain("Spinach");
    expect(html).toContain("About");
  });

  it("renders the empty state when nothing needs rescuing", () => {
    const html = renderToStaticMarkup(
      React.createElement(PantryMealIdeas, { items: [], now: NOW }),
    );
    expect(html).toContain("Nothing needs rescuing tonight.");
    expect(html).not.toContain("Meal idea");
  });
});
