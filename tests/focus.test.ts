import { describe, expect, it, vi } from "vitest";
import {
  FOCUS_CHOICES,
  buildFocusPlan,
  createFocusSession,
  focusProgress,
  focusSessionKey,
  focusTick,
  formatFocusClock,
  getFocusNotificationPermission,
  isFocusChoice,
  nextFocusEntry,
  normalizeFocusMinutes,
  shouldFireFocusNotification,
  syncFocusSession,
  toggleFocusNotification,
  toggleFocusPause,
} from "../lib/focus";
import {
  FOCUS_STORAGE_KEY,
  defaultFocusState,
  parseFocusState,
  serializeFocusState,
  type FocusState,
} from "../lib/focus-state";
import { addDays, endOfDay } from "../lib/dates";
import type { Item, ItemStatus } from "../lib/types";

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
      id: "urgent",
      title: "Send landlord the rent receipt",
      category: "Money",
      effortMins: 5,
      dueAt: endOfDay(now).toISOString(),
    }),
    makeItem({
      id: "bill",
      title: "Pay electric bill",
      category: "Money",
      effortMins: 10,
      amount: 142,
      dueAt: endOfDay(addDays(now, 2)).toISOString(),
    }),
    makeItem({
      id: "big",
      title: "Clean the garage",
      category: "Home",
      effortMins: 30,
      dueAt: endOfDay(now).toISOString(),
    }),
    makeItem({
      id: "later-big",
      title: "Deep clean the oven",
      category: "Home",
      effortMins: 45,
      expiresAt: endOfDay(addDays(now, 4)).toISOString(),
    }),
    statusItem("snoozed", {
      id: "woke-up",
      title: "Water the plants",
      effortMins: 5,
      snoozedUntil: new Date(now.getTime() - 60_000).toISOString(),
    }),
    statusItem("done", {
      id: "done-small",
      title: "Take out trash",
      effortMins: 5,
      dueAt: endOfDay(now).toISOString(),
    }),
    statusItem("snoozed", {
      id: "snoozed-small",
      title: "Call the dentist",
      effortMins: 5,
      dueAt: endOfDay(now).toISOString(),
    }),
  ];
}

describe("focus plan time filter", () => {
  it("offers only active cards whose effort fits the chosen window", () => {
    const plan = buildFocusPlan(sampleItems(), 15, now);
    expect(plan.budgetMins).toBe(15);
    expect(plan.eligible.map((entry) => entry.item.id)).toEqual(["urgent", "bill", "woke-up"]);
    expect(plan.eligible.every((entry) => entry.item.effortMins <= 15)).toBe(true);
    expect(plan.totalActive).toBe(5);
    expect(plan.skippedCount).toBe(2);
  });

  it("sorts eligible cards by stack priority, not by input order", () => {
    const reversed = [...sampleItems()].reverse();
    const plan = buildFocusPlan(reversed, 15, now);
    expect(plan.eligible.map((entry) => entry.item.id)).toEqual(["urgent", "bill", "woke-up"]);
    expect(plan.eligible[0].score).toBeGreaterThanOrEqual(plan.eligible[1].score);
  });

  it("changes the list when the window changes", () => {
    const items = sampleItems();
    expect(buildFocusPlan(items, 5, now).eligible.map((entry) => entry.item.id)).toEqual(["urgent", "woke-up"]);
    expect(buildFocusPlan(items, 10, now).eligible.map((entry) => entry.item.id)).toEqual([
      "urgent",
      "bill",
      "woke-up",
    ]);
    expect(buildFocusPlan(items, 30, now).eligible.map((entry) => entry.item.id)).toEqual([
      "urgent",
      "big",
      "bill",
      "woke-up",
    ]);
    expect(buildFocusPlan(items, 60, now).eligible.map((entry) => entry.item.id)).toEqual([
      "urgent",
      "big",
      "bill",
      "woke-up",
      "later-big",
    ]);
  });

  it("excludes done cards, still-snoozed cards, and cards over budget", () => {
    const plan = buildFocusPlan(sampleItems(), 5, now);
    const ids = plan.eligible.map((entry) => entry.item.id);
    expect(ids).not.toContain("done-small");
    expect(ids).not.toContain("snoozed-small");
    expect(ids).not.toContain("bill");
    expect(ids).not.toContain("big");
  });

  it("returns an empty plan when nothing fits or nothing is active", () => {
    const none = buildFocusPlan(sampleItems(), 0, now);
    expect(none.eligible).toEqual([]);
    expect(none.totalActive).toBe(5);
    expect(none.skippedCount).toBe(5);

    const finished = sampleItems().map((item) =>
      item.status === "done" ? item : { ...item, status: "done" as const, completedAt: now.toISOString() },
    );
    const empty = buildFocusPlan(finished, 60, now);
    expect(empty.eligible).toEqual([]);
    expect(empty.totalActive).toBe(0);
    expect(empty.skippedCount).toBe(0);
  });

  it("has stable time choices and a guard for unknown values", () => {
    expect(FOCUS_CHOICES).toEqual([5, 15, 30, 60]);
    expect(isFocusChoice(15)).toBe(true);
    expect(isFocusChoice(25)).toBe(false);
    expect(isFocusChoice("15")).toBe(false);
  });
});

describe("focus timer done path", () => {
  it("counts down and finishes at zero", () => {
    let session = createFocusSession("urgent", 15);
    expect(session.status).toBe("running");
    expect(session.durationSec).toBe(900);
    expect(formatFocusClock(session.secondsLeft)).toBe("15:00");
    expect(focusProgress(session)).toBe(0);

    session = focusTick(session, 300);
    expect(session.secondsLeft).toBe(600);
    expect(formatFocusClock(session.secondsLeft)).toBe("10:00");
    expect(focusProgress(session)).toBeCloseTo(1 / 3);

    session = focusTick(session, 600);
    expect(session.secondsLeft).toBe(0);
    expect(session.status).toBe("complete");
    expect(focusProgress(session)).toBe(1);
    expect(formatFocusClock(session.secondsLeft)).toBe("00:00");
  });

  it("clamps overrun, ignores paused ticks, and stays complete once done", () => {
    let session = createFocusSession("urgent", 1);
    session = focusTick(session, 500);
    expect(session.secondsLeft).toBe(0);
    expect(session.status).toBe("complete");
    expect(focusTick(session, 10)).toBe(session);
    expect(toggleFocusPause(session)).toBe(session);

    let paused = toggleFocusPause(createFocusSession("bill", 5));
    expect(paused.status).toBe("paused");
    expect(focusTick(paused, 30)).toBe(paused);
    expect(paused.secondsLeft).toBe(300);
    paused = toggleFocusPause(paused);
    expect(paused.status).toBe("running");
    expect(focusTick(paused, 1).secondsLeft).toBe(299);
  });

  it("formats the clock with zero padding and never shows negative time", () => {
    expect(formatFocusClock(900)).toBe("15:00");
    expect(formatFocusClock(61)).toBe("01:01");
    expect(formatFocusClock(59)).toBe("00:59");
    expect(formatFocusClock(0)).toBe("00:00");
    expect(formatFocusClock(-12)).toBe("00:00");
  });

  it("moves to the next fitting card when the current card is done, and stops when none remain", () => {
    const items = sampleItems();
    const plan = buildFocusPlan(items, 15, now);
    const next = nextFocusEntry(plan, "urgent");
    expect(next?.item.id).toBe("bill");

    const afterDone = buildFocusPlan(
      items.map((item) =>
        item.id === "urgent" ? { ...item, status: "done" as const, completedAt: now.toISOString() } : item,
      ),
      15,
      now,
    );
    expect(nextFocusEntry(afterDone, "urgent")?.item.id).toBe("bill");

    const onlyOne = buildFocusPlan([items[0]], 15, now);
    expect(nextFocusEntry(onlyOne, "urgent")).toBeNull();
    expect(nextFocusEntry(buildFocusPlan([], 15, now), "urgent")).toBeNull();
  });

  it("wraps back to the first fitting card after the last one finishes", () => {
    const plan = buildFocusPlan(sampleItems(), 15, now);
    expect(nextFocusEntry(plan, "woke-up")?.item.id).toBe("urgent");
  });

  it("resyncs with the wall clock when ticks are delayed", () => {
    const start = 1_000_000;
    let session = createFocusSession("urgent", 15, start);
    expect(session.endsAt).toBe(start + 900_000);

    // A throttled tab that missed five minutes should still show ten minutes left.
    session = syncFocusSession(session, start + 300_000);
    expect(session.secondsLeft).toBe(600);
    expect(session.status).toBe("running");
    expect(syncFocusSession(session, start + 300_000)).toBe(session);

    session = syncFocusSession(session, start + 900_000);
    expect(session.secondsLeft).toBe(0);
    expect(session.status).toBe("complete");
    expect(session.endsAt).toBeNull();
    expect(syncFocusSession(session, start + 2_000_000)).toBe(session);
  });

  it("pauses on the remaining time and resumes with a fresh deadline", () => {
    const start = 2_000_000;
    let session = syncFocusSession(createFocusSession("bill", 5, start), start + 61_000);
    expect(session.secondsLeft).toBe(239);

    session = toggleFocusPause(session, start + 61_000);
    expect(session.status).toBe("paused");
    expect(session.endsAt).toBeNull();
    expect(session.secondsLeft).toBe(239);
    // A paused timer ignores wall-clock time passing.
    expect(syncFocusSession(session, start + 600_000)).toBe(session);

    session = toggleFocusPause(session, start + 600_000);
    expect(session.status).toBe("running");
    expect(session.endsAt).toBe(start + 600_000 + 239_000);
    expect(syncFocusSession(session, start + 600_000 + 238_000).secondsLeft).toBe(1);
    expect(syncFocusSession(session, start + 600_000 + 239_000).status).toBe("complete");
  });
});

describe("focus plan snooze path", () => {
  it("removes a snoozed card from the plan and moves to the next fitting card", () => {
    const items = sampleItems();
    const plan = buildFocusPlan(items, 15, now);
    expect(plan.eligible.map((entry) => entry.item.id)).toEqual(["urgent", "bill", "woke-up"]);
    expect(nextFocusEntry(plan, "bill")?.item.id).toBe("woke-up");

    const snoozedUntil = addDays(now, 1);
    snoozedUntil.setHours(8, 0, 0, 0);
    const afterSnooze = buildFocusPlan(
      items.map((item) =>
        item.id === "bill" ? { ...item, status: "snoozed" as const, snoozedUntil: snoozedUntil.toISOString() } : item,
      ),
      15,
      now,
    );
    expect(afterSnooze.eligible.map((entry) => entry.item.id)).toEqual(["urgent", "woke-up"]);
    expect(afterSnooze.eligible.some((entry) => entry.item.id === "bill")).toBe(false);
    expect(nextFocusEntry(afterSnooze, "bill")?.item.id).toBe("urgent");
    expect(nextFocusEntry(afterSnooze, "urgent")?.item.id).toBe("woke-up");
  });

  it("returns no next card when the last fitting card is snoozed", () => {
    const items = [
      makeItem({ id: "only", title: "Water plants", effortMins: 5, dueAt: endOfDay(now).toISOString() }),
    ];
    const plan = buildFocusPlan(items, 15, now);
    expect(plan.eligible).toHaveLength(1);
    expect(nextFocusEntry(plan, "only")).toBeNull();

    const afterSnooze = buildFocusPlan(
      items.map((item) => ({
        ...item,
        status: "snoozed" as const,
        snoozedUntil: addDays(now, 1).toISOString(),
      })),
      15,
      now,
    );
    expect(afterSnooze.eligible).toEqual([]);
    expect(afterSnooze.totalActive).toBe(0);
    expect(nextFocusEntry(afterSnooze, "only")).toBeNull();
  });

  it("keeps moved snoozed cards out of the plan and brings woke cards back", () => {
    const snoozedFuture = statusItem("snoozed", {
      id: "snoozed-future",
      title: "Call the dentist",
      effortMins: 5,
    });
    const snoozedPast = statusItem("snoozed", {
      id: "snoozed-past",
      title: "Water plants",
      effortMins: 5,
      snoozedUntil: new Date(now.getTime() - 1000).toISOString(),
    });
    const plan = buildFocusPlan([snoozedFuture, snoozedPast], 15, now);
    expect(plan.eligible.map((entry) => entry.item.id)).toEqual(["snoozed-past"]);
  });
});

describe("focus persistence across navigation and reload", () => {
  it("restores a running session after reload and resyncs the remaining time", () => {
    const start = 5_000_000;
    const saved: FocusState = {
      minutes: 30,
      notify: true,
      active: true,
      session: createFocusSession("urgent", 30, start),
      cleared: false,
      notifiedSessionKey: null,
    };
    const raw = serializeFocusState(saved);
    expect(JSON.parse(raw).version).toBe(1);

    // Reload 5 minutes later: the same session continues with 25 minutes left.
    const reloaded = parseFocusState(raw, start + 300_000);
    expect(reloaded.active).toBe(true);
    expect(reloaded.minutes).toBe(30);
    expect(reloaded.notify).toBe(true);
    expect(reloaded.session?.itemId).toBe("urgent");
    expect(reloaded.session?.status).toBe("running");
    expect(reloaded.session?.secondsLeft).toBe(1500);
    expect(focusSessionKey(reloaded.session!)).toBe(`urgent:${start}`);

    // Reload after the deadline: it comes back complete instead of running past zero.
    const finished = parseFocusState(raw, start + 2_000_000);
    expect(finished.active).toBe(true);
    expect(finished.session?.status).toBe("complete");
    expect(finished.session?.secondsLeft).toBe(0);
  });

  it("keeps paused sessions paused and drops invalid or inactive saved sessions", () => {
    const pausedSession = toggleFocusPause(createFocusSession("bill", 15, 1_000_000), 1_000_000);
    const paused = parseFocusState(
      serializeFocusState({
        minutes: 15,
        notify: false,
        active: true,
        session: pausedSession,
        cleared: false,
        notifiedSessionKey: null,
      }),
      9_000_000,
    );
    expect(paused.active).toBe(true);
    expect(paused.session?.status).toBe("paused");
    expect(paused.session?.secondsLeft).toBe(900);

    const inactive = parseFocusState(
      serializeFocusState({ ...defaultFocusState(), minutes: 45, notify: true }),
      9_000_000,
    );
    expect(inactive.active).toBe(false);
    expect(inactive.session).toBeNull();
    expect(inactive.minutes).toBe(45);
    expect(inactive.notify).toBe(true);

    expect(FOCUS_STORAGE_KEY).toBe("daystack:focus:v1");
    expect(parseFocusState(null, 1).active).toBe(false);
    expect(parseFocusState("not json", 1)).toEqual(defaultFocusState());
    expect(
      parseFocusState(JSON.stringify({ version: 1, minutes: 15, notify: false, active: true }), 1).active,
    ).toBe(false);
  });
});

describe("custom focus lengths", () => {
  it("clamps custom minutes to 1-180 and rounds to whole minutes", () => {
    expect(normalizeFocusMinutes(25)).toBe(25);
    expect(normalizeFocusMinutes("45")).toBe(45);
    expect(normalizeFocusMinutes(0)).toBe(1);
    expect(normalizeFocusMinutes(-10)).toBe(1);
    expect(normalizeFocusMinutes(999)).toBe(180);
    expect(normalizeFocusMinutes(12.6)).toBe(13);
    expect(normalizeFocusMinutes("", 30)).toBe(30);
    expect(normalizeFocusMinutes("abc")).toBe(15);
    expect(normalizeFocusMinutes(undefined, 20)).toBe(20);
  });

  it("starts a custom-length session, fits cards for that window, and restores it", () => {
    const start = 1_000_000;
    const session = createFocusSession("big", 25, start);
    expect(session.durationSec).toBe(1500);
    expect(session.status).toBe("running");
    expect(formatFocusClock(session.secondsLeft)).toBe("25:00");

    const plan = buildFocusPlan(sampleItems(), normalizeFocusMinutes(25), now);
    expect(plan.budgetMins).toBe(25);
    expect(plan.eligible.map((entry) => entry.item.id)).toEqual(["urgent", "bill", "woke-up"]);
    expect(plan.skippedCount).toBe(2);

    const restored = parseFocusState(
      serializeFocusState({
        minutes: 25,
        notify: false,
        active: true,
        session,
        cleared: false,
        notifiedSessionKey: null,
      }),
      start + 60_000,
    );
    expect(restored.minutes).toBe(25);
    expect(restored.session?.durationSec).toBe(1500);
    expect(restored.session?.secondsLeft).toBe(1440);
  });
});

describe("focus timer notification toggle", () => {
  it("turns the toggle on and off for each browser permission", () => {
    expect(toggleFocusNotification(false, "granted")).toEqual({ notify: true, requestPermission: false });
    expect(toggleFocusNotification(true, "granted")).toEqual({ notify: false, requestPermission: false });
    expect(toggleFocusNotification(false, "default")).toEqual({ notify: false, requestPermission: true });
    expect(toggleFocusNotification(true, "default")).toEqual({ notify: false, requestPermission: false });
    expect(toggleFocusNotification(false, "denied")).toEqual({ notify: false, requestPermission: false });
    expect(toggleFocusNotification(false, "unsupported")).toEqual({ notify: false, requestPermission: false });
  });

  it("fires the completion alert once per session only when the toggle is on and granted", () => {
    const base = {
      notify: true,
      permission: "granted" as const,
      status: "complete" as const,
      sessionKey: "urgent:1000",
      notifiedKey: null,
    };
    expect(shouldFireFocusNotification(base)).toBe(true);
    expect(shouldFireFocusNotification({ ...base, notifiedKey: "urgent:1000" })).toBe(false);
    expect(shouldFireFocusNotification({ ...base, notify: false })).toBe(false);
    expect(shouldFireFocusNotification({ ...base, permission: "default" })).toBe(false);
    expect(shouldFireFocusNotification({ ...base, permission: "denied" })).toBe(false);
    expect(shouldFireFocusNotification({ ...base, status: "running" })).toBe(false);
    expect(shouldFireFocusNotification({ ...base, status: "paused" })).toBe(false);
  });

  it("remembers the notification toggle and the alerted session across reloads", () => {
    const start = 7_000_000;
    const raw = serializeFocusState({
      minutes: 15,
      notify: true,
      active: true,
      session: createFocusSession("urgent", 15, start),
      cleared: false,
      notifiedSessionKey: "urgent:old",
    });
    const earlier = parseFocusState(raw, start + 1_000);
    expect(earlier.notify).toBe(true);
    expect(earlier.notifiedSessionKey).toBe("urgent:old");

    const completed = parseFocusState(raw, start + 900_000);
    expect(completed.session?.status).toBe("complete");
    expect(
      shouldFireFocusNotification({
        notify: completed.notify,
        permission: "granted",
        status: completed.session!.status,
        sessionKey: focusSessionKey(completed.session!),
        notifiedKey: completed.notifiedSessionKey,
      }),
    ).toBe(true);
  });

  it("reads the browser permission when available", () => {
    try {
      vi.stubGlobal("Notification", { permission: "granted" });
      expect(getFocusNotificationPermission()).toBe("granted");
      vi.stubGlobal("Notification", { permission: "denied" });
      expect(getFocusNotificationPermission()).toBe("denied");
      vi.stubGlobal("Notification", { permission: "default" });
      expect(getFocusNotificationPermission()).toBe("default");
      vi.stubGlobal("Notification", undefined);
      expect(getFocusNotificationPermission()).toBe("unsupported");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
