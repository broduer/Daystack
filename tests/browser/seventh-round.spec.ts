import { expect, test, type Page } from "@playwright/test";
import { addDays, formatShortDate } from "../../lib/dates";
import { emptyRestockState } from "../../lib/pantry";
import { emptyShoppingState } from "../../lib/shopping";
import { emptyShoppingExtras } from "../../lib/shopping-extras";
import { buildPantryHistoryEntry, ITEM_HISTORY_STORAGE_KEY, parseItemHistory, recordItemHistory } from "../../lib/item-history";
import { BACKUP_HEALTH_STORAGE_KEY, backupHealthRecord, parseBackupHealth, serializeBackupHealth } from "../../lib/backup-health";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, serializeShoppingTripArchive, type ShoppingTripArchive } from "../../lib/shopping-trip-archive";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_seventh_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_seventh_round_seeded", "1");
  }, storage);
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

test("trip archive travels through backup restore and Reset All Safety Undo", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk", quantity: 2 });
  const archive: ShoppingTripArchive = {
    version: 1,
    entries: [{
      id: "trip-1", completedAt: now.toISOString(), count: 2, totalQuantity: 3,
      added: [{ itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 }],
      clearedExtras: ["Soap"],
    }],
  };
  const rawArchive = serializeShoppingTripArchive(archive);
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [milk]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: rawArchive });
  await page.goto("/week");

  const exportButton = page.locator("#main-content").getByRole("button", { name: "Export backup" });
  await exportButton.focus();
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const backup = Buffer.concat(chunks);
  expect(JSON.parse(backup.toString()).shoppingTripArchive).toEqual(archive);

  await page.evaluate((key) => window.localStorage.removeItem(key), SHOPPING_TRIP_ARCHIVE_STORAGE_KEY);
  await page.reload();
  await page.locator('#main-content input[type="file"]').setInputFiles({ name: "daystack-backup.json", mimeType: "application/json", buffer: backup });
  const restore = page.locator("dialog[open]");
  await expect(restore.getByRole("group", { name: "Shopping trip archive restore choice" })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
  const restoreButton = restore.getByRole("button", { name: "Restore backup" });
  await restoreButton.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(rawArchive);

  await page.goto("/settings");
  const reset = page.getByRole("button", { name: "Reset All", exact: true });
  await reset.focus();
  await page.keyboard.press("Enter");
  const confirmReset = page.locator("dialog[open]").getByRole("button", { name: "Clear everything" });
  await confirmReset.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBeNull();
  const undo = page.getByRole("button", { name: "Undo Reset All" });
  await undo.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).toBe(rawArchive);
  await page.goto("/pantry");
  const tripArchive = page.locator("[data-trip-archive]");
  await tripArchive.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(tripArchive).toContainText("Milk");
  await expect(tripArchive).toContainText("Soap");
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("clears all item history despite filters, cancel keeps it, and keyboard Undo survives reload", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk", quantity: 2 });
  const soup = makeScenarioItem(now, { id: "soup", title: "Soup", quantity: 1 });
  const history = recordItemHistory([], [
    buildPantryHistoryEntry("stock-edit", { ...milk, quantity: 1 }, milk, now.toISOString(), "milk-stock"),
    buildPantryHistoryEntry("added", null, soup, new Date(now.getTime() - 1000).toISOString(), "soup-added"),
    buildPantryHistoryEntry("added", null, milk, new Date(now.getTime() - 2000).toISOString(), "milk-added"),
  ]);
  await seedRaw(page, buildKeptUndoBaseStorage(now, [milk, soup], { itemHistory: history, restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() }));
  await page.goto("/pantry");
  const summary = page.locator("#pantry-history-title");
  await summary.focus();
  await page.keyboard.press("Enter");
  await page.locator("#pantry-history-item-filter").selectOption("Soup");
  await expect(page.locator("[data-history-filter-status]")).toContainText("Showing 1 of 3 changes");
  const clear = page.getByRole("button", { name: "Clear item history" });
  await clear.focus();
  await page.keyboard.press("Enter");
  let dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("This removes all 3 rows, including rows hidden by filters.");
  expect(await noHorizontalOverflow(page)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(parseItemHistory(await page.evaluate((key) => localStorage.getItem(key), ITEM_HISTORY_STORAGE_KEY))).toHaveLength(3);
  await clear.focus();
  await page.keyboard.press("Enter");
  dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Clear history" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => parseItemHistory(await page.evaluate((key) => localStorage.getItem(key), ITEM_HISTORY_STORAGE_KEY)).length).toBe(0);
  await expect(summary).toBeFocused();
  await page.reload();
  const notice = page.locator("[data-kept-undo-notice]").filter({ hasText: "3 cleared item history rows are kept for Undo" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Undo clear" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => parseItemHistory(await page.evaluate((key) => localStorage.getItem(key), ITEM_HISTORY_STORAGE_KEY)).length).toBe(3);
  await expect(notice).toHaveCount(0);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

for (const days of [1, 7, 30] as const) {
  test(`snoozes backup for ${days} ${days === 1 ? "day" : "days"} and clears it on export`, async ({ page }) => {
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    const now = new Date();
    await seedRaw(page, {
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(backupHealthRecord(addDays(now, -31))),
    });
    await page.goto("/week");
    const main = page.locator("#main-content");
    const status = main.getByRole("status", { name: "Backup status" });
    await expect(status).toContainText("Last backup: 31 days ago");
    const snooze = main.getByRole("button", { name: `Snooze backup reminder for ${days} ${days === 1 ? "day" : "days"}` });
    await snooze.scrollIntoViewIfNeeded();
    expect((await snooze.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalOverflow(page)).toBe(true);
    await snooze.focus();
    await page.keyboard.press("Enter");
    const stored = parseBackupHealth(await page.evaluate((key) => localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY));
    expect(stored?.snoozedUntil).toBeTruthy();
    expect(Math.abs(new Date(stored!.snoozedUntil!).getTime() - addDays(now, days).getTime())).toBeLessThan(60_000);
    await expect(status).toContainText(`Backup reminder snoozed until ${formatShortDate(new Date(stored!.snoozedUntil!))}`);
    await expect(status).toBeFocused();
    await page.reload();
    await expect(status).toContainText(`Backup reminder snoozed until ${formatShortDate(new Date(stored!.snoozedUntil!))}`);
    const exportButton = main.getByRole("button", { name: "Export backup" });
    await exportButton.focus();
    await page.keyboard.press("Enter");
    await expect(status).toContainText("Last backup: today");
    const exported = parseBackupHealth(await page.evaluate((key) => localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY));
    expect(exported?.snoozedUntil).toBeUndefined();
    expect(await noHorizontalOverflow(page)).toBe(true);
  });
}
