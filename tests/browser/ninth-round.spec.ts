import { expect, test, type Page } from "@playwright/test";
import { damagedOriginalKey } from "../../lib/damaged-data";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, serializePantryWeekPlan, weekPlanDayKeys, weekPlanStartKey } from "../../lib/pantry-week-plan";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "../../lib/shopping-trip-archive";
import { emptyReset, parseBackup, serializeBackup } from "../../lib/storage";
import { addDays } from "../../lib/dates";
import { buildWeekDigest, type WeekDigest } from "../../lib/week-digest";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, parseWeekDigestArchive, serializeWeekDigestArchive, type WeekDigestArchiveEntry } from "../../lib/week-digest-archive";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_ninth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_ninth_round_seeded", "1");
  }, storage);
}

const read = (page: Page, key: string) => page.evaluate((name) => window.localStorage.getItem(name), key);
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

function savedDigest(now: Date, weeksAgo: number, id: string, change: Partial<WeekDigest> = {}): WeekDigestArchiveEntry {
  const at = addDays(now, -7 * weeksAgo);
  return { id, savedAt: at.toISOString(), digest: { ...buildWeekDigest([], [], at), ...change } };
}

test("merges saved week digests, shows what fits, and Restore Undo brings the old ones back", async ({ page }) => {
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk", quantity: 2 });
  const deviceRaw = serializeWeekDigestArchive({ version: 1, entries: [savedDigest(now, 1, "one"), savedDigest(now, 3, "three"), savedDigest(now, 5, "five")] });
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [milk]), [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: deviceRaw });
  await page.goto("/week");
  const backup = serializeBackup({ items: [milk], reset: emptyReset(now) }, now, {
    weekDigestArchive: { version: 1, entries: [savedDigest(now, 2, "two"), savedDigest(now, 3, "three"), savedDigest(now, 4, "four")] },
  });
  await page.locator('#main-content input[type="file"]').setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  const dialog = page.locator("dialog[open]");
  const merge = dialog.getByRole("group", { name: "Saved week digests restore choice" }).getByRole("button", { name: "Merge" });
  await merge.focus();
  await page.keyboard.press("Enter");
  const result = dialog.getByRole("group", { name: "Digests after merge" });
  await expect(result).toContainText("4 of 5 digests fit.");
  await expect(result).toContainText("Will not be kept (1)");
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await read(page, WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(deviceRaw);
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await expect.poll(async () => parseWeekDigestArchive(await read(page, WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).entries.map((entry) => entry.id))
    .toEqual(["one", "two", "three", "four"]);
  await page.goto("/settings");
  await page.getByRole("button", { name: /Undo.*restore/i }).first().click();
  await expect.poll(() => read(page, WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(deviceRaw);
});

test("exports around a damaged trip archive and names what is missing", async ({ page }) => {
  const now = new Date();
  const trip = { id: "good", completedAt: now.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Soap"] };
  const damaged = JSON.stringify({ version: 1, entries: [trip, { ...trip, id: "bad", count: 7 }] });
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
    [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: damaged,
    [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: "not json",
  });
  await page.goto("/week");
  const main = page.locator("#main-content");
  const [download] = await Promise.all([page.waitForEvent("download"), main.getByRole("button", { name: "Export backup" }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk));
  const parsed = parseBackup(Buffer.concat(chunks).toString(), now);
  expect(parsed?.items).toHaveLength(1);
  expect(parsed?.shoppingTripArchive?.entries.map((entry) => entry.id)).toEqual(["good"]);
  expect(parsed?.weekDigestArchive).toBeNull();
  const missing = main.getByRole("group", { name: "Missing from the last backup" });
  await expect(missing).toContainText("1 saved shopping trip could not be read and is not in the file.");
  await expect(missing).toContainText("Saved week digests could not be read, so none are in the file.");
  await expect(page.getByText("Backup is missing some data")).toBeVisible();
  expect(await read(page, damagedOriginalKey("shoppingTripArchive"))).toBe(damaged);
  expect(await fitsWidth(page)).toBe(true);

  await page.evaluate((keys) => keys.forEach((key) => window.localStorage.removeItem(key)), [damagedOriginalKey("shoppingTripArchive"), damagedOriginalKey("weekDigestArchive")]);
  await main.getByRole("button", { name: "Export backup" }).click();
  await expect(missing).toHaveCount(0);
});

test("compares cooked rows with a saved digest and says when an older one has no count", async ({ page }) => {
  const now = new Date();
  const plan = (rows?: number): WeekDigest["weekPlan"] => ({
    days: [], missingIngredients: [], cookedCount: null, cookedDate: null, ...(rows === undefined ? {} : { cookedRowsThisWeek: rows }),
  });
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
    [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan({
      version: 1, startKey: weekPlanStartKey(now), days: { [weekPlanDayKeys(now)[0]!]: [] }, cookedLog: [{ at: new Date(now.getTime() - 1).toISOString(), rows: 5 }],
    }),
    [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: serializeWeekDigestArchive({
      version: 1, entries: [savedDigest(now, 1, "counted", { weekPlan: plan(2) }), savedDigest(now, 2, "older", { weekPlan: plan() })],
    }),
  });
  await page.goto("/week");
  await page.getByRole("button", { name: /digest/i }).first().click();
  const comparisons = page.locator("dialog[open] details").filter({ hasText: "Compare with current digest" });
  await comparisons.nth(0).locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(comparisons.nth(0)).toContainText("Cooked food rows: ↑ Up 3 · current 5 · saved 2");
  await comparisons.nth(1).locator("summary").click();
  await expect(comparisons.nth(1)).toContainText("Cannot compare. The saved digest has no weekly cooked count.");
  expect(await fitsWidth(page)).toBe(true);
});
