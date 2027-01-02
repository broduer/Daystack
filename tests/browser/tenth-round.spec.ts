import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DAMAGED_CARDS_STORAGE_KEY, damagedOriginalKey } from "../../lib/damaged-data";
import { FOCUS_GOAL_STORAGE_KEY } from "../../lib/focus-goal";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "../../lib/shopping-trip-archive";
import { STORAGE_KEY, emptyReset } from "../../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_tenth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_tenth_round_seeded", "1");
  }, storage);
}

const read = (page: Page, key: string) => page.evaluate((name) => window.localStorage.getItem(name), key);
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

function damagedTrips(now: Date): string {
  const trip = { id: "good", completedAt: now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Soap"] };
  return JSON.stringify({ version: 1, entries: [trip, { ...trip, id: "bad", count: 7 }] });
}

test("keeps readable trips, downloads the original, and deletes it with Undo", async ({ page }) => {
  const now = new Date();
  const raw = damagedTrips(now);
  const originalKey = damagedOriginalKey("shoppingTripArchive");
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]), [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: raw });
  await page.goto("/week");
  const card = page.getByRole("region", { name: "Some saved data could not be read" });
  await expect(card).toContainText("1 saved shopping trip could not be read. The other 1 is fine.");
  expect(await read(page, originalKey)).toBe(raw);
  expect(JSON.parse((await read(page, SHOPPING_TRIP_ARCHIVE_STORAGE_KEY))!).entries.map((entry: { id: string }) => entry.id)).toEqual(["good"]);
  const downloadButton = card.getByRole("button", { name: "Download original saved shopping trips" });
  const remove = card.getByRole("button", { name: "Delete original saved shopping trips" });
  for (const button of [downloadButton, remove]) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await fitsWidth(page)).toBe(true);

  const pending = page.waitForEvent("download");
  await downloadButton.click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^daystack-original-shoppingTripArchive-\d{4}-\d{2}-\d{2}\.txt$/);
  expect(readFileSync((await download.path())!, "utf8")).toBe(raw);

  await remove.focus();
  await page.keyboard.press("Enter");
  await page.locator("dialog[open]").getByRole("button", { name: "Delete original", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await read(page, originalKey)).toBeNull();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(card).toBeVisible();
  expect(await read(page, originalKey)).toBe(raw);
});

test("resets everything with damaged data and Undo brings the exact text back after a reload", async ({ page }) => {
  const now = new Date();
  const raw = damagedTrips(now);
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now, { title: "Keep this card" })]),
    [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: raw,
    [FOCUS_GOAL_STORAGE_KEY]: "{broken goal",
  });
  await page.goto("/settings");
  await expect(page.getByRole("region", { name: "Some saved data could not be read" })).toContainText("focus goal");
  await page.getByRole("button", { name: "Reset All", exact: true }).first().click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Some saved data is damaged. Undo puts it back exactly as it is now.");
  expect(await fitsWidth(page)).toBe(true);
  await dialog.getByRole("button").last().click();
  await expect.poll(() => read(page, damagedOriginalKey("shoppingTripArchive"))).toBeNull();
  await page.reload();
  await page.getByRole("button", { name: /^Undo/ }).first().click();
  await expect.poll(() => read(page, damagedOriginalKey("shoppingTripArchive"))).toBe(raw);
  expect(await read(page, damagedOriginalKey("focusGoalMinutes"))).toBe("{broken goal");
});

test("keeps readable cards when one saved card is damaged", async ({ page }) => {
  const now = new Date();
  const good = makeScenarioItem(now, { id: "good", title: "Readable card" });
  const raw = JSON.stringify({ version: 1, items: [good, { id: "bad" }], reset: emptyReset(now) });
  await seedRaw(page, { [STORAGE_KEY]: raw });
  await page.goto("/week");
  await expect(page.getByRole("region", { name: "Some saved data could not be read" })).toContainText("1 saved card could not be read. The other 1 is fine.");
  await expect.poll(() => read(page, DAMAGED_CARDS_STORAGE_KEY)).toBe(raw);
  await page.reload();
  expect(JSON.parse((await read(page, STORAGE_KEY))!).items.map((item: { id: string }) => item.id)).toContain("good");
  expect(await read(page, DAMAGED_CARDS_STORAGE_KEY)).toBe(raw);
  expect(await fitsWidth(page)).toBe(true);
});
