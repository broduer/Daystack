import { describe, expect, it } from "vitest";
import { addDays, formatShortDate } from "../lib/dates";
import { repeatFinishCountLine, repeatFinishedCopies } from "../lib/repeat-actions";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);

describe("recurring card finish count", () => {
  it("counts done copies of the same repeating series and picks the newest finish date", () => {
    const items = [
      makeScenarioItem(NOW, {
        id: "done-1",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(NOW, -21).toISOString(),
        dueAt: null,
        expiresAt: null,
      }),
      makeScenarioItem(NOW, {
        id: "done-2",
        title: "  water   THE plants ",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(NOW, -7).toISOString(),
        dueAt: null,
        expiresAt: null,
      }),
      makeScenarioItem(NOW, {
        id: "active",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "weekly",
        lastDoneAt: addDays(NOW, -7).toISOString(),
        dueAt: addDays(NOW, 1).toISOString(),
        expiresAt: null,
      }),
      // Other series and non-repeating done cards must not count.
      makeScenarioItem(NOW, {
        id: "other-title",
        title: "Water the herbs",
        category: "Home",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(NOW, -2).toISOString(),
      }),
      makeScenarioItem(NOW, {
        id: "other-category",
        title: "Water the plants",
        category: "Money",
        repeatCycle: "weekly",
        status: "done",
        completedAt: addDays(NOW, -2).toISOString(),
      }),
      makeScenarioItem(NOW, {
        id: "no-repeat",
        title: "Water the plants",
        category: "Home",
        repeatCycle: "none",
        status: "done",
        completedAt: addDays(NOW, -2).toISOString(),
      }),
    ];
    const active = items[2]!;

    expect(repeatFinishedCopies(items, active)).toEqual({
      count: 2,
      lastDone: new Date(addDays(NOW, -7).toISOString()),
    });
    expect(repeatFinishCountLine(items, active)).toBe(
      `Finished 2 times · Last ${formatShortDate(addDays(NOW, -7))}`,
    );
  });

  it("uses the card's own last finish when it is newer than saved done copies", () => {
    const items = [
      makeScenarioItem(NOW, {
        id: "done-1",
        title: "Clean filter",
        category: "Home",
        repeatCycle: "monthly",
        status: "done",
        completedAt: addDays(NOW, -30).toISOString(),
      }),
      makeScenarioItem(NOW, {
        id: "active",
        title: "Clean filter",
        category: "Home",
        repeatCycle: "monthly",
        lastDoneAt: addDays(NOW, -1).toISOString(),
        dueAt: addDays(NOW, 20).toISOString(),
      }),
    ];
    expect(repeatFinishCountLine(items, items[1]!)).toBe(
      `Finished 1 time · Last ${formatShortDate(addDays(NOW, -1))}`,
    );
  });

  it("returns nothing for a card with no finished copies or for a plain card", () => {
    const active = makeScenarioItem(NOW, {
      id: "active",
      title: "Fresh repeat",
      category: "Home",
      repeatCycle: "daily",
      dueAt: addDays(NOW, 1).toISOString(),
    });
    const plain = makeScenarioItem(NOW, {
      id: "plain",
      title: "Plain card",
      category: "Home",
      repeatCycle: "none",
      dueAt: addDays(NOW, 1).toISOString(),
    });
    expect(repeatFinishedCopies([active], active)).toEqual({ count: 0, lastDone: null });
    expect(repeatFinishCountLine([active], active)).toBeNull();
    expect(repeatFinishCountLine([plain], plain)).toBeNull();
  });

  it("counts a done repeating card itself and falls back to lastDoneAt when completedAt is missing", () => {
    const done = makeScenarioItem(NOW, {
      id: "done",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      status: "done",
      completedAt: null,
      lastDoneAt: addDays(NOW, -3).toISOString(),
    });
    expect(repeatFinishedCopies([done], done)).toEqual({
      count: 1,
      lastDone: new Date(addDays(NOW, -3).toISOString()),
    });
    expect(repeatFinishCountLine([done], done)).toBe(
      `Finished 1 time · Last ${formatShortDate(addDays(NOW, -3))}`,
    );
  });
});
