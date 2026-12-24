import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppProvider } from "@/components/app-provider";
import { CalendarSettingsProvider } from "@/components/calendar-settings";
import { FocusProvider } from "@/components/focus-provider";
import { ItemCard } from "@/components/item-card";
import { SearchResultCard } from "@/components/search-view";
import { ToastProvider } from "@/components/ui/toast";
import { AgendaRow } from "@/components/week-view";
import { formatShortDate, fromDateInputValue, toDateInputValue } from "../lib/dates";
import { shouldSpawnRepeat } from "../lib/repeat";
import {
  LOCAL_REPEAT_ACTOR,
  applyQuickRepeatAction,
  repeatNextDateKey,
  repeatPausedByLabel,
  repeatStatusLine,
} from "../lib/repeat-actions";
import type { ScoredItem } from "../lib/stack";
import type { Item } from "../lib/types";

// Sunday, December 20, 2026 at 9:00 local time.
const NOW = new Date(2026, 11, 20, 9, 0, 0);

function date(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad test date: ${key}`);
  return parsed.toISOString();
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "repeat-card",
    title: "Water the plants",
    category: "Home",
    nextAction: "Fill the watering can.",
    dueAt: date("2026-12-24"),
    dueTime: "17:00",
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "weekly",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function dateLabelFromKey(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad date key: ${key}`);
  return formatShortDate(parsed);
}

const SURFACES: Array<{
  surface: "Today" | "Week" | "Search";
  item: Item;
  skipDate: string;
  nextDateAfterSkip: string;
}> = [
  {
    surface: "Today",
    item: makeItem({ id: "today-repeat", title: "Today repeat", dueAt: date("2026-12-24"), dueTime: "17:00" }),
    skipDate: "2026-12-31",
    nextDateAfterSkip: "2027-01-07",
  },
  {
    surface: "Week",
    item: makeItem({ id: "week-repeat", title: "Week repeat", dueAt: date("2026-12-27"), dueTime: "09:00" }),
    skipDate: "2027-01-03",
    nextDateAfterSkip: "2027-01-10",
  },
  {
    surface: "Search",
    item: makeItem({ id: "search-repeat", title: "Search repeat", dueAt: date("2026-12-26"), dueTime: "12:00" }),
    skipDate: "2027-01-02",
    nextDateAfterSkip: "2027-01-09",
  },
];

function renderWithProviders(node: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(
      AppProvider,
      null,
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          FocusProvider,
          null,
          React.createElement(CalendarSettingsProvider, null, node),
        ),
      ),
    ),
  );
}

function surfaceMarkup(surface: "Today" | "Week" | "Search", item: Item): string {
  if (surface === "Today") {
    const entry: ScoredItem = {
      item,
      score: 80,
      bucket: "now",
      reason: { label: "Due tomorrow", tone: "warn" },
    };
    return renderWithProviders(React.createElement(ItemCard, { entry, now: NOW }));
  }
  if (surface === "Week") {
    return renderWithProviders(
      React.createElement(AgendaRow, { item, now: NOW, onDone: () => undefined }),
    );
  }
  return renderWithProviders(React.createElement(SearchResultCard, { item, now: NOW }));
}

describe("quick repeat controls", () => {
  for (const { surface, item } of SURFACES) {
    it(`renders the repeat menu trigger and next-date line on the ${surface} card`, () => {
      const markup = surfaceMarkup(surface, item);
      expect(markup).toContain(`aria-label="Repeat options for ${item.title}"`);
      expect(markup).toContain("data-repeat-summary");
      expect(markup).toContain("Next date:");
      expect(markup).not.toContain("Paused by");

      const paused = applyQuickRepeatAction(item, "pause", NOW).item;
      const pausedMarkup = surfaceMarkup(surface, paused);
      expect(pausedMarkup).toContain("Paused by you");
      expect(pausedMarkup).toContain("Next date:");

      const nonRepeating = surfaceMarkup(surface, makeItem({ id: `${surface}-plain`, title: "Plain card", repeatCycle: "none" }));
      expect(nonRepeating).not.toContain("Repeat options for");
      expect(nonRepeating).not.toContain("data-repeat-summary");
    });
  }

  for (const { surface, item, skipDate, nextDateAfterSkip } of SURFACES) {
    it(`pauses a repeat from ${surface} and shows who paused it with the next date`, () => {
      const nextBefore = repeatNextDateKey(item, NOW);
      expect(nextBefore).not.toBeNull();
      const result = applyQuickRepeatAction(item, "pause", NOW);
      expect(result.changed).toBe(true);
      expect(result.item.repeatPaused).toBe(true);
      expect(result.item.repeatPausedBy).toBe(LOCAL_REPEAT_ACTOR);
      expect(result.item.dueAt).toBe(item.dueAt);
      expect(result.item.repeatCycle).toBe("weekly");
      expect(shouldSpawnRepeat(result.item)).toBe(false);
      expect(repeatPausedByLabel(result.item)).toBe("you");
      const line = repeatStatusLine(result.item, NOW);
      expect(line).toContain("Paused by you");
      expect(line).toContain(`Next date: ${dateLabelFromKey(nextBefore!)}`);

      const again = applyQuickRepeatAction(result.item, "pause", NOW);
      expect(again.changed).toBe(false);
      expect(again.item.repeatPaused).toBe(true);
    });

    it(`resumes a repeat from ${surface} and clears the paused-by line`, () => {
      const paused = applyQuickRepeatAction(item, "pause", NOW).item;
      const nextKey = repeatNextDateKey(paused, NOW);
      expect(nextKey).not.toBeNull();
      expect(repeatStatusLine(paused, NOW)).toContain("Paused by you");
      const result = applyQuickRepeatAction(paused, "resume", NOW);
      expect(result.changed).toBe(true);
      expect(result.item.repeatPaused).toBe(false);
      expect(result.item.repeatPausedBy).toBeUndefined();
      expect(shouldSpawnRepeat(result.item)).toBe(true);
      expect(repeatPausedByLabel(result.item)).toBeNull();
      const line = repeatStatusLine(result.item, NOW);
      expect(line).not.toContain("Paused by");
      expect(line).toBe(`Next date: ${dateLabelFromKey(nextKey!)}`);

      const again = applyQuickRepeatAction(result.item, "resume", NOW);
      expect(again.changed).toBe(false);
      expect(again.item.repeatPaused).toBe(false);
    });

    it(`skips the next repeat from ${surface} and moves the due date to the skip target`, () => {
      const result = applyQuickRepeatAction(item, "skip", NOW);
      expect(result.changed).toBe(true);
      expect(result.item.repeatCycle).toBe("weekly");
      expect(result.item.dueTime).toBe(item.dueTime);
      expect(toDateInputValue(new Date(result.item.dueAt ?? ""))).toBe(skipDate);
      expect(repeatNextDateKey(result.item, NOW)).toBe(nextDateAfterSkip);
      const line = repeatStatusLine(result.item, NOW);
      expect(line).toContain(`Next date: ${dateLabelFromKey(nextDateAfterSkip)}`);
      expect(line).not.toContain("Paused by");

      const paused = applyQuickRepeatAction(item, "pause", NOW).item;
      const skippedWhilePaused = applyQuickRepeatAction(paused, "skip", NOW);
      expect(skippedWhilePaused.changed).toBe(false);
      expect(skippedWhilePaused.item.dueAt).toBe(item.dueAt);
      expect(skippedWhilePaused.reason).toContain("Resume the repeat");
    });
  }

  it("does nothing for a card that does not repeat", () => {
    const item = makeItem({ repeatCycle: "none", repeatPaused: true });
    expect(repeatStatusLine(item, NOW)).toBeNull();
    expect(repeatNextDateKey(item, NOW)).toBeNull();
    for (const action of ["pause", "resume", "skip"] as const) {
      const result = applyQuickRepeatAction(item, action, NOW);
      expect(result.changed).toBe(false);
      expect(result.item).toBe(item);
      expect(result.reason).toContain("does not repeat");
    }
  });

  it("skips the expiry date on an expiry-only repeat and keeps dueAt null", () => {
    const item = makeItem({
      dueAt: null,
      dueTime: null,
      expiresAt: date("2026-12-26"),
    });
    const result = applyQuickRepeatAction(item, "skip", NOW);
    expect(result.changed).toBe(true);
    expect(result.item.dueAt).toBeNull();
    expect(toDateInputValue(new Date(result.item.expiresAt ?? ""))).toBe("2027-01-02");
    expect(repeatNextDateKey(result.item, NOW)).toBe("2027-01-09");
  });

  it("gives a dateless repeat a due date two cycles out when skipped", () => {
    const item = makeItem({ dueAt: null, dueTime: null, expiresAt: null });
    const before = repeatNextDateKey(item, NOW);
    expect(before).toBe("2026-12-27");
    const result = applyQuickRepeatAction(item, "skip", NOW);
    expect(result.changed).toBe(true);
    expect(toDateInputValue(new Date(result.item.dueAt ?? ""))).toBe("2027-01-03");
    expect(repeatNextDateKey(result.item, NOW)).toBe("2027-01-10");
  });
});
