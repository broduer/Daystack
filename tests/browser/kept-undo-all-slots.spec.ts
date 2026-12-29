import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  buildKeptUndoScenario,
  buildKeptUndoBaseStorage,
  makeScenarioItem,
  type KeptUndoScenario,
} from "../helpers/kept-undo-scenarios";
import {
  KEPT_UNDO_RESTORE_STORAGE_KEYS,
  keptUndoRestoreMismatch,
  type KeptUndoRestoreExpectation,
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
import { loadKeptUndoRecoveryEntries } from "../../lib/kept-undo-catalog";
import { SKIPPED_UNDO_ALL_STORAGE_KEY } from "../../lib/kept-undo-skipped";
import { PENDING_UNDO_ALL_STORAGE_KEY } from "../../lib/kept-undo-pending";
import { UNDO_ALL_CLAIM_STORAGE_KEY } from "../../lib/kept-undo-batch-claim";
import { CLEARED_UNDO_ALL_STORAGE_KEY } from "../../lib/kept-undo-cleared";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
} from "../../lib/review-log";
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
  parsePersisted,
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

async function storedSessionKey(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => window.sessionStorage.getItem(storageKey), key);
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

async function failNextReviewBatchRead(page: Page): Promise<void> {
  await page.evaluate((reviewKey) => {
    const holder = window as Window & {
      __reviewReadCount?: number;
      __failReviewRead?: boolean;
    };
    holder.__reviewReadCount = 0;
    holder.__failReviewRead = true;
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === reviewKey && holder.__failReviewRead) {
        holder.__reviewReadCount = (holder.__reviewReadCount ?? 0) + 1;
        if (holder.__reviewReadCount === 2) {
          holder.__failReviewRead = false;
          throw new Error("Storage blocked");
        }
      }
      return original.call(this, key);
    };
  }, KEPT_UNDO_KEYS.reviewLog);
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

async function storageSnapshot(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify(
      Object.fromEntries(
        Array.from({ length: window.localStorage.length }, (_, index) => {
          const key = window.localStorage.key(index);
          return key === null ? ["", null] : [key, window.localStorage.getItem(key)];
        }).sort(([left], [right]) => String(left).localeCompare(String(right))),
      ),
    ),
  );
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
  expected: KeptUndoRestoreExpectation,
): Promise<void> {
  const raw = await readStored(page, KEPT_UNDO_RESTORE_STORAGE_KEYS);
  expect(keptUndoRestoreMismatch(raw, expected)).toBeNull();
}

async function ageStoredCopy(
  page: Page,
  key: string,
  field: "savedAt" | "clearedAt" | "completedAt",
  msLeft: number,
): Promise<void> {
  await page.evaluate(
    ({ storageKey, timeField, left }) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) throw new Error(`missing stored copy ${storageKey}`);
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      parsed[timeField] = new Date(Date.now() - 24 * 60 * 60 * 1000 + left).toISOString();
      window.localStorage.setItem(storageKey, JSON.stringify(parsed));
    },
    { storageKey: key, timeField: field, left: msLeft },
  );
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
      await expectRestored(page, flow.restore(now));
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
      await expectRestored(page, flow.restore(now));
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
  await expectRestored(page, {
    exactItemIds: ["restored-card"],
    items: [{ id: "restored-card", title: "Restored card", nextAction: "Back again." }],
  });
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
  await expectRestored(page, { items: [{ id: "pasta", quantity: 0 }] });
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
  await ageStoredCopy(page, KEPT_UNDO_KEYS.focusHistory, "clearedAt", 6000);
  await page.goto("/pantry");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("2 cleared sessions are kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, KEPT_UNDO_KEYS.focusHistory)).toBeNull();
});

test("a real card edit copy expires live on another screen without a reload", async ({ page }) => {
  const now = Date.now();
  const yogurt = makeScenarioItem(new Date(now), {
    id: "yogurt",
    title: "Yogurt",
    nextAction: "Check the date.",
    locationHint: "Fridge",
  });
  await seedRawStorage(page, buildKeptUndoBaseStorage(new Date(now), [yogurt]));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Yogurt", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit Yogurt" }).click();
  await page.getByLabel("Title").fill("Greek yogurt");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Greek yogurt", exact: true })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();

  await ageStoredCopy(page, KEPT_UNDO_KEYS.cardEdit, "savedAt", 6000);
  await page.goto("/week");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("Card edit to “Greek yogurt” is kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, KEPT_UNDO_KEYS.cardEdit)).toBeNull();
  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string; title: string }> }).items
    : [];
  expect(items.find((item) => item.id === "yogurt")?.title).toBe("Greek yogurt");
});

test("a real Week bulk move copy expires live on another screen without a reload", async ({
  page,
}) => {
  const now = Date.now();
  const oldDue = new Date(now - 2 * DAY).toISOString();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), {
        id: "passport",
        title: "Passport renewal",
        nextAction: "Fill the form.",
        dueAt: oldDue,
      }),
      makeScenarioItem(new Date(now), {
        id: "dentist",
        title: "Dentist call",
        nextAction: "Book a visit.",
        dueAt: oldDue,
        unit: null,
        quantity: 1,
      }),
    ]),
  );
  await page.goto("/week");
  await page.getByRole("checkbox", { name: "Select Passport renewal" }).click();
  await page.getByRole("checkbox", { name: "Select Dentist call" }).click();
  await page.getByRole("button", { name: "Move selected to today" }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

  await ageStoredCopy(page, KEPT_UNDO_KEYS.reviewBulkMove, "savedAt", 6000);
  await page.goto("/pantry");

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("Bulk change (2 moved cards) is kept for Undo for 24 hours.");
  await expect(notice.locator("[data-kept-undo-time-left]")).toHaveText(/left$/);
  await expect(notice).toHaveCount(0, { timeout: 13000 });
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string; dueAt: string | null }> }).items
    : [];
  expect(items.find((item) => item.id === "passport")?.dueAt).not.toBe(oldDue);
  expect(items.find((item) => item.id === "dentist")?.dueAt).not.toBe(oldDue);
});

test("Recovery Undo history lists newest first with made time and Undo all restores every copy", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), {
        id: "yogurt",
        title: "Yogurt",
        nextAction: "Check the date.",
        locationHint: "Fridge",
      }),
      makeScenarioItem(new Date(now), {
        id: "bread",
        title: "Bread",
        nextAction: "Toast a slice.",
        locationHint: "Cupboard",
      }),
    ]),
  );
  await page.goto("/pantry");
  const pantry = page.getByRole("region", { name: "In the pantry" });
  await expect(pantry.getByRole("heading", { name: "Bread", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete Bread from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Yogurt", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit Yogurt" }).click();
  await page.getByLabel("Title").fill("Greek yogurt");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Greek yogurt", exact: true })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();

  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Card edit");
  await expect(rows.nth(1)).toContainText("Deleted Pantry item");
  for (let index = 0; index < 2; index += 1) {
    await expect(rows.nth(index).locator("[data-kept-undo-made]")).toHaveText(/^Made /);
    await expect(rows.nth(index)).toContainText(/left/);
  }

  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "2 kept copies undone.",
  );
  await expect(page.getByText("Kept copies undone", { exact: true })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardEdit)).toBeNull();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  await expect(page.getByText("No kept Undo copies are active.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);

  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string; title: string }> }).items
    : [];
  expect(items.find((item) => item.id === "yogurt")?.title).toBe("Yogurt");
  expect(items.find((item) => item.id === "bread")?.title).toBe("Bread");
});

test("header Undo all drops a replaced copy and still restores the ready copy", async ({
  page,
}) => {
  const now = Date.now();
  const pasta = makeScenarioItem(new Date(now), {
    id: "pasta",
    title: "Pasta",
    nextAction: "Cook it.",
    locationHint: "Cupboard",
    unit: "box",
    quantity: 1,
  });
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [pasta], undefined, {
      [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([
        {
          id: "move-old",
          movedAt: new Date(now - DAY).toISOString(),
          itemId: "card-1",
          itemTitle: "Card 1",
          fromDate: "2026-12-20",
          toDate: "2026-12-23",
        },
      ]),
    }),
  );
  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear log", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

  await page.goto("/pantry");
  const pantry = page.getByRole("region", { name: "In the pantry" });
  await expect(pantry.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete Pasta from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Deleted Pantry item");
  await expect(rows.nth(1)).toContainText("Review move log clear");

  // Replace the older review-log copy after this screen loaded, without a storage event.
  const tampered = await tamperStoredCopy(page, KEPT_UNDO_KEYS.reviewLog);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "1 kept copy undone. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
  );
  await expect(page.getByText("Kept copies undone", { exact: true })).toBeVisible();
  const dropped = page.locator("[data-kept-undo-batch-dropped]");
  await expect(dropped).toBeVisible();
  await expect(dropped).toContainText("Review move log clear");
  await expect(dropped).toContainText("A newer change replaced this copy. Nothing changed.");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(tampered);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string }> }).items
    : [];
  expect(items.some((item) => item.id === "pasta")).toBe(true);
  // The dropped review-log copy changed before the run, so its log stays cleared.
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-old");
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Review move log clear");
});

test("header Undo all drops every copy and writes nothing when all are replaced", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(
      new Date(now),
      [
        makeScenarioItem(new Date(now), {
          id: "pasta",
          title: "Pasta",
          nextAction: "Cook it.",
          locationHint: "Cupboard",
          unit: "box",
          quantity: 1,
        }),
      ],
      undefined,
      {
        [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([
          {
            id: "move-old",
            movedAt: new Date(now - DAY).toISOString(),
            itemId: "card-1",
            itemTitle: "Card 1",
            fromDate: "2026-12-20",
            toDate: "2026-12-23",
          },
        ]),
      },
    ),
  );
  await page.goto("/pantry");
  const pantry = page.getByRole("region", { name: "In the pantry" });
  await expect(pantry.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete Pasta from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear log", exact: true }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Review move log clear");
  await expect(rows.nth(1)).toContainText("Deleted Pantry item");

  // Replace both copies after this screen loaded, without a storage event.
  const tampered = await page.evaluate(
    ({ reviewKey, deletedKey, reviewAt, deletedAt }) => {
      const reviewRaw = window.localStorage.getItem(reviewKey);
      const deletedRaw = window.localStorage.getItem(deletedKey);
      if (!reviewRaw || !deletedRaw) throw new Error("missing stored copies");
      const review = JSON.parse(reviewRaw) as Record<string, unknown>;
      review.clearedAt = reviewAt;
      const deleted = JSON.parse(deletedRaw) as Record<string, unknown>;
      deleted.savedAt = deletedAt;
      const nextReview = JSON.stringify(review);
      const nextDeleted = JSON.stringify(deleted);
      window.localStorage.setItem(reviewKey, nextReview);
      window.localStorage.setItem(deletedKey, nextDeleted);
      return { review: nextReview, deleted: nextDeleted };
    },
    {
      reviewKey: KEPT_UNDO_KEYS.reviewLog,
      deletedKey: KEPT_UNDO_KEYS.deletedItem,
      reviewAt: new Date(now + 1000).toISOString(),
      deletedAt: new Date(now + 500).toISOString(),
    },
  );
  const beforeRun = await storageSnapshot(page);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "No copies restored. Dropped Review move log clear: A newer change replaced this copy. Nothing changed. Dropped Deleted Pantry item: A newer change replaced this copy. Nothing changed.",
  );
  await expect(page.getByText("No copies restored", { exact: true })).toBeVisible();
  const dropped = page.locator("[data-kept-undo-batch-dropped]");
  await expect(dropped).toBeVisible();
  await expect(dropped).toContainText("Review move log clear");
  await expect(dropped).toContainText("Deleted Pantry item");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(tampered.review);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(tampered.deleted);
  expect(await storageSnapshot(page)).toBe(beforeRun);
  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string }> }).items
    : [];
  expect(items.some((item) => item.id === "pasta")).toBe(false);
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-old");
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toBeVisible();
});

test("Undo all skipped copy stays skipped after a reload", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(
      new Date(now),
      [
        makeScenarioItem(new Date(now), {
          id: "pasta",
          title: "Pasta",
          nextAction: "Cook it.",
          locationHint: "Cupboard",
          unit: "box",
          quantity: 1,
        }),
      ],
      undefined,
      {
        [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([
          {
            id: "move-old",
            movedAt: new Date(now - DAY).toISOString(),
            itemId: "card-1",
            itemTitle: "Card 1",
            fromDate: "2026-12-20",
            toDate: "2026-12-23",
          },
        ]),
      },
    ),
  );
  await page.goto("/pantry");
  const pantry = page.getByRole("region", { name: "In the pantry" });
  await expect(pantry.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete Pasta from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear log", exact: true }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  const originalReviewRaw = await storedKey(page, KEPT_UNDO_KEYS.reviewLog);
  const reviewSavedAt = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { clearedAt: string }).clearedAt : null;
  }, KEPT_UNDO_KEYS.reviewLog);

  // Let the preflight read pass, then fail the batch's own read so Undo all
  // stops without changing the copy.
  await page.evaluate((reviewKey) => {
    const holder = window as Window & {
      __reviewReadCount?: number;
      __failReviewRead?: boolean;
    };
    holder.__reviewReadCount = 0;
    holder.__failReviewRead = true;
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === reviewKey && holder.__failReviewRead) {
        holder.__reviewReadCount = (holder.__reviewReadCount ?? 0) + 1;
        if (holder.__reviewReadCount === 2) {
          holder.__failReviewRead = false;
          throw new Error("Storage blocked");
        }
      }
      return original.call(this, key);
    };
  }, KEPT_UNDO_KEYS.reviewLog);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Skipped Review move log clear. 1 kept copy undone.",
  );
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Review move log clear");
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(originalReviewRaw);
  const skippedRaw = await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY);
  expect(skippedRaw).not.toBeNull();
  const skipped = skippedRaw
    ? (JSON.parse(skippedRaw) as { skipped: Array<{ id: string; savedAt: string; fingerprint: string }> })
        .skipped
    : [];
  expect(skipped).toHaveLength(1);
  expect(skipped[0]).toMatchObject({
    id: "reviewLog",
    savedAt: reviewSavedAt,
    label: "Review move log clear",
  });
  expect(skipped[0]!.fingerprint.length).toBeGreaterThan(0);

  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Review move log clear");
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(originalReviewRaw);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(skippedRaw);
});

test("Recovery Preview shows what Undo restores and changes nothing", async ({ page }) => {
  const now = Date.now();
  const scenario = buildKeptUndoScenario("reviewLog", new Date(now));
  await seedRawStorage(page, scenario.storage);
  await page.goto("/settings");

  const row = page.locator('[data-kept-undo-history-row="reviewLog"]');
  await expect(row).toContainText("Review move log clear");
  const before = await storageSnapshot(page);
  await row
    .getByRole("button", { name: "Preview kept Undo: Review move log clear" })
    .click();
  const preview = row.locator("[data-kept-undo-preview]");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("What will change");
  await expect(preview).toContainText("Nothing is written until you press Undo.");
  await expect(preview).toContainText("1 change");
  await expect(preview).toContainText("Review move log");
  await expect(preview).toContainText("Added (1)");
  await expect(preview).toContainText("Card 1");
  await expect(preview).toContainText("2026-12-20 → 2026-12-23");

  expect(await storageSnapshot(page)).toBe(before);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(
    scenario.storage[scenario.copyKey],
  );
});

test("Undo all defers Recovery refreshes when a storage event arrives during the batch", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(
      new Date(now),
      [makeScenarioItem(new Date(now), { id: "yogurt", title: "Yogurt" })],
      undefined,
      {
        [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([
          {
            id: "move-old",
            movedAt: new Date(now - DAY).toISOString(),
            itemId: "card-1",
            itemTitle: "Card 1",
            fromDate: "2026-12-20",
            toDate: "2026-12-23",
          },
        ]),
      },
    ),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Yogurt", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit Yogurt" }).click();
  await page.getByLabel("Title").fill("Greek yogurt");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Greek yogurt", exact: true })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();

  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear log", exact: true }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Review move log clear");
  await expect(rows.nth(1)).toContainText("Card edit");

  // Both copies stay valid. A synthetic storage event arrives during the
  // batch, on the second review-key read (the app run after the preflight).
  await page.evaluate(
    ({ cardKey, reviewKey, ghostKey }) => {
      const holder = window as Window & {
        __daystackInStorageDispatch?: boolean;
        __daystackRemovedDuringDispatch?: boolean;
        __daystackCardRemovedCount?: number;
        __daystackSyntheticStorageEvent?: boolean;
      };
      holder.__daystackInStorageDispatch = false;
      holder.__daystackRemovedDuringDispatch = false;
      holder.__daystackCardRemovedCount = 0;
      holder.__daystackSyntheticStorageEvent = false;
      const originalDispatch = window.dispatchEvent.bind(window);
      window.dispatchEvent = function (event: Event) {
        if (event.type === "storage") {
          holder.__daystackInStorageDispatch = true;
          try {
            return originalDispatch(event);
          } finally {
            holder.__daystackInStorageDispatch = false;
          }
        }
        return originalDispatch(event);
      } as typeof window.dispatchEvent;
      const originalGetItem = Storage.prototype.getItem;
      const originalRemove = Storage.prototype.removeItem;
      let reviewReadCount = 0;
      Storage.prototype.getItem = function (this: Storage, key: string) {
        const value = originalGetItem.call(this, key);
        if (this === window.localStorage && key === reviewKey) {
          reviewReadCount += 1;
          if (reviewReadCount === 2 && !holder.__daystackSyntheticStorageEvent) {
            holder.__daystackSyntheticStorageEvent = true;
            // Simulate another screen's storage event arriving while the app Undo all runs.
            window.dispatchEvent(new StorageEvent("storage", { key: ghostKey, newValue: null }));
          }
        }
        return value;
      };
      Storage.prototype.removeItem = function (this: Storage, key: string) {
        if (this === window.localStorage && key === cardKey) {
          holder.__daystackCardRemovedCount = (holder.__daystackCardRemovedCount ?? 0) + 1;
          if (holder.__daystackInStorageDispatch) holder.__daystackRemovedDuringDispatch = true;
        }
        return originalRemove.call(this, key);
      };
    },
    {
      cardKey: KEPT_UNDO_KEYS.cardEdit,
      reviewKey: KEPT_UNDO_KEYS.reviewLog,
      ghostKey: KEPT_UNDO_KEYS.deletedItem,
    },
  );

  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "2 kept copies undone.",
  );
  const probe = await page.evaluate(() => {
    const holder = window as Window & {
      __daystackSyntheticStorageEvent?: boolean;
      __daystackRemovedDuringDispatch?: boolean;
      __daystackCardRemovedCount?: number;
    };
    return {
      synthetic: holder.__daystackSyntheticStorageEvent,
      removedDuringDispatch: holder.__daystackRemovedDuringDispatch,
      removedCount: holder.__daystackCardRemovedCount,
    };
  });
  expect(probe.synthetic).toBe(true);
  expect(probe.removedDuringDispatch).toBe(false);
  expect(probe.removedCount).toBeGreaterThanOrEqual(1);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.cardEdit)).toBeNull();
  await expect(rows).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-batch-live]")).toHaveText("2 kept copies undone.");
});

test("header Undo all drops an expired copy, writes nothing, and says why", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), { id: "yogurt", title: "Yogurt" }),
    ]),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Edit Yogurt" }).click();
  await page.getByLabel("Title").fill("Greek yogurt");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Greek yogurt", exact: true })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();

  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(1);
  await page.clock.setFixedTime(new Date(Date.now() + 25 * HOUR));
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "No copies restored. Dropped Card edit: The 24-hour Undo copy has expired. Nothing changed.",
  );
  await expect(page.getByText("No copies restored", { exact: true })).toBeVisible();
  const dropped = page.locator("[data-kept-undo-batch-dropped]");
  await expect(dropped).toBeVisible();
  await expect(dropped).toContainText("Card edit");
  await expect(dropped).toContainText("The 24-hour Undo copy has expired. Nothing changed.");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.cardEdit)).toBeNull();
  const stored = await storedKey(page, STORAGE_KEY);
  const items = stored
    ? (JSON.parse(stored) as { items: Array<{ id: string; title: string }> }).items
    : [];
  expect(items.find((item) => item.id === "yogurt")?.title).toBe("Greek yogurt");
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

async function patchStoredItems(
  page: Page,
  ids: string[],
  fields: Record<string, unknown>,
): Promise<void> {
  await page.evaluate(
    ({ key, itemIds, patch }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) throw new Error("missing stored items");
      const parsed = JSON.parse(raw) as { items?: Array<Record<string, unknown>> };
      const items = (parsed.items ?? []).map((item) =>
        itemIds.includes(String(item.id)) ? { ...item, ...patch } : item,
      );
      const next = JSON.stringify({ ...parsed, items });
      window.localStorage.setItem(key, next);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: next }));
    },
    { key: STORAGE_KEY, itemIds: ids, patch: fields },
  );
}

async function restoreStoredState(page: Page, raw: string): Promise<void> {
  await page.evaluate(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);
      window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
    },
    { key: STORAGE_KEY, value: raw },
  );
}

test("single-card snooze toast Undo says the card changed after it was snoozed", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [makeScenarioItem(new Date(now))]),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Snooze Milk until tomorrow morning" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Snoozed · Milk" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardSnooze)).not.toBeNull();

  await patchStoredItems(page, ["milk"], { title: "Oat milk" });
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo snooze", { exact: true })).toBeVisible();
  await expect(
    page.getByText("The card changed after it was snoozed. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
  const stored = JSON.parse((await storedKey(page, STORAGE_KEY)) ?? "{}") as {
    items?: Array<{ id: string; title: string; status: string }>;
  };
  const milk = stored.items?.find((item) => item.id === "milk");
  expect(milk?.title).toBe("Oat milk");
  expect(milk?.status).toBe("snoozed");
});

test("single-card snooze toast Undo says why when its copy expired", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [makeScenarioItem(new Date(now))]),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Snooze Milk until tomorrow morning" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Snoozed · Milk" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.cardSnooze)).not.toBeNull();

  await page.clock.setFixedTime(new Date(Date.now() + 25 * HOUR));
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo snooze", { exact: true })).toBeVisible();
  await expect(
    page.getByText("The 24-hour Undo copy has expired. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
});

test("bulk Search close toast Undo says a card in the bulk change changed", async ({
  page,
}) => {
  const now = Date.now();
  const base = buildKeptUndoBaseStorage(new Date(now), [
    makeScenarioItem(new Date(now)),
    makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
  ]);
  await seedRawStorage(page, base);
  await page.goto("/search");
  await page.getByRole("button", { name: "Select cards" }).click();
  await page.getByRole("checkbox", { name: "Select Milk" }).click();
  await page.getByRole("checkbox", { name: "Select Eggs" }).click();
  await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Close", exact: true }).click();
  const toast = page.getByRole("status").filter({ hasText: "Closed 2 cards" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

  await patchStoredItems(page, ["milk", "eggs"], { title: "Changed by hand" });
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo close", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "A card in the bulk change changed after the copy was made. Nothing changed.",
    ),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  const stored = JSON.parse((await storedKey(page, STORAGE_KEY)) ?? "{}") as {
    items?: Array<{ id: string; status: string }>;
  };
  expect(stored.items?.every((item) => item.status === "done")).toBe(true);
});

test("bulk Search snooze toast Undo says a card in the bulk change changed", async ({
  page,
}) => {
  const now = Date.now();
  const base = buildKeptUndoBaseStorage(new Date(now), [
    makeScenarioItem(new Date(now)),
    makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
  ]);
  await seedRawStorage(page, base);
  await page.goto("/search");
  await page.getByRole("button", { name: "Select cards" }).click();
  await page.getByRole("checkbox", { name: "Select Milk" }).click();
  await page.getByRole("checkbox", { name: "Select Eggs" }).click();
  await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Snooze", exact: true }).click();
  const toast = page.getByRole("status").filter({ hasText: "Snoozed 2 cards" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

  await patchStoredItems(page, ["milk", "eggs"], { title: "Changed by hand" });
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo snooze", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "A card in the bulk change changed after the copy was made. Nothing changed.",
    ),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  const stored = JSON.parse((await storedKey(page, STORAGE_KEY)) ?? "{}") as {
    items?: Array<{ id: string; status: string }>;
  };
  expect(stored.items?.every((item) => item.status === "snoozed")).toBe(true);
});

test("bulk Search delete toast Undo says deleted cards are already back", async ({
  page,
}) => {
  const now = Date.now();
  const base = buildKeptUndoBaseStorage(new Date(now), [
    makeScenarioItem(new Date(now)),
    makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
  ]);
  await seedRawStorage(page, base);
  await page.goto("/search");
  await page.getByRole("button", { name: "Select cards" }).click();
  await page.getByRole("checkbox", { name: "Select Milk" }).click();
  await page.getByRole("checkbox", { name: "Select Eggs" }).click();
  await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Delete", exact: true }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Delete cards", exact: true }).click();
  const toast = page.getByRole("status").filter({ hasText: "Deleted 2 cards" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

  await restoreStoredState(page, base[STORAGE_KEY]!);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo delete", { exact: true })).toBeVisible();
  await expect(
    page.getByText("A deleted card is already back or changed. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  const stored = JSON.parse((await storedKey(page, STORAGE_KEY)) ?? "{}") as {
    items?: Array<{ id: string }>;
  };
  expect(stored.items?.map((item) => item.id).sort()).toEqual(["eggs", "milk"]);
});

test("single-card Week review move toast Undo says the moved card changed", async ({
  page,
}) => {
  const now = Date.now();
  const oldDue = new Date(now - 2 * DAY).toISOString();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), { dueAt: oldDue, expiresAt: null }),
    ]),
  );
  await page.goto("/week");
  await page.getByRole("button", { name: "Move Milk to today" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Moved to today" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

  await patchStoredItems(page, ["milk"], { title: "Oat milk" });
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo move", { exact: true })).toBeVisible();
  await expect(
    page.getByText("A moved card changed after the copy was made. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  const stored = JSON.parse((await storedKey(page, STORAGE_KEY)) ?? "{}") as {
    items?: Array<{ id: string; title: string }>;
  };
  expect(stored.items?.find((item) => item.id === "milk")?.title).toBe("Oat milk");
});

test("bulk Week review move toast Undo says a moved card changed", async ({ page }) => {
  const now = Date.now();
  const oldDue = new Date(now - 2 * DAY).toISOString();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), { dueAt: oldDue, expiresAt: null }),
      makeScenarioItem(new Date(now), {
        id: "eggs",
        title: "Eggs",
        unit: null,
        quantity: 6,
        dueAt: oldDue,
        expiresAt: null,
      }),
    ]),
  );
  await page.goto("/week");
  await page.getByRole("checkbox", { name: "Select Milk" }).click();
  await page.getByRole("checkbox", { name: "Select Eggs" }).click();
  await page.getByRole("button", { name: "Move selected to today" }).click();
  const toast = page.getByRole("status").filter({ hasText: "2 cards moved to today" });
  await expect(toast).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

  await patchStoredItems(page, ["milk", "eggs"], { title: "Changed by hand" });
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
  await toast.getByRole("button", { name: "Undo", exact: true }).click();

  await expect(page.getByText("Could not undo move", { exact: true })).toBeVisible();
  await expect(
    page.getByText("A moved card changed after the copy was made. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
});

test("shopping trip summary Undo says when Pantry stock changed", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), {
        id: "pasta",
        title: "Pasta",
        quantity: 0,
        lowStockThreshold: 2,
        unit: "box",
        locationHint: "Cupboard",
      }),
    ]),
  );
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Start shopping trip" }).click();
  await page.getByRole("checkbox", { name: "Tick Pasta as bought" }).click();
  await page.getByRole("button", { name: "Add 1 ticked shopping row to Pantry" }).click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.shoppingTrip)).not.toBeNull();

  await patchStoredItems(page, ["pasta"], { quantity: 5 });
  await page.getByRole("button", { name: "Undo shopping trip" }).click();

  await expect(page.getByText("Could not undo shopping trip", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Pantry stock changed after this trip. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.shoppingTrip)).not.toBeNull();
});

function combinedBatchStorage(now: number): Record<string, string> {
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now));
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  return {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  };
}

function skippedStorageFor(storage: Record<string, string>, now: number): string {
  const entries = loadKeptUndoRecoveryEntries(
    {
      getItem: (key) => storage[key] ?? null,
      removeItem: () => undefined,
    },
    new Date(now),
  );
  const review = entries.find((entry) => entry.id === "reviewLog");
  if (!review) throw new Error("missing review entry");
  return JSON.stringify({
    version: 1,
    skipped: [
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ],
  });
}

test("kept toast and kept notice Preview open the shared read-only panel", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(
    page,
    buildKeptUndoBaseStorage(new Date(now), [
      makeScenarioItem(new Date(now), {
        id: "bread",
        title: "Bread",
        nextAction: "Toast a slice.",
        locationHint: "Cupboard",
      }),
    ]),
  );
  await page.goto("/pantry");
  await expect(
    page.getByRole("region", { name: "In the pantry" }).getByRole("heading", { name: "Bread", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete Bread from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
  const before = await storageSnapshot(page);

  const toast = page.getByRole("status").filter({ hasText: "Deleted · Bread" });
  await expect(toast).toBeVisible();
  const toastPreview = toast.getByRole("button", { name: "Preview", exact: true });
  await toastPreview.click();
  const dialogPreview = page.locator("[data-kept-undo-dialog-preview]");
  await expect(dialogPreview).toBeVisible();
  await expect(dialogPreview).toContainText("What will change");
  await expect(dialogPreview).toContainText("Cards");
  await expect(dialogPreview).toContainText("Bread");
  expect(await storageSnapshot(page)).toBe(before);
  await page.locator("dialog[open]").getByRole("button", { name: "Close dialog" }).click();
  await expect(dialogPreview).toHaveCount(0);
  await expect(toastPreview).toBeFocused();

  const notice = page.locator("[data-kept-undo-notice]");
  await expect(notice).toHaveCount(1);
  const noticePreview = notice.getByRole("button", {
    name: "Preview kept Undo: Delete “Bread”",
    exact: true,
  });
  await noticePreview.click();
  await expect(dialogPreview).toBeVisible();
  await expect(dialogPreview).toContainText("Bread");
  expect(await storageSnapshot(page)).toBe(before);
  await page.locator("dialog[open]").getByRole("button", { name: "Close dialog" }).click();
  await expect(dialogPreview).toHaveCount(0);
  await expect(noticePreview).toBeFocused();
});

test("Recovery batch Preview combines every copy and changes nothing", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(page, combinedBatchStorage(now));
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  const before = await storageSnapshot(page);

  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("What will change");
  await expect(panel).toContainText("2 changes");
  await expect(panel).toContainText("Cards");
  await expect(panel).toContainText("Milk");
  await expect(panel).toContainText("Review move log");
  await expect(panel).toContainText("Card 1");
  await expect(panel).not.toContainText("Skipped copies:");
  expect(await storageSnapshot(page)).toBe(before);
});

test("Recovery batch Preview names skipped copies and leaves them out", async ({ page }) => {
  const now = Date.now();
  const storage = combinedBatchStorage(now);
  storage[SKIPPED_UNDO_ALL_STORAGE_KEY] = skippedStorageFor(storage, now);
  await seedRawStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");
  const before = await storageSnapshot(page);

  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-kept-undo-batch-skipped]")).toContainText(
    "Review move log clear",
  );
  await expect(panel).toContainText("1 change");
  await expect(panel).toContainText("Cards");
  await expect(panel).toContainText("Milk");
  await expect(panel).not.toContainText("Card 1");
  await expect(panel.locator('[aria-label="Review move log preview"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toBeVisible();
  expect(await storageSnapshot(page)).toBe(before);
});

test("Recovery batch Preview shows an empty batch when every copy is skipped", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const storage = { ...review.storage };
  storage[SKIPPED_UNDO_ALL_STORAGE_KEY] = skippedStorageFor(storage, now);
  await seedRawStorage(page, storage);
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);

  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("0 changes");
  await expect(panel).toContainText("No copies to restore in this batch.");
  await expect(panel).toContainText(
    "No copies are ready to restore. Use Unskip to put a copy back in the batch.",
  );
  await expect(panel).not.toContainText("press Undo all");
  await expect(panel.locator("[data-kept-undo-batch-skipped]")).toContainText(
    "Review move log clear",
  );
});

test("Recovery batch Preview Undo all drops a changed copy and restores the ready copy", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(page, combinedBatchStorage(now));
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-kept-undo-batch-actions]")).toBeVisible();
  expect(await page.getByRole("button", { name: "Undo all", exact: true }).count()).toBe(1);

  const changedAt = new Date(now - 30 * 60 * 1000).toISOString();
  await page.evaluate(
    ({ key, clearedAt }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) throw new Error("missing review copy");
      const parsed = JSON.parse(raw) as { clearedAt?: string };
      parsed.clearedAt = clearedAt;
      window.localStorage.setItem(key, JSON.stringify(parsed));
    },
    { key: KEPT_UNDO_KEYS.reviewLog, clearedAt: changedAt },
  );

  await panel.getByRole("button", { name: "Undo all", exact: true }).click();
  const dropped = page.locator("[data-kept-undo-batch-dropped]");
  await expect(dropped).toBeVisible();
  await expect(dropped).toContainText("Review move log clear");
  await expect(dropped).toContainText("A newer change replaced this copy. Nothing changed.");
  const live = page.locator("[data-kept-undo-batch-live]");
  await expect(live).toHaveAttribute("aria-live", "polite");
  await expect(live).toContainText("1 kept copy undone.");
  await expect(live).toContainText(
    "Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
  );
  // One live region announces the batch result; the visual toast stays silent.
  const announcers = page.getByRole("status").filter({ hasText: "1 kept copy undone." });
  await expect(announcers).toHaveCount(1);
  await expect(announcers).toHaveAttribute("data-kept-undo-batch-live", "true");
  const silentToast = page
    .locator('[data-toast-announce="false"]')
    .filter({ hasText: "Kept copies undone" });
  await expect(silentToast).toBeVisible();
  await expect(silentToast).not.toHaveAttribute("role", "status");
  await expect(silentToast.locator("[aria-live]")).toHaveCount(0);
  await expect(page.locator('[data-kept-undo-history-row="deletedItem"]')).toHaveCount(0);
  await expect(page.locator('[data-kept-undo-history-row="reviewLog"]')).toHaveCount(1);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  const storedReview = await page.evaluate(
    (key) => {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as { clearedAt?: string }) : null;
    },
    KEPT_UNDO_KEYS.reviewLog,
  );
  expect(storedReview?.clearedAt).toBe(changedAt);

  await page.goto("/pantry");
  await expect(
    page.getByRole("region", { name: "In the pantry" }).getByRole("heading", { name: "Milk", exact: true }),
  ).toBeVisible();
});

test("Recovery batch Preview row buttons undo and preview one copy on its own", async ({
  page,
}) => {
  const now = Date.now();
  await seedRawStorage(page, combinedBatchStorage(now));
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  const before = await storageSnapshot(page);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  const deletedRow = panel.locator('[data-kept-undo-batch-row="deletedItem"]');
  const reviewRow = panel.locator('[data-kept-undo-batch-row="reviewLog"]');
  await expect(
    deletedRow.getByRole("button", { name: "Preview copy in batch: Deleted Pantry item" }),
  ).toBeVisible();
  await expect(
    deletedRow.getByRole("button", { name: "Undo copy in batch: Deleted Pantry item" }),
  ).toBeVisible();
  await expect(
    reviewRow.getByRole("button", { name: "Preview copy in batch: Review move log clear" }),
  ).toBeVisible();
  await expect(
    reviewRow.getByRole("button", { name: "Undo copy in batch: Review move log clear" }),
  ).toBeVisible();

  await reviewRow
    .getByRole("button", { name: "Preview copy in batch: Review move log clear" })
    .click();
  const rowPreview = reviewRow.locator("[data-kept-undo-batch-row-preview-panel]");
  await expect(rowPreview).toBeVisible();
  await expect(rowPreview).toContainText("What will change");
  await expect(rowPreview).toContainText("Card 1");
  expect(await storageSnapshot(page)).toBe(before);

  await deletedRow
    .getByRole("button", { name: "Undo copy in batch: Deleted Pantry item" })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Item restored" })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Review move log clear");
  await expect(panel.locator('[data-kept-undo-batch-row="deletedItem"]')).toHaveCount(0);
  await expect(panel.locator('[data-kept-undo-batch-row="reviewLog"]')).toHaveCount(1);
  // The review-log copy is still cleared because only the deleted item was undone.
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-old");
  await page.goto("/pantry");
  await expect(
    page.getByRole("region", { name: "In the pantry" }).getByRole("heading", { name: "Milk", exact: true }),
  ).toBeVisible();
});

test("Recovery batch Preview shows a skipped row and undoes that row on its own", async ({
  page,
}) => {
  const now = Date.now();
  const storage = combinedBatchStorage(now);
  storage[SKIPPED_UNDO_ALL_STORAGE_KEY] = skippedStorageFor(storage, now);
  await seedRawStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  const reviewRow = panel.locator('[data-kept-undo-batch-row="reviewLog"]');
  const deletedRow = panel.locator('[data-kept-undo-batch-row="deletedItem"]');
  await expect(reviewRow.locator("[data-kept-undo-batch-skipped-badge]")).toHaveText("Skipped");
  await expect(deletedRow.locator("[data-kept-undo-batch-skipped-badge]")).toHaveCount(0);
  await expect(
    reviewRow.getByRole("button", { name: "Preview copy in batch: Review move log clear" }),
  ).toBeVisible();

  await reviewRow
    .getByRole("button", { name: "Undo copy in batch: Review move log clear" })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Move log restored" })).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText("Deleted Pantry item");
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-old");
  await expect.poll(() => storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
});

test("Recovery batch Preview skips and unskips a row, keeps it saved across reload, and restores it", async ({
  page,
}) => {
  const now = Date.now();
  const storage = combinedBatchStorage(now);
  await seedRawStorage(page, storage);
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  const reviewRawBefore = await storedKey(page, KEPT_UNDO_KEYS.reviewLog);
  const deletedRawBefore = await storedKey(page, KEPT_UNDO_KEYS.deletedItem);
  expect(reviewRawBefore).not.toBeNull();
  expect(deletedRawBefore).not.toBeNull();
  const entries = loadKeptUndoRecoveryEntries(
    {
      getItem: (key) => storage[key] ?? null,
      removeItem: () => undefined,
    },
    new Date(now),
  );
  const review = entries.find((entry) => entry.id === "reviewLog");
  if (!review) throw new Error("missing review copy");

  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  const reviewRow = panel.locator('[data-kept-undo-batch-row="reviewLog"]');
  const deletedRow = panel.locator('[data-kept-undo-batch-row="deletedItem"]');
  const skipReview = reviewRow.getByRole("button", {
    name: "Skip copy in batch: Review move log clear",
  });
  await expect(skipReview).toHaveText("Skip");
  await skipReview.click();

  await expect(reviewRow.locator("[data-kept-undo-batch-skipped-badge]")).toHaveText("Skipped");
  const unskipReview = reviewRow.getByRole("button", {
    name: "Unskip copy in batch: Review move log clear",
  });
  await expect(unskipReview).toHaveText("Unskip");
  await expect(
    deletedRow.getByRole("button", { name: "Skip copy in batch: Deleted Pantry item" }),
  ).toBeVisible();
  await expect(panel).toContainText("1 copy in this batch.");
  await expect(panel).toContainText("1 change");
  await expect(panel).not.toContainText("Card 1");
  await expect(panel.locator("[data-kept-undo-batch-skipped]")).toContainText(
    "Review move log clear",
  );
  await expect(page.locator("[data-kept-undo-recovery-skip-live]")).toHaveText(
    "Skipped copies: Review move log clear.",
  );
  const skippedRaw = await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY);
  expect(skippedRaw).not.toBeNull();
  const skipped = (JSON.parse(skippedRaw!) as { skipped: Array<Record<string, string>> }).skipped;
  expect(skipped).toEqual([
    {
      id: review.id,
      savedAt: review.savedAt,
      fingerprint: review.fingerprint,
      label: review.label,
    },
  ]);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRawBefore);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRawBefore);
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-1");

  // The skip is keyed by the exact copy and survives a reload without clearing the copy.
  await page.reload();
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const reloadedPanel = page.locator("[data-kept-undo-batch-preview]");
  const reloadedReviewRow = reloadedPanel.locator('[data-kept-undo-batch-row="reviewLog"]');
  await expect(reloadedPanel).toContainText("1 change");
  await expect(reloadedPanel).not.toContainText("Card 1");
  await reloadedReviewRow
    .getByRole("button", { name: "Unskip copy in batch: Review move log clear" })
    .click();
  await expect(reloadedReviewRow.locator("[data-kept-undo-batch-skipped-badge]")).toHaveCount(0);
  const skipReviewAgain = reloadedReviewRow.getByRole("button", {
    name: "Skip copy in batch: Review move log clear",
  });
  await expect(skipReviewAgain).toHaveText("Skip");
  await expect(reloadedPanel).toContainText("2 copies in this batch.");
  await expect(reloadedPanel).toContainText("2 changes");
  await expect(reloadedPanel).toContainText("Card 1");
  await expect(page.locator("[data-kept-undo-recovery-skip-live]")).toHaveText(
    "Skip cleared for Review move log clear.",
  );
  await expect.poll(() => storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRawBefore);
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-1");

  // Both copies are back in the batch, and Undo all restores them.
  await reloadedPanel.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-batch-live]")).toContainText("2 kept copies undone.");
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).toContain("move-1");
  const persisted = parsePersisted(await storedKey(page, STORAGE_KEY), new Date());
  expect(persisted?.items.map((item) => item.id)).toContain("milk");
});

test("a stopped Continue run keeps its remaining copies and stopped badge after reload", async ({
  page,
}) => {
  const now = Date.now();
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  const review = buildKeptUndoScenario("reviewLog", new Date(now - HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  const reviewRawBefore = await storedKey(page, KEPT_UNDO_KEYS.reviewLog);
  expect(reviewRawBefore).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  // Let the preflight read pass, then fail the batch's own review read so
  // Undo all stops at Review with Deleted still waiting for Continue.
  await page.evaluate((reviewKey) => {
    const holder = window as Window & {
      __reviewReadCount?: number;
      __failReviewRead?: boolean;
    };
    holder.__reviewReadCount = 0;
    holder.__failReviewRead = true;
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === reviewKey && holder.__failReviewRead) {
        holder.__reviewReadCount = (holder.__reviewReadCount ?? 0) + 1;
        if (holder.__reviewReadCount === 2) {
          holder.__failReviewRead = false;
          throw new Error("Storage blocked");
        }
      }
      return original.call(this, key);
    };
  }, KEPT_UNDO_KEYS.reviewLog);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
  );
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  await page.reload();
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Continue is ready for 1 copy: Deleted Pantry item. Skipped Review move log clear.",
  );
  await expect(page.locator("[data-kept-undo-batch-live]")).toHaveText(
    "Continue is ready for 1 copy: Deleted Pantry item. Skipped Review move log clear.",
  );
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRawBefore);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  // The restored pending run opens straight to the batch preview.
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(page.locator("[data-kept-undo-batch-preview-toggle]")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(
    panel.getByRole("button", { name: "Preview copy in batch: Review move log clear", exact: true }),
  ).toBeFocused();
  await expect(panel).toContainText("1 copy in this batch.");
  await expect(panel).toContainText("1 change");
  await expect(panel).not.toContainText("Card 1");
  const reviewRow = panel.locator('[data-kept-undo-batch-row="reviewLog"]');
  await expect(reviewRow.locator("[data-kept-undo-batch-skipped-badge]")).toHaveText("Skipped");
  await expect(
    reviewRow.getByRole("button", { name: "Unskip copy in batch: Review move log clear" }),
  ).toHaveText("Unskip");
  await expect(panel.locator("[data-kept-undo-preview-continue]")).toBeVisible();

  await panel.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Skipped Review move log clear. 1 kept copy undone.",
  );
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRawBefore);
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-1");
  const persisted = parsePersisted(await storedKey(page, STORAGE_KEY), new Date());
  expect(persisted?.items.map((item) => item.id)).toContain("milk");
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();

  await page.reload();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(1);
});

test("Recovery Clear all asks first, cancels safely, then clears active and skipped copies", async ({ page }) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  const dataBefore = await storedKey(page, STORAGE_KEY);
  const reviewLogBefore = await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY);

  // Let preflight pass, then fail the batch's own read so Undo all stops at
  // Review with Deleted waiting for Continue.
  await failNextReviewBatchRead(page);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
  );
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  const clearAll = page.getByRole("button", { name: "Clear all active copies", exact: true });
  await clearAll.click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Clear all active copies?" })).toBeVisible();
  await expect(dialog).toContainText(
    "This removes 2 active copies from this device, including 1 skipped copy. Any pending Continue run also ends. Your cards, logs, and other data stay as they are. You can press Undo clear for 5 minutes.",
  );
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await expect(page.locator("[data-kept-undo-all-message]")).toContainText(
    "Stopped at Review move log clear",
  );
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  await clearAll.click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText("No kept Undo copies are active.", { exact: false })).toBeVisible();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Cleared 2 active copies, including 1 skipped copy.",
  );
  await expect(page.locator("[data-kept-undo-batch-live]")).toHaveText(
    "Cleared 2 active copies, including 1 skipped copy.",
  );
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Preview batch", exact: true })).toHaveCount(0);
  await expect(clearAll).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedKey(page, STORAGE_KEY)).toBe(dataBefore);
  expect(await storedKey(page, REVIEW_MOVE_LOG_STORAGE_KEY)).toBe(reviewLogBefore);
});

test("Clear all in one Settings tab clears active and skipped copies in another tab", async ({
  page,
  context,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...buildKeptUndoBaseStorage(new Date(now), []),
    [review.copyKey]: review.storage[review.copyKey]!,
    [deleted.copyKey]: deleted.storage[deleted.copyKey]!,
  });
  await page.goto("/settings");
  const pageB = await context.newPage();
  await pageB.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const rowsB = pageB.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rowsB).toHaveCount(2);

  // Tab B stops at Review, so it holds a pending Continue run and saves the
  // Review skip. Tab A sees the skipped copy before it clears all copies.
  await failNextReviewBatchRead(pageB);
  await pageB.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(pageB.locator("[data-kept-undo-all-message]")).toHaveText(
    "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
  );
  expect(await storedSessionKey(pageB, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedKey(pageB, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("including 1 skipped copy");
  await dialog.getByRole("button", { name: "Clear all copies", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Cleared 2 active copies, including 1 skipped copy.",
  );
  await expect(rows).toHaveCount(0);

  // Tab B updates in place: rows, skipped state, pending run, copy keys, and actions clear.
  await expect(rowsB).toHaveCount(0);
  await expect(pageB.getByText("No kept Undo copies are active.", { exact: false })).toBeVisible();
  await expect(pageB.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await expect(pageB.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  await expect(pageB.getByRole("button", { name: "Preview batch", exact: true })).toHaveCount(0);
  await expect(
    pageB.getByRole("button", { name: "Clear all active copies", exact: true }),
  ).toHaveCount(0);
  await expect(pageB.locator("[data-kept-undo-skipped-badge]")).toHaveCount(0);
  await expect(pageB.locator("[data-kept-undo-all-message]")).toHaveCount(0);
  expect(await storedKey(pageB, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(pageB, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(pageB, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedSessionKey(pageB, PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await pageB.close();
});

test("Recovery batch Preview removes a row that expires while open and keeps the ready row undoable", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now + 4000 - DAY + HOUR));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-kept-undo-batch-row]")).toHaveCount(2);
  await page.waitForTimeout(4300);

  await expect(panel.locator('[data-kept-undo-batch-row="reviewLog"]')).toHaveCount(0);
  await expect(panel.locator('[data-kept-undo-batch-row="deletedItem"]')).toHaveCount(1);
  await expect(page.locator('[data-kept-undo-history-row="reviewLog"]')).toHaveCount(0);
  await expect(panel.locator("[data-kept-undo-batch-row]")).toHaveCount(1);
  await panel
    .locator('[data-kept-undo-batch-row="deletedItem"]')
    .getByRole("button", { name: "Undo copy in batch: Deleted Pantry item" })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Item restored" })).toBeVisible();
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(0);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  const persisted = parsePersisted(
    (await readStored(page, [STORAGE_KEY]))[STORAGE_KEY],
    new Date(),
  );
  expect(persisted?.items.map((item) => item.id)).toContain("milk");
});

test("Recovery batch Preview drops an expired copy live and restores only the ready copy", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now + 4000 - DAY + HOUR));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  await expect(page.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Review move log");
  await page.waitForTimeout(4300);

  await expect(page.locator('[data-kept-undo-history-row="reviewLog"]')).toHaveCount(0);
  await expect(panel).not.toContainText("Review move log");
  await expect(panel).not.toContainText("Card 1");
  await panel.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-batch-dropped]")).toHaveCount(0);
  const live = page.locator("[data-kept-undo-batch-live]");
  await expect(live).toContainText("1 kept copy undone.");
  await expect(live).not.toContainText("Dropped");
  await expect(page.locator('[data-kept-undo-history-row="deletedItem"]')).toHaveCount(0);
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  const persisted = parsePersisted(
    (await readStored(page, [STORAGE_KEY]))[STORAGE_KEY],
    new Date(),
  );
  expect(persisted?.items.map((item) => item.id)).toContain("milk");
});

test("a cross-tab skip notice names added and cleared skips and links to Recovery", async ({
  page,
  context,
}) => {
  const now = Date.now();
  const olderDeleted = buildKeptUndoScenario("deletedItem", new Date(now - 30 * 60 * 1000));
  const newerReview = buildKeptUndoScenario("reviewLog", new Date(now));
  const storage = {
    ...buildKeptUndoBaseStorage(new Date(now), []),
    [olderDeleted.copyKey]: olderDeleted.storage[olderDeleted.copyKey]!,
    [newerReview.copyKey]: newerReview.storage[newerReview.copyKey]!,
  };
  await seedRawStorage(page, storage);
  await page.goto("/pantry");
  await expect(page.locator("[data-kept-undo-skip-live]")).toHaveCount(1);
  await expect(page.locator("[data-kept-undo-skip-notice]")).toHaveCount(0);

  const pageB = await context.newPage();
  await pageB.goto("/settings");
  const rowsB = pageB.locator("[data-kept-undo-history-row]");
  await expect(rowsB).toHaveCount(2);
  await expect(rowsB.nth(0)).toContainText("Review move log clear");

  await pageB.evaluate((reviewKey) => {
    const holder = window as Window & {
      __reviewReadCount?: number;
      __failReviewRead?: boolean;
    };
    holder.__reviewReadCount = 0;
    holder.__failReviewRead = true;
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === reviewKey && holder.__failReviewRead) {
        holder.__reviewReadCount = (holder.__reviewReadCount ?? 0) + 1;
        if (holder.__reviewReadCount === 2) {
          holder.__failReviewRead = false;
          throw new Error("Storage blocked");
        }
      }
      return original.call(this, key);
    };
  }, KEPT_UNDO_KEYS.reviewLog);
  await pageB.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(pageB.locator("[data-kept-undo-all-message]")).toContainText(
    "Stopped at Review move log clear",
  );

  await pageB.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panelB = pageB.locator("[data-kept-undo-batch-preview]");
  await expect(panelB.locator("[data-kept-undo-preview-continue]")).toBeVisible();
  await expect(pageB.getByRole("button", { name: "Continue", exact: true })).toHaveCount(1);
  await panelB.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(pageB.locator("[data-kept-undo-all-message]")).toHaveText(
    "Skipped Review move log clear. 1 kept copy undone.",
  );

  const notice = page.locator("[data-kept-undo-skip-notice]");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Another tab skipped Review move log clear.");
  await expect(page.locator("[data-kept-undo-skip-live]")).toHaveText(
    "Another tab skipped Review move log clear.",
  );
  await expect(notice.getByRole("link", { name: "Open Recovery" })).toHaveAttribute(
    "href",
    "/settings#settings-recovery",
  );

  await notice.getByRole("link", { name: "Open Recovery" }).click();
  await expect(page).toHaveURL(/\/settings#settings-recovery$/);
  await expect(page.locator("#settings-recovery")).toBeVisible();
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");

  await pageB
    .getByRole("button", { name: "Clear kept Undo: Review move log clear", exact: true })
    .click();
  await expect(rowsB).toHaveCount(0);
  await expect(notice).toContainText(
    "Another tab cleared the skip for Review move log clear.",
  );
  // On Settings the Recovery card owns the skip announcement so a screen
  // reader hears it once, while the global notice still shows the change.
  await expect(page.locator("[data-kept-undo-skip-live]")).toHaveText("");
  await expect(page.locator("[data-kept-undo-recovery-skip-live]")).toHaveText(
    "Skip cleared for Review move log clear.",
  );
  await expect(notice.getByRole("link", { name: "Open Recovery" })).toBeVisible();

  await notice.getByRole("button", { name: "Dismiss skip notice" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-skip-live]")).toHaveText("");
  await pageB.close();
});

test("a skip made in one tab shows in another tab and clears from that tab", async ({
  page,
  context,
}) => {
  const now = Date.now();
  const olderDeleted = buildKeptUndoScenario("deletedItem", new Date(now - 30 * 60 * 1000));
  const newerReview = buildKeptUndoScenario("reviewLog", new Date(now));
  const storage = {
    ...buildKeptUndoBaseStorage(new Date(now), []),
    [olderDeleted.copyKey]: olderDeleted.storage[olderDeleted.copyKey]!,
    [newerReview.copyKey]: newerReview.storage[newerReview.copyKey]!,
  };
  await seedRawStorage(page, storage);
  await page.goto("/settings");
  const pageB = await context.newPage();
  await pageB.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const rowsB = pageB.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rowsB).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Review move log clear");

  // Let the preflight read pass, then fail the batch's own read so Undo all
  // stops without changing the copy.
  await page.evaluate((reviewKey) => {
    const holder = window as Window & {
      __reviewReadCount?: number;
      __failReviewRead?: boolean;
    };
    holder.__reviewReadCount = 0;
    holder.__failReviewRead = true;
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === reviewKey && holder.__failReviewRead) {
        holder.__reviewReadCount = (holder.__reviewReadCount ?? 0) + 1;
        if (holder.__reviewReadCount === 2) {
          holder.__failReviewRead = false;
          throw new Error("Storage blocked");
        }
      }
      return original.call(this, key);
    };
  }, KEPT_UNDO_KEYS.reviewLog);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toContainText(
    "Stopped at Review move log clear",
  );
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Skipped Review move log clear. 1 kept copy undone.",
  );

  // Tab B reads the skip written by tab A.
  await expect(rowsB).toHaveCount(1);
  await expect(rowsB.nth(0)).toContainText("Review move log clear");
  await expect(rowsB.nth(0).locator("[data-kept-undo-skipped-badge]")).toHaveText(
    "Skipped",
  );
  await expect(pageB.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  await expect.poll(() => storedKey(pageB, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  // Tab B clears the skipped copy, so the skip clears in both tabs.
  await pageB
    .getByRole("button", { name: "Clear kept Undo: Review move log clear", exact: true })
    .click();
  await expect(rowsB).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  await expect.poll(() => storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await expect.poll(() => storedKey(pageB, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await pageB.close();
});

test("a pending Continue notice shows outside Settings and survives a reload", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  await failNextReviewBatchRead(page);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toContainText(
    "Stopped at Review move log clear",
  );
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  // Leave Settings: the saved pending run shows on another screen.
  await page.goto("/pantry");
  const notice = page.locator("[data-kept-undo-pending-notice]");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
  );
  await expect(page.locator("[data-kept-undo-pending-live]")).toHaveText(
    "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
  );
  const link = notice.getByRole("link", { name: "Open Recovery" });
  await expect(link).toHaveAttribute("href", "/settings#settings-recovery");

  // The tab-scoped pending run and its notice survive a reload.
  await page.reload();
  await expect(notice).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/settings#settings-recovery$/);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await expect(page.locator("[data-kept-undo-pending-notice]")).toHaveCount(0);
});

test("Recovery opens straight to the batch preview for a pending Continue run at 390px", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  await failNextReviewBatchRead(page);
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toContainText(
    "Stopped at Review move log clear",
  );
  expect(await storedSessionKey(page, PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  // The notice link opens Recovery with the batch preview already open.
  await page.goto("/pantry");
  const notice = page.locator("[data-kept-undo-pending-notice]");
  await notice.getByRole("link", { name: "Open Recovery" }).click();
  await expect(page).toHaveURL(/\/settings#settings-recovery$/);
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel).toBeVisible();
  await expect(page.locator("[data-kept-undo-batch-preview-toggle]")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const firstRow = panel.locator("[data-kept-undo-batch-row]").first();
  await expect(firstRow).toHaveAttribute("data-kept-undo-batch-row", "reviewLog");
  const firstRowPreview = firstRow.getByRole("button", {
    name: "Preview copy in batch: Review move log clear",
    exact: true,
  });
  await expect(firstRowPreview).toBeFocused();
  expect(
    await panel.evaluate(
      (element) =>
        element.scrollWidth <= element.clientWidth &&
        document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // A reload opens the same preview and focuses the first row again.
  await page.reload();
  await expect(panel).toBeVisible();
  await expect(firstRowPreview).toBeFocused();
  await expect(page.locator("[data-kept-undo-batch-skipped-badge]").first()).toHaveText(
    "Skipped",
  );
});

test("batch preview Skip all and Unskip all work, and Undo clear puts Clear all copies back", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await page.locator("[data-kept-undo-batch-preview-toggle]").click();
  const panel = page.locator("[data-kept-undo-batch-preview]");
  await expect(panel.locator("[data-kept-undo-batch-skip-all]")).toBeVisible();
  await expect(panel.locator("[data-kept-undo-batch-unskip-all]")).toHaveCount(0);

  await panel.locator("[data-kept-undo-batch-skip-all]").click();
  await expect(panel.locator("[data-kept-undo-batch-skipped-badge]")).toHaveCount(2);
  await expect(panel).toContainText(
    "No copies are ready to restore. Use Unskip to put a copy back in the batch.",
  );
  await expect(panel.locator("[data-kept-undo-batch-skip-all]")).toHaveCount(0);
  await expect(panel.locator("[data-kept-undo-batch-unskip-all]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo all", exact: true })).toHaveCount(0);
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

  await panel.locator("[data-kept-undo-batch-unskip-all]").click();
  await expect(panel.locator("[data-kept-undo-batch-skipped-badge]")).toHaveCount(0);
  await expect(panel.locator("[data-kept-undo-batch-skip-all]")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Undo all", exact: true })).toBeVisible();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();

  // Skip one row again so Clear all and Undo clear must bring the skip back.
  await panel
    .locator('[data-kept-undo-batch-row="reviewLog"] [data-kept-undo-batch-row-skip]')
    .click();
  await expect(page.locator("[data-kept-undo-batch-skipped-badge]")).toHaveCount(1);

  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("including 1 skipped copy");
  await dialog.getByRole("button", { name: "Clear all copies", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Cleared 2 active copies, including 1 skipped copy.",
  );
  await expect(page.locator("[data-kept-undo-remote-message]")).toHaveCount(0);
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  const undoClear = page.locator("[data-kept-undo-undo-clear]");
  await expect(undoClear).toBeVisible();

  await undoClear.click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Restored 2 cleared copies.",
  );
  await expect(
    page.locator('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-skipped-badge]'),
  ).toHaveText("Skipped");
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  await expect(undoClear).toHaveCount(0);
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
});

test("another tab holds the batch claim, and Clear all tells other tabs in plain words", async ({
  page,
  context,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  await seedRawStorage(page, {
    ...buildKeptUndoBaseStorage(new Date(now), []),
    [review.copyKey]: review.storage[review.copyKey]!,
    [deleted.copyKey]: deleted.storage[deleted.copyKey]!,
  });
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  const pageB = await context.newPage();
  await pageB.goto("/settings");
  await expect(pageB.locator("[data-kept-undo-history-row]")).toHaveCount(2);
  const pageC = await context.newPage();
  await pageC.goto("/pantry");
  await expect(pageC.locator("[data-kept-undo-recovery-notice]")).toHaveCount(0);

  // Tab B holds a live batch claim; tab A gets one plain message and writes nothing.
  await pageB.evaluate(
    ([key, owner]) => {
      window.localStorage.setItem(
        key!,
        JSON.stringify({ version: 1, owner, expiresAt: Date.now() + 8000 }),
      );
    },
    [UNDO_ALL_CLAIM_STORAGE_KEY, "other-tab"],
  );
  await page.getByRole("button", { name: "Undo all", exact: true }).click();
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText(
    "Another tab is running a batch. Wait a moment and try again.",
  );
  await expect(rows).toHaveCount(2);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
  expect(
    JSON.parse((await storedKey(page, UNDO_ALL_CLAIM_STORAGE_KEY)) ?? "{}").owner,
  ).toBe("other-tab");
  await pageB.evaluate((key) => window.localStorage.removeItem(key!), UNDO_ALL_CLAIM_STORAGE_KEY);

  // Clear all in tab A: tab B names the change in its card, and tab C shows a
  // notice outside Settings with a link to Recovery.
  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-all-message]")).toHaveText("Cleared 2 active copies.");
  await expect(page.locator("[data-kept-undo-remote-message]")).toHaveCount(0);

  const cardMessageB = pageB.locator("[data-kept-undo-remote-message]");
  await expect(cardMessageB).toHaveText("Another tab cleared all Recovery copies.");
  await expect(pageB.locator("[data-kept-undo-history-row]")).toHaveCount(0);

  const noticeC = pageC.locator("[data-kept-undo-recovery-notice]");
  await expect(noticeC).toBeVisible();
  await expect(noticeC).toContainText("Another tab cleared all Recovery copies.");
  await expect(pageC.locator("[data-kept-undo-recovery-notice-live]")).toHaveText(
    "Another tab cleared all Recovery copies.",
  );
  await expect(noticeC.getByRole("link", { name: "Open Recovery" })).toHaveAttribute(
    "href",
    "/settings#settings-recovery",
  );
  await noticeC.getByRole("button", { name: "Dismiss Recovery notice" }).click();
  await expect(noticeC).toHaveCount(0);
  await pageB.close();
  await pageC.close();
});
