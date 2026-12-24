import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PantryRestockCards, isRestockExpiryInvalid } from "../components/pantry-restock-cards";
import type { RestockCard } from "../lib/pantry";

const CARD: RestockCard = {
  itemId: "milk",
  title: "Milk",
  quantity: 1,
  unit: "L",
  suggestedQuantity: 2,
  suggestedExpiry: "2026-12-30",
  low: true,
  expiring: true,
  expiringLabel: "Expires tomorrow",
  reasons: ["Low stock", "Expires tomorrow"],
};

describe("PantryRestockCards module", () => {
  it("validates blank, malformed, and past expiry dates", () => {
    expect(isRestockExpiryInvalid("", "2026-12-23")).toBe(true);
    expect(isRestockExpiryInvalid("bad-date", "2026-12-23")).toBe(true);
    expect(isRestockExpiryInvalid("2026-12-22", "2026-12-23")).toBe(true);
    expect(isRestockExpiryInvalid("2026-12-23", "2026-12-23")).toBe(false);
    expect(isRestockExpiryInvalid("2027-01-05", "2026-12-23")).toBe(false);
  });

  it("renders the restock section with the card, suggested amount, and actions", () => {
    const html = renderToStaticMarkup(
      React.createElement(PantryRestockCards, {
        cards: [CARD],
        today: "2026-12-23",
        onBuy: () => undefined,
        onLater: () => undefined,
      }),
    );
    expect(html).toContain("Restock cards");
    expect(html).toContain("Milk");
    expect(html).toContain("Suggested amount");
    expect(html).toContain("2 L");
    expect(html).toContain("Low stock");
    expect(html).toContain("Buy Milk and add it to the shopping list");
    expect(html).toContain("Hide Milk restock card for 3 days");
    expect(html).not.toContain("Pick today or a later date.");
  });

  it("renders nothing when no cards are active", () => {
    const html = renderToStaticMarkup(
      React.createElement(PantryRestockCards, {
        cards: [],
        today: "2026-12-23",
        onBuy: () => undefined,
        onLater: () => undefined,
      }),
    );
    expect(html).toBe("");
  });
});
