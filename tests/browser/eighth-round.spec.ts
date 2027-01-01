import { expect, test, type Page } from "@playwright/test";
import { BACKUP_HEALTH_STORAGE_KEY, backupHealthRecord, parseBackupHealth, serializeBackupHealth, snoozeBackupReminder } from "../../lib/backup-health";
import { addDays, formatShortDate, toDateInputValue } from "../../lib/dates";
import { ITEM_HISTORY_STORAGE_KEY, parseItemHistory } from "../../lib/item-history";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, parsePantryWeekPlan, serializePantryWeekPlan, weekPlanDayKeys, weekPlanStartKey } from "../../lib/pantry-week-plan";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, parseShoppingTripArchive, serializeShoppingTripArchive, type ShoppingTripArchive } from "../../lib/shopping-trip-archive";
import { emptyReset, serializeBackup } from "../../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_eighth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_eighth_round_seeded", "1");
  }, storage);
}

const read = (page: Page, key: string) => page.evaluate((name) => window.localStorage.getItem(name), key);
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

function trips(now: Date, ...daysAgo: number[]): ShoppingTripArchive {
  return {
    version: 1,
    entries: daysAgo.map((days) => ({
      id: `trip-${days}`, completedAt: addDays(now, -days).toISOString(), count: 1, totalQuantity: 1,
      added: [{ itemId: `food-${days}`, title: `Food ${days}`, unit: null, quantityAdded: 1 }], clearedExtras: [],
    })),
  };
}

test("merges backup trips with device trips, shows what fits, and Undo brings the old list back", async ({ page }) => {
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk", quantity: 2 });
  const deviceRaw = serializeShoppingTripArchive(trips(now, 1, 3, 5, 7));
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: deviceRaw });
  await page.goto("/week");
  const backup = serializeBackup({ items: [milk], reset: emptyReset(now) }, now, { shoppingTripArchive: trips(now, 2, 3, 4) });
  await page.locator('#main-content input[type="file"]').setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) });

  const dialog = page.locator("dialog[open]");
  const merge = dialog.getByRole("group", { name: "Shopping trip archive restore choice" }).getByRole("button", { name: "Merge" });
  await merge.scrollIntoViewIfNeeded();
  expect((await merge.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await merge.focus();
  await page.keyboard.press("Enter");
  await expect(merge).toHaveAttribute("aria-pressed", "true");
  const result = dialog.getByRole("group", { name: "Trips after merge" });
  await expect(result).toContainText("5 of 6 trips fit.");
  await expect(result).toContainText("In both");
  await expect(result).toContainText("Will not be kept (1)");
  expect(await fitsWidth(page)).toBe(true);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await read(page, SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(deviceRaw);

  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await expect.poll(async () => parseShoppingTripArchive(await read(page, SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries.map((entry) => entry.id))
    .toEqual(["trip-1", "trip-2", "trip-3", "trip-4", "trip-5"]);
  await expect(page.getByText("Merged Shopping trip archive.")).toBeVisible();

  await page.goto("/settings");
  await page.getByRole("button", { name: /Undo.*restore/i }).first().click();
  await expect.poll(() => read(page, SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(deviceRaw);
});

test("changes a snooze date by keyboard, keeps it after reload, then ends it", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
    [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(snoozeBackupReminder(backupHealthRecord(addDays(now, -31)), now, 7)!),
  });
  await page.goto("/week");
  const main = page.locator("#main-content");
  const status = main.getByRole("status", { name: "Backup status" });
  const target = addDays(now, 3);
  await main.getByLabel("Remind me on").fill(toDateInputValue(target));
  const change = main.getByRole("button", { name: "Change date" });
  expect((await change.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await change.focus();
  await page.keyboard.press("Enter");
  await expect(status).toContainText(`Backup reminder snoozed until ${formatShortDate(target)}`);
  await expect(status).toBeFocused();
  await page.reload();
  await expect(status).toContainText(`Backup reminder snoozed until ${formatShortDate(target)}`);
  expect(await fitsWidth(page)).toBe(true);
  await main.getByRole("button", { name: "End snooze" }).focus();
  await page.keyboard.press("Enter");
  await expect(status).toContainText("Last backup: 31 days ago");
  await expect(main.getByRole("button", { name: "Snooze backup reminder for 7 days" })).toBeVisible();
  expect(parseBackupHealth(await read(page, BACKUP_HEALTH_STORAGE_KEY))?.snoozedUntil).toBeUndefined();
});

async function seedPlannedPasta(page: Page): Promise<void> {
  const now = new Date();
  const dayKey = weekPlanDayKeys(now)[0]!;
  const pasta = makeScenarioItem(now, { id: "pasta", title: "Pasta", category: "Food", quantity: 3, expiresAt: addDays(now, 2).toISOString() });
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [pasta]),
    [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan({ version: 1, startKey: weekPlanStartKey(now), days: { [dayKey]: ["pasta"] } }),
  });
  await page.goto("/pantry");
  await page.getByRole("button", { name: /^Mark .* cooked$/ }).click();
  await expect.poll(async () => parsePantryWeekPlan(await read(page, PANTRY_WEEK_PLAN_STORAGE_KEY)).cookedLog?.[0]?.rows).toBe(1);
}

async function expectDigestCount(page: Page, count: number): Promise<void> {
  await page.goto("/week");
  await page.getByRole("button", { name: /digest/i }).first().click();
  await expect(page.locator("dialog[open]")).toContainText(`Recorded cooked food rows this week: ${count}.`);
}

test("the Week digest still counts a cooked day after item history is cleared", async ({ page }) => {
  await seedPlannedPasta(page);
  await page.reload();
  await page.locator("#pantry-history-title").click();
  await page.getByRole("button", { name: "Clear item history" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear history" }).click();
  await expect.poll(async () => parseItemHistory(await read(page, ITEM_HISTORY_STORAGE_KEY)).length).toBe(0);
  await expectDigestCount(page, 1);
});

test("Undo of a cooked day takes its rows back out of the Week digest count", async ({ page }) => {
  await seedPlannedPasta(page);
  await expectDigestCount(page, 1);
  await page.goto("/pantry");
  await page.locator("[data-kept-undo-notice]").filter({ hasText: "Cooked day" }).getByRole("button", { name: "Undo week plan" }).click();
  await expect.poll(async () => parsePantryWeekPlan(await read(page, PANTRY_WEEK_PLAN_STORAGE_KEY)).cookedLog).toBeUndefined();
  await expectDigestCount(page, 0);
});
