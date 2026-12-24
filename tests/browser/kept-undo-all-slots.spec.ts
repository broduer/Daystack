import { expect, test, type Page } from "@playwright/test";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  makeScenarioItem,
  type KeptUndoKind,
  type KeptUndoScenario,
} from "../helpers/kept-undo-scenarios";
import {
  parseFocusLog,
  serializeFocusLog,
  FOCUS_LOG_STORAGE_KEY,
} from "../../lib/focus-log";
import { KEPT_UNDO_KEYS } from "../../lib/kept-undo-keys";
import { pantrySectionStorageKey, parsePantrySection } from "../../lib/pantry-store";
import {
  parseReminderHistory,
  reminderOccurrenceId,
  serializeReminderHistory,
  REMINDER_HISTORY_STORAGE_KEY,
} from "../../lib/reminder-history";
import {
  parseReviewMoveLog,
  serializeReviewMoveLog,
  REVIEW_MOVE_LOG_STORAGE_KEY,
} from "../../lib/review-log";
import {
  emptyReset,
  serializeBackup,
  serializePersisted,
  STORAGE_KEY,
} from "../../lib/storage";
import type { Item } from "../../lib/types";

const DAY = 24 * 60 * 60 * 1000;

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

async function readStored(page: Page, keys: string[]): Promise<Record<string, string | null>> {
  return page.evaluate(
    (storageKeys) =>
      Object.fromEntries(storageKeys.map((key) => [key, window.localStorage.getItem(key)])),
    keys,
  );
}

async function expectScenarioRestored(
  page: Page,
  id: KeptUndoKind,
  now: number,
): Promise<void> {
  const raw = await readStored(page, [
    STORAGE_KEY,
    pantrySectionStorageKey("itemHistory"),
    pantrySectionStorageKey("restockState"),
    pantrySectionStorageKey("shoppingState"),
    REVIEW_MOVE_LOG_STORAGE_KEY,
    REMINDER_HISTORY_STORAGE_KEY,
    FOCUS_LOG_STORAGE_KEY,
  ]);
  const items = (
    JSON.parse(raw[STORAGE_KEY] ?? "{}") as { items?: Item[] }
  ).items ?? [];
  switch (id) {
    case "deletedItem":
      expect(items.map((item) => item.id)).toContain("milk");
      break;
    case "restock":
      expect(
        parsePantrySection(
          "restockState",
          raw[pantrySectionStorageKey("restockState")],
        ).purchases,
      ).toHaveLength(0);
      break;
    case "shoppingRow":
      expect(
        parsePantrySection(
          "shoppingState",
          raw[pantrySectionStorageKey("shoppingState")],
        ).rows.milk,
      ).toBeUndefined();
      break;
    case "cardEdit":
      expect(items.find((item) => item.id === "milk")?.title).toBe("Milk");
      break;
    case "repeat":
      expect(Boolean(items.find((item) => item.id === "milk")?.repeatPaused)).toBe(false);
      expect(items.find((item) => item.id === "milk")?.repeatCycle).toBe("weekly");
      break;
    case "cardComplete":
      expect(items.find((item) => item.id === "milk")?.status).toBe("open");
      break;
    case "cardSplit":
      expect(items.map((item) => item.id)).toEqual(["milk"]);
      expect(items[0]?.effortMins).toBe(5);
      break;
    case "pantryAdd":
      expect(items.find((item) => item.id === "milk")?.quantity).toBe(1);
      break;
    case "bulkCards":
      expect(items.find((item) => item.id === "milk")?.status).toBe("open");
      expect(items.find((item) => item.id === "eggs")?.status).toBe("open");
      break;
    case "reviewBulkMove": {
      const oldDue = new Date(now - 2 * DAY).toISOString();
      expect(items.find((item) => item.id === "milk")?.dueAt).toBe(oldDue);
      expect(items.find((item) => item.id === "eggs")?.dueAt).toBe(oldDue);
      break;
    }
    case "reviewLog":
      expect(
        parseReviewMoveLog(raw[REVIEW_MOVE_LOG_STORAGE_KEY]).map((entry) => entry.id),
      ).toEqual(["move-1"]);
      break;
    case "reminderHistory":
      expect(parseReminderHistory(raw[REMINDER_HISTORY_STORAGE_KEY])).toHaveLength(2);
      break;
    case "focusHistory":
      expect(
        parseFocusLog(raw[FOCUS_LOG_STORAGE_KEY])
          .map((entry) => entry.id)
          .sort(),
      ).toEqual(["f-1", "f-2"]);
      break;
    case "restore":
      expect(items.map((item) => item.id)).toEqual(["restored-card"]);
      break;
    case "shoppingTrip":
      expect(items.find((item) => item.id === "pasta")?.quantity).toBe(0);
      break;
  }
}

test.describe("every kept Undo slot kind as a shared notice on another screen", () => {
  for (const id of ALL_KEPT_UNDO_KINDS) {
    test(`shows one ${id} notice on Week with time left and Undo restores it`, async ({
      page,
    }) => {
      const now = Date.now();
      const scenario = buildKeptUndoScenario(id, new Date(now));
      await seedScenario(page, scenario);
      await page.goto("/week");

      const notice = page.locator("[data-kept-undo-notice]");
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(scenario.noticeMessage);
      const timeLeft = notice.locator("[data-kept-undo-time-left]");
      await expect(timeLeft).toBeVisible();
      await expect(timeLeft).toHaveText(/\d+h( \d+m)? left/);

      await notice.getByRole("button", { name: scenario.noticeAction, exact: true }).click();
      await expect.poll(() => storedKey(page, scenario.copyKey)).toBeNull();
      await expect(notice).toHaveCount(0);
      await expectScenarioRestored(page, id, now);
    });
  }
});

test.describe("every kept Undo slot kind in Recovery", () => {
  for (const id of ALL_KEPT_UNDO_KINDS) {
    test(`lists ${id} in Recovery and Undo restores it`, async ({ page }) => {
      const now = Date.now();
      const scenario = buildKeptUndoScenario(id, new Date(now));
      await seedScenario(page, scenario);
      await page.goto("/settings");

      await expect(page.getByRole("heading", { name: "Kept Undo copies." })).toBeVisible();
      await expect(
        page.getByText(`Restores ${scenario.recoveryRestores}.`, { exact: true }),
      ).toBeVisible();
      const undo = page.getByRole("button", {
        name: `Undo kept copy: ${scenario.recoveryLabel}`,
        exact: true,
      });
      await expect(undo).toBeEnabled();
      await undo.click();

      await expect.poll(() => storedKey(page, scenario.copyKey)).toBeNull();
      await expect(undo).toHaveCount(0);
      await expectScenarioRestored(page, id, now);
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
  restoreFile.savedAt = new Date(now - 25 * 60 * 60 * 1000).toISOString();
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
  tripFile.completedAt = new Date(now - 25 * 60 * 60 * 1000).toISOString();
  trip.storage[trip.copyKey] = JSON.stringify(tripFile);
  await seedScenario(page, trip);
  await page.goto("/week");
  await expect(page.getByText("Shopping trip (1 row)")).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-notice]")).toHaveCount(0);
  await expect.poll(() => storedKey(page, trip.copyKey)).toBeNull();
});

test("a real backup restore shows its notice on another screen and Undo restores from the notice", async ({
  page,
}) => {
  const now = Date.now();
  const current = makeScenarioItem(new Date(now), {
    id: "current-card",
    title: "Current card",
    nextAction: "Stay here.",
  });
  const restored = makeScenarioItem(new Date(now), {
    id: "restored-card",
    title: "Restored card",
    nextAction: "Back again.",
  });
  const backup = serializeBackup(
    { items: [restored], reset: emptyReset(new Date(now)) },
    new Date(now),
  );
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [current], reset: emptyReset(new Date(now)) }),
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
  const raw = await readStored(page, [STORAGE_KEY]);
  const items = (JSON.parse(raw[STORAGE_KEY] ?? "{}") as { items?: Item[] }).items ?? [];
  expect(items.map((item) => item.id)).toEqual(["current-card"]);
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
  const raw = await readStored(page, [STORAGE_KEY]);
  const items = (JSON.parse(raw[STORAGE_KEY] ?? "{}") as { items?: Item[] }).items ?? [];
  expect(items.find((item) => item.id === "pasta")?.quantity).toBe(0);
});

test("Review move log toast Undo says why when its copy was replaced", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [], reset: emptyReset(new Date(now)) }),
    [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([
      {
        id: "move-1",
        movedAt: new Date(now - 60_000).toISOString(),
        itemId: "card-1",
        itemTitle: "Card 1",
        fromDate: "2026-12-20",
        toDate: "2026-12-23",
      },
    ]),
  });
  await page.goto("/week");
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.locator("dialog").getByRole("button", { name: "Clear log" }).click();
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

test("reminder history toast Undo says why when its copy was replaced", async ({ page }) => {
  const now = Date.now();
  const dueAt = new Date(now + 3 * 60 * 60 * 1000).toISOString();
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [], reset: emptyReset(new Date(now)) }),
    [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory([
      {
        id: reminderOccurrenceId("card-1", dueAt),
        itemId: "card-1",
        itemTitle: "Card 1",
        dueAt,
        outcome: "shown",
        snoozedTo: null,
        occurredAt: new Date(now - 60_000).toISOString(),
      },
    ]),
  });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Clear history", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "Clear history" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Reminder history cleared" });
  await expect(toast).toBeVisible();
  const tampered = await tamperStoredCopy(page, KEPT_UNDO_KEYS.reminderHistory);
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Could not undo clear")).toBeVisible();
  await expect(
    page.getByText("A newer change replaced this copy. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.reminderHistory)).toBe(tampered);
});

test("focus history toast Undo says why when its copy was replaced", async ({ page }) => {
  const now = Date.now();
  await seedRawStorage(page, {
    [STORAGE_KEY]: serializePersisted({ items: [], reset: emptyReset(new Date(now)) }),
    [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog([
      {
        id: "focus-1",
        itemId: "card-1",
        itemTitle: "Card 1",
        minutes: 25,
        finishedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      },
    ]),
  });
  await page.goto("/week");
  await page.getByRole("button", { name: "Clear focus history" }).click();
  await page.locator("dialog").getByRole("button", { name: "Clear history" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Focus history cleared" });
  await expect(toast).toBeVisible();
  const tampered = await tamperStoredCopy(page, KEPT_UNDO_KEYS.focusHistory);
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Could not undo clear")).toBeVisible();
  await expect(
    page.getByText("A newer change replaced this copy. Nothing changed."),
  ).toBeVisible();
  expect(await storedKey(page, KEPT_UNDO_KEYS.focusHistory)).toBe(tampered);
});
