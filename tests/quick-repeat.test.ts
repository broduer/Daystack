import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppProvider } from "@/components/app-provider";
import { CalendarSettingsProvider } from "@/components/calendar-settings";
import { FocusProvider } from "@/components/focus-provider";
import { ItemCard } from "@/components/item-card";
import { PantryRow } from "@/components/pantry-view";
import { SearchResultCard } from "@/components/search-view";
import { ToastProvider } from "@/components/ui/toast";
import { VaultCard } from "@/components/vault-view";
import { AgendaRow } from "@/components/week-view";
import { undoCardEdit } from "../lib/card-edit";
import { formatShortDate, fromDateInputValue, toDateInputValue } from "../lib/dates";
import { buildNextRepeatOccurrence, shouldSpawnRepeat } from "../lib/repeat";
import {
  LOCAL_REPEAT_ACTOR,
  REPEAT_QUICK_CYCLES,
  applyPauseRepeatUntil,
  applyQuickRepeatAction,
  applyQuickRepeatCycle,
  isRepeatPaused,
  previewPauseRepeatUntil,
  previewQuickRepeatCycle,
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

type SurfaceName = "Today" | "Week" | "Search" | "Vault" | "Pantry";

const SURFACES: Array<{
  surface: SurfaceName;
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
  {
    surface: "Vault",
    item: makeItem({
      id: "vault-repeat",
      title: "Vault repeat",
      category: "Money",
      dueAt: date("2026-12-25"),
      dueTime: "17:00",
      amount: 142,
      repeatCycle: "weekly",
    }),
    skipDate: "2027-01-01",
    nextDateAfterSkip: "2027-01-08",
  },
  {
    surface: "Pantry",
    item: makeItem({
      id: "pantry-repeat",
      title: "Pantry repeat",
      category: "Food",
      dueAt: null,
      dueTime: null,
      expiresAt: date("2026-12-26"),
      quantity: 2,
      locationHint: "Pantry",
      repeatCycle: "weekly",
    }),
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

function surfaceMarkup(surface: SurfaceName, item: Item): string {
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
  if (surface === "Vault") {
    return renderWithProviders(
      React.createElement(VaultCard, { item, now: NOW, index: 0, onPaid: () => true }),
    );
  }
  if (surface === "Pantry") {
    return renderWithProviders(
      React.createElement(PantryRow, {
        item,
        now: NOW,
        onAdjust: () => undefined,
        onDone: () => undefined,
      }),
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
      if (item.dueAt) {
        expect(toDateInputValue(new Date(result.item.dueAt ?? ""))).toBe(skipDate);
        expect(result.item.expiresAt).toBe(item.expiresAt);
      } else {
        expect(result.item.dueAt).toBeNull();
        expect(toDateInputValue(new Date(result.item.expiresAt ?? ""))).toBe(skipDate);
      }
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

  for (const { surface, item } of SURFACES.filter(
    (entry) => entry.surface === "Vault" || entry.surface === "Pantry",
  )) {
    it(`changes the repeat cycle and pauses until a date from ${surface} with the next-date line`, () => {
      const cyclePreview = previewQuickRepeatCycle(item, "monthly", NOW);
      expect(cyclePreview.ok).toBe(true);
      if (!cyclePreview.ok) throw new Error(cyclePreview.error);
      expect(cyclePreview.changed).toBe(true);
      expect(cyclePreview.nextDateKey).not.toBeNull();
      const cycle = applyQuickRepeatCycle(item, "monthly", NOW);
      expect(cycle.changed).toBe(true);
      expect(cycle.previous).toEqual(item);
      expect(cycle.item.repeatCycle).toBe("monthly");
      expect(cycle.nextDateKey).toBe(cyclePreview.nextDateKey);
      expect(repeatStatusLine(cycle.item, NOW)).toBe(
        `Next date: ${dateLabelFromKey(cycle.nextDateKey!)}`,
      );
      const cycleMarkup = surfaceMarkup(surface, cycle.item);
      expect(cycleMarkup).toContain("data-repeat-summary");
      expect(cycleMarkup).toContain(`Next date: ${dateLabelFromKey(cycle.nextDateKey!)}`);
      expect(cycleMarkup).toContain(`aria-label="Repeat options for ${item.title}"`);

      const pausePreview = previewPauseRepeatUntil(item, "2026-12-31", NOW);
      expect(pausePreview.ok).toBe(true);
      if (!pausePreview.ok) throw new Error(pausePreview.error);
      expect(pausePreview.changed).toBe(true);
      expect(pausePreview.nextDateKey).not.toBeNull();
      const paused = applyPauseRepeatUntil(item, "2026-12-31", NOW);
      expect(paused.changed).toBe(true);
      expect(paused.previous).toEqual(item);
      expect(paused.item.repeatPaused).toBe(true);
      expect(paused.item.repeatPausedBy).toBe(LOCAL_REPEAT_ACTOR);
      expect(paused.item.repeatPausedUntil).toBe("2026-12-31");
      expect(paused.nextDateKey).toBe(repeatNextDateKey(paused.item, NOW));
      expect(paused.nextDateKey).toBe(pausePreview.nextDateKey);
      const pausedMarkup = surfaceMarkup(surface, paused.item);
      expect(pausedMarkup).toContain("data-repeat-summary");
      expect(pausedMarkup).toContain("Paused by you until Dec 31");
      expect(pausedMarkup).toContain(`Next date: ${dateLabelFromKey(paused.nextDateKey!)}`);
    });
  }

  it("undoes the quick cycle change and pause-until save", () => {
    const item = SURFACES[0].item;
    const cycle = applyQuickRepeatCycle(item, "monthly", NOW);
    expect(cycle.changed).toBe(true);
    expect(cycle.previous).toEqual(item);
    expect(undoCardEdit(cycle.item, cycle.previous)).toEqual(item);
    const changedLater: Item = {
      ...cycle.item,
      status: "done",
      completedAt: NOW.toISOString(),
      quantity: 4,
    };
    const cycleUndoneLater = undoCardEdit(changedLater, cycle.previous);
    expect(cycleUndoneLater.repeatCycle).toBe("weekly");
    expect(toDateInputValue(new Date(cycleUndoneLater.dueAt ?? ""))).toBe("2026-12-24");
    expect(cycleUndoneLater.status).toBe("done");
    expect(cycleUndoneLater.quantity).toBe(4);

    const paused = applyPauseRepeatUntil(item, "2026-12-31", NOW);
    expect(paused.changed).toBe(true);
    expect(paused.previous).toEqual(item);
    expect(undoCardEdit(paused.item, paused.previous)).toEqual(item);
    const pauseUndone = undoCardEdit({ ...paused.item, quantity: 5 }, paused.previous);
    expect(pauseUndone.repeatPaused).toBeUndefined();
    expect(pauseUndone.repeatPausedBy).toBeUndefined();
    expect(pauseUndone.repeatPausedUntil).toBeUndefined();
    expect(pauseUndone.dueAt).toBe(item.dueAt);
    expect(pauseUndone.quantity).toBe(5);
  });

  it("changes the repeat cycle from the quick menu and previews the next date before saving", () => {
    const item = makeItem({ dueAt: date("2026-12-24"), dueTime: "17:00", repeatCycle: "weekly" });
    const preview = previewQuickRepeatCycle(item, "monthly", NOW);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.changed).toBe(true);
    expect(preview.cycle).toBe("monthly");
    expect(preview.label).toBe("Every month");
    expect(preview.nextDateKey).toBe("2027-01-24");
    expect(preview.nextDateLabel).toBe(dateLabelFromKey("2027-01-24"));
    expect(preview.item.dueAt).toBe(item.dueAt);
    expect(preview.item.dueTime).toBe("17:00");

    const result = applyQuickRepeatCycle(item, "monthly", NOW);
    expect(result.changed).toBe(true);
    expect(result.cycle).toBe("monthly");
    expect(result.nextDateKey).toBe("2027-01-24");
    expect(result.nextDateLabel).toBe(dateLabelFromKey("2027-01-24"));
    expect(result.item.repeatCycle).toBe("monthly");
    expect(result.item.dueAt).toBe(item.dueAt);
    expect(result.item.dueTime).toBe("17:00");
    expect(repeatNextDateKey(result.item, NOW)).toBe("2027-01-24");
    expect(repeatStatusLine(result.item, NOW)).toBe(`Next date: ${dateLabelFromKey("2027-01-24")}`);

    const overdue = makeItem({ dueAt: date("2026-12-15"), dueTime: "17:00", repeatCycle: "weekly" });
    const overduePreview = previewQuickRepeatCycle(overdue, "monthly", NOW);
    expect(overduePreview.ok).toBe(true);
    if (!overduePreview.ok) throw new Error(overduePreview.error);
    expect(toDateInputValue(new Date(overduePreview.item.dueAt ?? ""))).toBe("2027-01-15");
    expect(overduePreview.nextDateKey).toBe("2027-02-15");
    const overdueApplied = applyQuickRepeatCycle(overdue, "monthly", NOW);
    expect(overdueApplied.changed).toBe(true);
    expect(toDateInputValue(new Date(overdueApplied.item.dueAt ?? ""))).toBe("2027-01-15");

    const same = applyQuickRepeatCycle(item, "weekly", NOW);
    expect(same.changed).toBe(false);
    expect(same.reason).toContain("already repeats");
    const invalid = applyQuickRepeatCycle(item, "none", NOW);
    expect(invalid.changed).toBe(false);
    expect(invalid.reason).toContain("repeating cycle");
    expect(REPEAT_QUICK_CYCLES).not.toContain("none");
    expect(REPEAT_QUICK_CYCLES).toContain("daily");
    expect(REPEAT_QUICK_CYCLES).toContain("yearly");
  });

  it("pauses a repeat until a chosen date and previews the next date before saving", () => {
    const item = makeItem({ dueAt: date("2026-12-24"), dueTime: "17:00", repeatCycle: "weekly" });
    const preview = previewPauseRepeatUntil(item, "2026-12-31", NOW);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.changed).toBe(true);
    expect(preview.dateKey).toBe("2026-12-31");
    expect(preview.nextDateKey).toBe("2027-01-07");
    expect(preview.nextDateLabel).toBe(dateLabelFromKey("2027-01-07"));
    expect(preview.item.repeatPaused).toBe(true);
    expect(preview.item.repeatPausedUntil).toBe("2026-12-31");

    const result = applyPauseRepeatUntil(item, "2026-12-31", NOW);
    expect(result.changed).toBe(true);
    expect(result.item.repeatPaused).toBe(true);
    expect(result.item.repeatPausedBy).toBe(LOCAL_REPEAT_ACTOR);
    expect(result.item.repeatPausedUntil).toBe("2026-12-31");
    expect(result.item.dueAt).toBe(item.dueAt);
    expect(result.item.dueTime).toBe("17:00");
    expect(result.nextDateKey).toBe("2027-01-07");
    expect(result.nextDateLabel).toBe(dateLabelFromKey("2027-01-07"));
    expect(isRepeatPaused(result.item, NOW)).toBe(true);
    expect(isRepeatPaused(result.item, new Date(2026, 11, 31, 23, 0, 0))).toBe(true);
    expect(isRepeatPaused(result.item, new Date(2027, 0, 1, 0, 0, 0))).toBe(false);
    expect(shouldSpawnRepeat(result.item)).toBe(true);
    expect(repeatNextDateKey(result.item, NOW)).toBe("2027-01-07");
    expect(repeatStatusLine(result.item, NOW)).toBe(
      `Paused by you until ${dateLabelFromKey("2026-12-31")} · Next date: ${dateLabelFromKey("2027-01-07")}`,
    );
    expect(repeatStatusLine(result.item, new Date(2027, 0, 1, 9, 0, 0))).toBe(
      `Next date: ${dateLabelFromKey("2027-01-07")}`,
    );

    const resumed = applyQuickRepeatAction(result.item, "resume", NOW);
    expect(resumed.changed).toBe(true);
    expect(resumed.item.repeatPaused).toBe(false);
    expect(resumed.item.repeatPausedUntil).toBeUndefined();
    expect(resumed.item.repeatPausedBy).toBeUndefined();

    const past = previewPauseRepeatUntil(item, "2026-12-19", NOW);
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.error).toContain("later date");
    const bad = previewPauseRepeatUntil(item, "2026-02-31", NOW);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("valid date");
    const again = previewPauseRepeatUntil(result.item, "2026-12-31", NOW);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.changed).toBe(false);
    const againApplied = applyPauseRepeatUntil(result.item, "2026-12-31", NOW);
    expect(againApplied.changed).toBe(false);
    expect(againApplied.reason).toContain("already paused");
  });

  it("completes a paused-until card by spawning the previewed post-pause occurrence, unpaused", () => {
    const item = makeItem({ dueAt: date("2026-12-24"), dueTime: "17:00", repeatCycle: "weekly" });
    const paused = applyPauseRepeatUntil(item, "2026-12-31", NOW).item;
    const previewKey = repeatNextDateKey(paused, NOW);
    expect(previewKey).toBe("2027-01-07");

    const spawned = buildNextRepeatOccurrence(paused, NOW, "spawned-card");
    expect(spawned).not.toBeNull();
    expect(spawned?.id).toBe("spawned-card");
    expect(spawned?.status).toBe("open");
    expect(toDateInputValue(new Date(spawned?.dueAt ?? ""))).toBe(previewKey);
    expect(spawned?.dueTime).toBe("17:00");
    expect(spawned?.repeatCycle).toBe("weekly");
    expect(spawned?.repeatPaused).toBe(false);
    expect(spawned?.repeatPausedBy).toBeUndefined();
    expect(spawned?.repeatPausedUntil).toBeUndefined();
    expect(spawned?.completedAt).toBeNull();

    const afterPause = buildNextRepeatOccurrence(paused, new Date(2027, 0, 1, 9, 0, 0), "after-card");
    expect(toDateInputValue(new Date(afterPause?.dueAt ?? ""))).toBe("2027-01-07");
    expect(afterPause?.repeatPaused).toBe(false);

    const plainPause = applyQuickRepeatAction(item, "pause", NOW).item;
    expect(shouldSpawnRepeat(plainPause)).toBe(false);
    expect(buildNextRepeatOccurrence(plainPause, NOW, "plain-card")).toBeNull();
    expect(buildNextRepeatOccurrence(makeItem({ repeatCycle: "none" }), NOW, "none-card")).toBeNull();
  });

  it("shows a paused-until date and next date on a card surface", () => {
    const item = makeItem({ id: "until-card", title: "Paused until card", dueAt: date("2026-12-24"), repeatCycle: "weekly" });
    const paused = applyPauseRepeatUntil(item, "2026-12-31", NOW).item;
    const markup = surfaceMarkup("Today", paused);
    expect(markup).toContain("Paused by you until Dec 31");
    expect(markup).toContain("Next date: Jan 7");
  });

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
