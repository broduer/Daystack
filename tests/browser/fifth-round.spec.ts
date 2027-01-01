import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, formatShortDate } from "../../lib/dates";
import { buildPantryHistoryEntry, recordItemHistory } from "../../lib/item-history";
import { emptyRestockState } from "../../lib/pantry";
import { emptyShoppingState } from "../../lib/shopping";
import { emptyShoppingExtras } from "../../lib/shopping-extras";
import {
  BACKUP_HEALTH_STORAGE_KEY,
  backupHealthRecord,
  parseBackupHealth,
  serializeBackupHealth,
  snoozeBackupReminder,
} from "../../lib/backup-health";
import {
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  parseShoppingTripArchive,
} from "../../lib/shopping-trip-archive";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

function toastCard(page: Page, title: string): Locator {
  return page.locator("[data-toast-announce]").filter({ hasText: title });
}

async function seedRaw(page: Page, storage: Record<string, string>, marker: string): Promise<void> {
  await page.addInitScript(
    ({ entries, flag }) => {
      if (window.localStorage.getItem(flag) === "1") return;
      window.localStorage.clear();
      for (const [key, value] of Object.entries(entries)) {
        window.localStorage.setItem(key, value);
      }
      window.localStorage.setItem(flag, "1");
    },
    { entries: storage, flag: marker },
  );
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

async function typeInto(page: Page, selector: string, value: string): Promise<void> {
  await page.locator(selector).fill(value);
}

test("Pantry history filters by type and item name with counts, reset, and working Undo at 390px", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const soup = makeScenarioItem(now, {
    id: "soup",
    title: "Soup",
    quantity: 2,
    unit: "can",
    expiresAt: addDays(now, 4).toISOString(),
  });
  const soupDone = {
    ...soup,
    status: "done" as const,
    completedAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    quantity: 0,
  };
  const yogurt = makeScenarioItem(now, {
    id: "yogurt",
    title: "Yogurt",
    quantity: 2,
    unit: "cup",
    expiresAt: addDays(now, 2).toISOString(),
  });
  const milk = makeScenarioItem(now, {
    id: "milk",
    title: "Milk",
    quantity: 3,
    unit: "L",
    expiresAt: addDays(now, 8).toISOString(),
  });
  const history = recordItemHistory(
    [],
    [
      buildPantryHistoryEntry(
        "used",
        { ...soup, quantity: 2 },
        soupDone,
        soupDone.completedAt!,
        "hist-soup-used",
      ),
      buildPantryHistoryEntry(
        "deleted",
        yogurt,
        null,
        new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
        "hist-yogurt-deleted",
      ),
      buildPantryHistoryEntry(
        "stock-edit",
        { ...milk, quantity: 1 },
        milk,
        new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
        "hist-milk-edit",
      ),
      buildPantryHistoryEntry(
        "expiry-change",
        { ...milk, expiresAt: addDays(now, 2).toISOString() },
        milk,
        new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
        "hist-milk-expiry",
      ),
    ],
  );
  await seedRaw(
    page,
    buildKeptUndoBaseStorage(now, [soupDone, milk], {
      itemHistory: history,
      restockState: emptyRestockState(),
      shoppingState: emptyShoppingState(),
      shoppingExtras: emptyShoppingExtras(),
    }),
    "daystack_fifth_round_history_seeded",
  );
  await page.goto("/pantry");

  const historySummaryBox = await page.locator("#pantry-history-title").boundingBox();
  expect(historySummaryBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.locator("#pantry-history-title").click();
  const select = page.locator("#pantry-history-item-filter");
  await expect(select).toBeVisible();
  const selectBox = await select.boundingBox();
  expect(selectBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(select.locator("option")).toHaveText([
    "All items (4)",
    "Milk (2)",
    "Soup (1)",
    "Yogurt (1)",
  ]);

  // Type chips have counts, work with the keyboard, and meet the 44px target.
  const usedChip = page.getByRole("button", { name: "Used: 1 change" });
  await usedChip.scrollIntoViewIfNeeded();
  const chipBox = await usedChip.boundingBox();
  expect(chipBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await usedChip.focus();
  await page.keyboard.press("Enter");
  await expect(usedChip).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-history-filter-status]")).toContainText("Showing 1 of 4 changes.");

  // Item filter with counts faceted by the chosen type and by item.
  await select.selectOption("Soup");
  await expect(page.locator("[data-history-filter-status]")).toContainText("Showing 1 of 4 changes.");
  await expect(page.getByRole("button", { name: "Deleted: 0 changes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stock edited: 0 changes" })).toBeVisible();
  await expect(page.locator('[aria-label="Pantry item history"]')).toContainText("Soup");
  await expect(page.locator('[aria-label="Pantry item history"]')).not.toContainText("Milk");

  // An empty combination says so, then Reset filters clears both filters with Enter.
  await page.getByRole("button", { name: "Deleted: 0 changes" }).click();
  await expect(page.getByText("No history rows match these filters.")).toBeVisible();
  await expect(page.locator("[data-history-filter-status]")).toContainText("Showing 0 of 4 changes.");
  const reset = page.getByRole("button", { name: "Reset filters" });
  await reset.focus();
  await page.keyboard.press("Enter");
  await expect(select).toHaveValue("");
  await expect(page.getByRole("button", { name: "All: 4 changes" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator('[aria-label="Pantry item history"] li')).toHaveCount(4);

  // Restoring from a filtered view keeps the filter and the existing Undo works.
  await select.selectOption("Soup");
  const restore = page.getByRole("button", { name: "Restore Soup from item history" });
  await restore.focus();
  await page.keyboard.press("Enter");
  const restoredToast = toastCard(page, "Restored · Soup");
  await expect(restoredToast).toBeVisible();
  await expect(select).toHaveValue("Soup");
  await restoredToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Item restore undone").last()).toBeVisible();
  await expect(select).toHaveValue("Soup");
  await expect(page.getByRole("button", { name: "Restore Soup from item history" })).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("Shopping trip archive keeps date, rows, extras, edited total, and one clear Undo at 390px", async ({
  page,
}) => {
  const now = new Date();
  await seedRaw(
    page,
    buildKeptUndoBaseStorage(now, [
      makeScenarioItem(now, {
        id: "milk",
        title: "Milk",
        locationHint: "Fridge",
        unit: "carton",
        quantity: 1,
        lowStockThreshold: 2,
        expiresAt: addDays(now, 5).toISOString(),
      }),
    ]),
    "daystack_fifth_round_archive_seeded",
  );
  await page.goto("/pantry");

  await typeInto(page, "#shopping-extra-title", "Dish soap");
  await typeInto(page, "#shopping-extra-quantity", "2");
  await typeInto(page, "#shopping-extra-unit", "pack");
  await page
    .locator('form[aria-label="Add a shopping extra"]')
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await page.getByRole("button", { name: "Start shopping trip" }).click();
  await page.getByRole("checkbox", { name: "Tick Dish soap as bought" }).check();
  await page.getByRole("checkbox", { name: "Tick Milk as bought" }).check();
  const addTrip = page.getByRole("button", { name: "Add 2 ticked shopping rows to Pantry" });
  await addTrip.scrollIntoViewIfNeeded();
  await addTrip.click();

  const archive = page.locator("[data-trip-archive]");
  await expect(archive).toBeVisible();
  await expect(archive).toContainText("Recent trips (1)");
  const summary = archive.locator("summary");
  await summary.scrollIntoViewIfNeeded();
  const summaryBox = await summary.boundingBox();
  expect(summaryBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await summary.click();

  const stored = async () =>
    page.evaluate((key) => window.localStorage.getItem(key), SHOPPING_TRIP_ARCHIVE_STORAGE_KEY);
  const rawArchive = JSON.parse((await stored()) ?? "{}") as {
    entries?: Array<{ added: Array<{ quantityAdded: number }>; totalQuantity: number }>;
  };
  expect(rawArchive.entries).toHaveLength(1);
  const saved = parseShoppingTripArchive(await stored()).entries[0]!;
  expect(saved.added[0]?.title).toBe("Milk");
  expect(saved.clearedExtras).toEqual(["Dish soap"]);
  expect(saved.count).toBe(2);

  const entry = archive.locator("[data-trip-archive-entry]");
  await expect(entry).toBeVisible();
  await expect(entry).toContainText(formatShortDate(now));
  await expect(entry).toContainText("Milk");
  await expect(entry).toContainText("Cleared extras: Dish soap");
  await expect(entry).toContainText(
    `Edited total: ${saved.totalQuantity} ${saved.totalQuantity === 1 ? "item" : "items"}`,
  );

  // Clear asks first; Cancel keeps the trip.
  const clearButton = page.getByRole("button", { name: "Clear trip archive" });
  await clearButton.scrollIntoViewIfNeeded();
  const clearBox = await clearButton.boundingBox();
  expect(clearBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await clearButton.click();
  await expect(page.locator("dialog[open]")).toContainText("Clear trip archive?");
  await page.locator("dialog[open]").getByRole("button", { name: "Cancel" }).click();
  await expect(entry).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.getItem("daystack:shopping-trip-archive-undo:v1"))).toBeNull();

  // Confirm clears the archive, keeps one Undo copy, and Undo brings the trip back.
  await clearButton.click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear archive" }).click();
  const clearedToast = toastCard(page, "Trip archive cleared");
  await expect(clearedToast).toContainText("Undo is kept for 24 hours.");
  await expect(entry).toHaveCount(0);
  await expect(archive).toContainText(
    "Trip archive cleared. The last clear is kept for Undo for 24 hours.",
  );
  expect(parseShoppingTripArchive(await stored()).entries).toEqual([]);
  expect(
    await page.evaluate(() => window.localStorage.getItem("daystack:shopping-trip-archive-undo:v1")),
  ).toBeTruthy();

  await clearedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Trip archive restored").last()).toBeVisible();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Milk");
  expect(parseShoppingTripArchive(await stored()).entries).toHaveLength(1);
  expect(await page.evaluate(() => window.localStorage.getItem("daystack:shopping-trip-archive-undo:v1"))).toBeNull();

  // Undoing the completed trip also removes its archived row.
  await page.getByRole("button", { name: "Undo shopping trip" }).click();
  await expect(archive).toHaveCount(0);
  expect(parseShoppingTripArchive(await stored()).entries).toEqual([]);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("Backup reminder snoozes for 7 days with a due date and clears on export at 390px", async ({
  page,
}) => {
  const now = new Date();
  await seedRaw(
    page,
    {
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(backupHealthRecord(addDays(now, -31))),
    },
    "daystack_fifth_round_snooze_seeded",
  );
  await page.goto("/week");

  const main = page.locator("#main-content");
  const status = main.getByRole("status", { name: "Backup status" });
  await expect(status).toContainText("Last backup: 31 days ago");
  const snooze = main.getByRole("button", { name: "Snooze backup reminder for 7 days" });
  await snooze.scrollIntoViewIfNeeded();
  const snoozeBox = await snooze.boundingBox();
  expect(snoozeBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await snooze.focus();
  await page.keyboard.press("Enter");

  const dueLabel = formatShortDate(addDays(now, 7));
  await expect(status).toContainText(`Backup reminder snoozed until ${dueLabel}`);
  await expect(status).toContainText(
    "Last backup: 31 days ago. Export a fresh copy to clear the snooze.",
  );
  await expect(snooze).toHaveCount(0);
  await expect(toastCard(page, "Backup reminder snoozed")).toContainText(dueLabel);
  const snoozed = parseBackupHealth(
    await page.evaluate((key) => window.localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY),
  );
  expect(snoozed?.snoozedUntil).toBeTruthy();
  expect(Math.abs(new Date(snoozed!.snoozedUntil!).getTime() - addDays(now, 7).getTime())).toBeLessThan(
    60_000,
  );
  expect(await noHorizontalOverflow(page)).toBe(true);

  // Exporting a fresh backup clears the snooze and the due status.
  await main.getByRole("button", { name: "Export backup" }).click();
  await expect(status).toContainText("Last backup: today");
  await expect(snooze).toHaveCount(0);
  const afterExport = parseBackupHealth(
    await page.evaluate((key) => window.localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY),
  );
  expect(afterExport?.snoozedUntil).toBeUndefined();
});

test("Load Demo and Reset All clear an active backup snooze", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const now = new Date();
  const snoozed = snoozeBackupReminder(backupHealthRecord(addDays(now, -31)), now)!;
  const rawSnoozed = serializeBackupHealth(snoozed);
  await seedRaw(
    page,
    {
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: rawSnoozed,
    },
    "daystack_fifth_round_clear_seeded",
  );
  await page.goto("/week");

  const main = page.locator("#main-content");
  const status = main.getByRole("status", { name: "Backup status" });
  await expect(status).toContainText("Backup reminder snoozed until");

  // Load Demo clears the snooze and the old backup status.
  await page.getByRole("button", { name: /Reload demo mode/ }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Load demo" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY),
  ).toBeNull();
  await page.goto("/week");
  await expect(status).toContainText("No backup yet");
  await expect(page.getByRole("button", { name: "Snooze backup reminder for 7 days" })).toHaveCount(0);

  // Put an active snooze back, reload, and check Reset All clears it too.
  await page.evaluate(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: BACKUP_HEALTH_STORAGE_KEY, value: rawSnoozed },
  );
  await page.reload();
  await expect(status).toContainText("Backup reminder snoozed until");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear everything" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Replace and clear" })
    .click();
  await expect
    .poll(async () =>
      page.evaluate((key) => window.localStorage.getItem(key), BACKUP_HEALTH_STORAGE_KEY),
    )
    .toBeNull();
  await page.goto("/week");
  await expect(status).toContainText("No backup yet");
  await expect(page.getByRole("button", { name: "Snooze backup reminder for 7 days" })).toHaveCount(0);
});
