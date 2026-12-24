import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  buildKeptUndoScenario,
  buildKeptUndoBaseStorage,
  makeScenarioItem,
  type KeptUndoKind,
  type KeptUndoScenario,
} from "../helpers/kept-undo-scenarios";
import {
  KEPT_UNDO_RESTORE_STORAGE_KEYS,
  keptUndoRestoreMismatch,
} from "../helpers/kept-undo-restore-assertions";
import { KEPT_UNDO_REAL_FLOWS, type KeptUndoRealFlow } from "./kept-undo-flows";
import {
  FOCUS_LOG_STORAGE_KEY,
  MAX_FOCUS_LOG_ENTRIES,
  parseFocusLog,
  serializeFocusLog,
  type FocusLogEntry,
} from "../../lib/focus-log";
import { KEPT_UNDO_KEYS } from "../../lib/kept-undo-keys";
import {
  parseReminderHistory,
  REMINDER_HISTORY_LIMIT,
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../../lib/reminder-history";
import {
  emptyReset,
  serializeBackup,
  serializePersisted,
  STORAGE_KEY,
} from "../../lib/storage";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

async function seedScenario(page: Page, scenario: KeptUndoScenario): Promise<void> {
  await page.addInitScript((storage) => {
    if (window.localStorage.getItem("__daystack_all_slots_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_all_slots_seeded", "1");
  }, scenario.storage);
}

async function storedKey(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key);
}

async function seedRawStorage(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_raw_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_raw_seeded", "1");
  }, storage);
}

async function tamperStoredCopy(page: Page, key: string): Promise<string> {
  const raw = await page.evaluate((storageKey) => {
    const stored = window.localStorage.getItem(storageKey);
    if (!stored) throw new Error("missing stored copy");
    const parsed = JSON.parse(stored) as Record<string, unknown>;
    parsed.clearedAt = new Date(Date.now() + 1000).toISOString();
    const next = JSON.stringify(parsed);
    window.localStorage.setItem(storageKey, next);
    return next;
  }, key);
  return raw;
}

async function readStored(page: Page, keys: readonly string[]): Promise<Record<string, string | null>> {
  return page.evaluate(
    (storageKeys) =>
      Object.fromEntries(storageKeys.map((key) => [key, window.localStorage.getItem(key)])),
    [...keys],
  );
}

async function expectRestored(
  page: Page,
  id: KeptUndoKind,
  now: number,
): Promise<void> {
  const raw = await readStored(page, KEPT_UNDO_RESTORE_STORAGE_KEYS);
  expect(keptUndoRestoreMismatch(id, raw, now)).toBeNull();
}

async function runRealFlow(
  page: Page,
  flow: KeptUndoRealFlow,
  now: number,
): Promise<void> {
  await flow.prepare(page, now);
  await flow.act(page, now);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS[flow.kind])).not.toBeNull();
}

test.describe("real creation flows reach the shared notice on another screen and Undo restores each kind", () => {
  for (const flow of KEPT_UNDO_REAL_FLOWS) {
    test(`${flow.id}: ${flow.label}`, async ({ page }) => {
      const now = Date.now();
      await runRealFlow(page, flow, now);
      await page.goto(flow.otherRoute);

      const notice = page.locator("[data-kept-undo-notice]");
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(flow.noticeMessage);
      await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/\d+h( \d+m)? left/);

      await notice.getByRole("button", { name: flow.noticeAction, exact: true }).click();
      await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS[flow.kind])).toBeNull();
      await expect(notice).toHaveCount(0);
      await expectRestored(page, flow.kind, now);
    });
  }
});

test.describe("real creation flows appear in Recovery and Undo restores each kind", () => {
  for (const flow of KEPT_UNDO_REAL_FLOWS) {
    test(`${flow.id}: ${flow.label}`, async ({ page }) => {
      const now = Date.now();
      await runRealFlow(page, flow, now);
      await page.goto("/settings");

      await expect(page.getByRole("heading", { name: "Kept Undo copies." })).toBeVisible();
      await expect(
        page.getByText(`Restores ${flow.recoveryRestores}.`, { exact: true }),
      ).toBeVisible();
      const undo = page.getByRole("button", {
        name: `Undo kept copy: ${flow.recoveryLabel}`,
        exact: true,
      });
      await expect(undo).toBeEnabled();
      await undo.click();

      await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS[flow.kind])).toBeNull();
      await expect(undo).toHaveCount(0);
      await expectRestored(page, flow.kind, now);
    });
  }
});

test("an expired restore notice is hidden on another screen and its copy is removed", async ({
  page,
}) => {
  const now = Date.now();
  const restore = buildKeptUndoScenario("restore", new Date(now));
  const restoreFile = JSON.parse(restore.storage[restore.copyKey]) as {
    savedAt: string;
  };
  restoreFile.savedAt = new Date(now - 25 * HOUR).toISOString();
  restore.storage[restore.copyKey] = JSON.stringify(restoreFile);
  await seedScenario(page, restore);
  await page.goto("/week");
  await expect(page.getByText("Restore backup (1 card)")).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-notice]")).toHaveCount(0);
  await expect.poll(() => storedKey(page, restore.copyKey)).toBeNull();
});

test("an expired shopping-trip notice is hidden on another screen and its copy is removed", async ({
  page,
}) => {
  const now = Date.now();
  const trip = buildKeptUndoScenario("shoppingTrip", new Date(now));
  const tripFile = JSON.parse(trip.storage[trip.copyKey]) as {
    completedAt: string;
  };
  tripFile.completedAt = new Date(now - 25 * HOUR).toISOString();
  trip.storage[trip.copyKey] = JSON.stringify(tripFile);
  await seedScenario(page, trip);
  await page.goto("/week");
  await expect(page.getByText("Shopping trip (1 row)")).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-notice]")).toHaveCount(0);
  await expect.poll(() => storedKey(page, trip.copyKey)).toBeNull();
});

test("a near-expiry restore notice shows on Week, then expires live without a reload", async ({
  page,
}) => {
  const now = Date.now();
  const restore = buildKeptUndoScenario("restore", new Date(now));
  const restoreFile = JSON.parse(restore.storage[restore.copyKey]) as {
    savedAt: string;
  };
  restoreFile.savedAt = new Date(now - DAY + 6000).toISOString();
  restore.storage[restore.copyKey] = JSON.stringify(restoreFile);
  await seedScenario(page, restore);
  await page.goto("/week");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText(restore.noticeMessage);
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, restore.copyKey)).toBeNull();
});

test("a near-expiry shopping-trip notice shows on Week, then expires live without a reload", async ({
  page,
}) => {
  const now = Date.now();
  const trip = buildKeptUndoScenario("shoppingTrip", new Date(now));
  const tripFile = JSON.parse(trip.storage[trip.copyKey]) as {
    completedAt: string;
  };
  tripFile.completedAt = new Date(now - DAY + 6000).toISOString();
  trip.storage[trip.copyKey] = JSON.stringify(tripFile);
  await seedScenario(page, trip);
  await page.goto("/week");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText(trip.noticeMessage);
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, trip.copyKey)).toBeNull();
});

test("a real backup restore shows its notice on another screen and Undo restores from the notice", async ({
  page,
}) => {
  const now = Date.now();
  const restored = makeScenarioItem(new Date(now), {
    id: "restored-card",
    title: "Restored card",
    nextAction: "Back again.",
  });
  const current = makeScenarioItem(new Date(now), {
    id: "current-card",
    title: "Current card",
    nextAction: "Stay here.",
  });
  const backup = serializeBackup(
    { items: [current], reset: emptyReset(new Date(now)) },
    new Date(now),
  );
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [restored], reset: emptyReset(new Date(now)) }),
  });
  await page.goto("/week");
  await page.locator('#main-content input[type="file"]').setInputFiles({
    name: "daystack-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(backup, "utf8"),
  });
  const dialog = page.locator("dialog[open]").filter({ hasText: "Restore this backup?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Restore backup", exact: true }).click();
  await expect(page.getByText("Backup restored")).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.restore)).not.toBeNull();

  await page.goto("/pantry");
  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("Restore backup (1 card) is kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/\d+h( \d+m)? left/);
  await notice.getByRole("button", { name: "Undo restore", exact: true }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.restore)).toBeNull();
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("Restore undone")).toBeVisible();
  await expectRestored(page, "restore", now);
});

test("a real shopping trip shows its notice on another screen and Undo restores from the notice", async ({
  page,
}) => {
  const now = Date.now();
  const pasta = makeScenarioItem(new Date(now), {
    id: "pasta",
    title: "Pasta",
    nextAction: "Cook it.",
    category: "Food",
    locationHint: "Cupboard",
    quantity: 0,
    unit: "box",
    lowStockThreshold: 2,
  });
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [pasta], reset: emptyReset(new Date(now)) }),
  });
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Start shopping trip" }).click();
  await page.getByRole("checkbox", { name: "Tick Pasta as bought" }).click();
  await page.getByRole("button", { name: "Add 1 ticked shopping row to Pantry" }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.shoppingTrip)).not.toBeNull();

  await page.goto("/week");
  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("Shopping trip (1 row) is kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/\d+h( \d+m)? left/);
  await notice.getByRole("button", { name: "Undo trip", exact: true }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.shoppingTrip)).toBeNull();
  await expect(notice).toHaveCount(0);
  await expect(page.getByText("Shopping trip undone")).toBeVisible();
  await expectRestored(page, "shoppingTrip", now);
});

test("a real focus-history clear copy expires live on another screen without a reload", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [], undefined, {
      [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog(focusSeedEntries(now)),
    }),
  );
  await page.goto("/week");
  await page.getByRole("button", { name: "Clear focus history" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear history", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.focusHistory)).not.toBeNull();

  // Age the real copy to six seconds before its 24-hour end, then open another screen.
  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error("missing focus-history clear copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = new Date(Date.now() - 24 * 60 * 60 * 1000 + 6000).toISOString();
    window.localStorage.setItem(key, JSON.stringify(parsed));
  }, KEPT_UNDO_KEYS.focusHistory);
  await page.goto("/pantry");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("2 cleared sessions are kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, KEPT_UNDO_KEYS.focusHistory)).toBeNull();
});

type ClearLogId = "reminderHistory" | "focusHistory";

function focusSeedEntries(now: number): FocusLogEntry[] {
  return [
    {
      id: "f-1",
      itemId: "card-1",
      itemTitle: "Card 1",
      minutes: 25,
      finishedAt: new Date(now - 2 * HOUR).toISOString(),
    },
    {
      id: "f-2",
      itemId: "card-2",
      itemTitle: "Card 2",
      minutes: 25,
      finishedAt: new Date(now - HOUR).toISOString(),
    },
  ];
}

async function openClearToast(
  page: Page,
  id: ClearLogId,
  now: number,
): Promise<Locator> {
  const dueAt = new Date(now + 3 * HOUR).toISOString();
  const reminders: ReminderHistoryEntry[] = [1, 2].map((index) => ({
    id: reminderOccurrenceId(`card-${index}`, dueAt),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(now - 30 * 60 * 1000).toISOString(),
  }));
  const storage =
    id === "reminderHistory"
      ? buildKeptUndoBaseStorage(new Date(now), [], undefined, {
          [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory(reminders),
        })
      : buildKeptUndoBaseStorage(new Date(now), [], undefined, {
          [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog(focusSeedEntries(now)),
        });
  await seedRawStorage(page, storage);
  if (id === "reminderHistory") {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Clear history", exact: true }).click();
  } else {
    await page.goto("/week");
    await page.getByRole("button", { name: "Clear focus history" }).click();
  }
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear history", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS[id])).not.toBeNull();
  return page
    .getByRole("status")
    .filter({ hasText: id === "reminderHistory" ? "Reminder history cleared" : "Focus history cleared" });
}

async function liveEntriesCount(page: Page, id: ClearLogId): Promise<number> {
  if (id === "reminderHistory") {
    return parseReminderHistory(await storedKey(page, REMINDER_HISTORY_STORAGE_KEY)).length;
  }
  return parseFocusLog(await storedKey(page, FOCUS_LOG_STORAGE_KEY)).length;
}

async function injectNewerReminders(page: Page, now: number): Promise<void> {
  const dueAt = new Date(now + 3 * HOUR).toISOString();
  const entries: ReminderHistoryEntry[] = Array.from(
    { length: REMINDER_HISTORY_LIMIT },
    (_, index) => ({
      id: reminderOccurrenceId(`new-${index}`, dueAt),
      itemId: `new-${index}`,
      itemTitle: `New ${index}`,
      dueAt,
      outcome: "shown" as const,
      snoozedTo: null,
      occurredAt: new Date(now - 10 * 60 * 1000 + index * 1000).toISOString(),
    }),
  );
  const next = serializeReminderHistory(entries);
  await page.evaluate(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
    },
    { key: REMINDER_HISTORY_STORAGE_KEY, value: next },
  );
}

async function injectNewerFocus(page: Page, now: number): Promise<void> {
  const entries: FocusLogEntry[] = Array.from(
    { length: MAX_FOCUS_LOG_ENTRIES },
    (_, index) => ({
      id: `new-${index}`,
      itemId: `new-${index}`,
      itemTitle: `New ${index}`,
      minutes: 25,
      finishedAt: new Date(now - 40 * 60 * 1000 + index * 1000).toISOString(),
    }),
  );
  const next = serializeFocusLog(entries);
  await page.evaluate(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
    },
    { key: FOCUS_LOG_STORAGE_KEY, value: next },
  );
}

for (const id of ["reminderHistory", "focusHistory"] as const) {
  const copyKey = KEPT_UNDO_KEYS[id];
  const logLabel = id === "reminderHistory" ? "reminder history" : "focus history";

  test(`${logLabel} toast Undo says why when its copy expired`, async ({ page }) => {
    const now = Date.now();
    const toast = await openClearToast(page, id, now);
    await page.clock.setFixedTime(new Date(Date.now() + 25 * HOUR));
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText("Could not undo clear")).toBeVisible();
    await expect(
      page.getByText("The 24-hour Undo copy has expired. Nothing changed."),
    ).toBeVisible();
    expect(await storedKey(page, copyKey)).toBeNull();
    expect(await liveEntriesCount(page, id)).toBe(0);
  });

  test(`${logLabel} toast Undo says why when its copy was replaced`, async ({ page }) => {
    const now = Date.now();
    const toast = await openClearToast(page, id, now);
    const tampered = await tamperStoredCopy(page, copyKey);
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText("Could not undo clear")).toBeVisible();
    await expect(
      page.getByText("A newer change replaced this copy. Nothing changed."),
    ).toBeVisible();
    expect(await storedKey(page, copyKey)).toBe(tampered);
    expect(await liveEntriesCount(page, id)).toBe(0);
  });

  test(`${logLabel} toast Undo says why when its copy is missing`, async ({ page }) => {
    const now = Date.now();
    const toast = await openClearToast(page, id, now);
    await page.evaluate((key) => {
      window.localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: null }));
    }, copyKey);
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText("Could not undo clear")).toBeVisible();
    await expect(
      page.getByText("This Undo copy is no longer available. Nothing changed."),
    ).toBeVisible();
    expect(await storedKey(page, copyKey)).toBeNull();
    expect(await liveEntriesCount(page, id)).toBe(0);
  });

  test(`${logLabel} toast Undo says why when its log changed`, async ({ page }) => {
    const now = Date.now();
    const toast = await openClearToast(page, id, now);
    if (id === "reminderHistory") await injectNewerReminders(page, now);
    else await injectNewerFocus(page, now);
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText("Could not undo clear")).toBeVisible();
    await expect(
      page.getByText(
        id === "reminderHistory"
          ? "Reminder history changed while Undo was running. Nothing changed."
          : "Focus history changed while Undo was running. Nothing changed.",
      ),
    ).toBeVisible();
    expect(await storedKey(page, copyKey)).toBeNull();
    const expectedCount = id === "reminderHistory" ? REMINDER_HISTORY_LIMIT : MAX_FOCUS_LOG_ENTRIES;
    expect(await liveEntriesCount(page, id)).toBe(expectedCount);
    if (id === "reminderHistory") {
      const entries = parseReminderHistory(await storedKey(page, REMINDER_HISTORY_STORAGE_KEY));
      expect(entries.some((entry) => entry.itemId === "card-1")).toBe(false);
    } else {
      const entries = parseFocusLog(await storedKey(page, FOCUS_LOG_STORAGE_KEY));
      expect(entries.some((entry) => entry.id === "f-1" || entry.id === "f-2")).toBe(false);
    }
  });

  test(`${logLabel} toast Undo says why when its copy is not ready`, async ({ page }) => {
    const now = Date.now();
    const toast = await openClearToast(page, id, now);
    await page.evaluate((key) => {
      const holder = window as Window & { __daystackGetItem?: typeof Storage.prototype.getItem };
      holder.__daystackGetItem = Storage.prototype.getItem;
      const original = Storage.prototype.getItem;
      Storage.prototype.getItem = function (this: Storage, storageKey: string) {
        if (this === window.localStorage && storageKey === key) {
          throw new Error("Storage blocked");
        }
        return original.call(this, storageKey);
      };
    }, copyKey);
    await toast.getByRole("button", { name: "Undo", exact: true }).click();
    await page.evaluate(() => {
      const holder = window as Window & { __daystackGetItem?: typeof Storage.prototype.getItem };
      if (holder.__daystackGetItem) Storage.prototype.getItem = holder.__daystackGetItem;
    });
    await expect(page.getByText("Could not undo clear")).toBeVisible();
    await expect(
      page.getByText("Undo is not ready yet. Try again in a moment."),
    ).toBeVisible();
    expect(await storedKey(page, copyKey)).not.toBeNull();
    expect(await liveEntriesCount(page, id)).toBe(0);
  });
}

test("Review move log toast Undo says why when its copy was replaced", async ({ page }) => {
  const now = Date.now();
  const entry = {
    id: "move-1",
    movedAt: new Date(now - 60_000).toISOString(),
    itemId: "card-1",
    itemTitle: "Card 1",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
  const storage = buildKeptUndoBaseStorage(new Date(now), [], undefined, {
    "daystack:review-log:v1": JSON.stringify({ version: 1, entries: [entry] }),
  });
  await seedRawStorage(page, storage);
  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear log", exact: true }).click();
  const toast = page.getByRole("status").filter({ hasText: "Move log cleared" });
  await expect(toast).toBeVisible();
  const tampered = await tamperStoredCopy(page, KEPT_UNDO_KEYS.reviewLog);
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Could not undo clear")).toBeVisible();
  await expect(
    page.getByText("A newer change replaced this copy. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(tampered);
});
