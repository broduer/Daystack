import { expect, test, type Page } from "@playwright/test";
import { addDays } from "../../lib/dates";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, serializePantryWeekPlan, weekPlanDayKeys, weekPlanStartKey } from "../../lib/pantry-week-plan";
import { buildWeekDigest } from "../../lib/week-digest";
import {
  emptyWeekDigestArchive,
  saveWeekDigestToArchive,
  serializeWeekDigestArchive,
  WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
} from "../../lib/week-digest-archive";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_sixth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_sixth_round_seeded", "1");
  }, storage);
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

test("compares a saved digest and includes the live week plan in the preview, copy, and snapshot at 390px", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const previous = addDays(now, -7);
  const pasta = makeScenarioItem(now, {
    id: "pasta", title: "Pasta", category: "Food", quantity: 2,
    expiresAt: addDays(now, 2).toISOString(),
  });
  const overdue = makeScenarioItem(now, {
    id: "bill", title: "Overdue bill", category: "Money",
    dueAt: addDays(now, -1).toISOString(), expiresAt: null,
  });
  const soup = makeScenarioItem(now, {
    id: "soup", title: "Saved soup", status: "done", completedAt: now.toISOString(),
    expiresAt: addDays(now, 2).toISOString(), estimatedValue: 12.5, quantity: 0,
  });
  const oldSoup = makeScenarioItem(previous, {
    id: "old-soup", title: "Old soup", status: "done", completedAt: previous.toISOString(),
    expiresAt: addDays(previous, 2).toISOString(), estimatedValue: 20, quantity: 0,
  });
  const saved = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([oldSoup], [], previous), previous, "older").archive;
  const dayKey = weekPlanDayKeys(now)[2]!;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => { (window as Window & { __copiedDigest?: string }).__copiedDigest = text; } },
    });
  });
  await seedRaw(page, {
    ...buildKeptUndoBaseStorage(now, [pasta, overdue, soup]),
    [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan({
      version: 1, startKey: weekPlanStartKey(now), days: { [dayKey]: ["pasta"] }, servings: { [dayKey]: 2 },
    }),
    [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: serializeWeekDigestArchive(saved),
  });
  await page.goto("/week");
  await page.getByRole("button", { name: "Open week digest print sheet" }).click();
  const dialog = page.locator("dialog[open]");
  const plan = dialog.getByRole("region", { name: "Week plan summary" });
  await expect(plan).toContainText("Use-it-up Pasta · 2 servings");
  await expect(plan).toContainText("Missing ingredients: Pasta sauce ×2");
  await expect(plan).toContainText("Recorded cooked food rows this week: 0");
  await expect(dialog.locator("[data-print-week-digest]")).toContainText("Use-it-up Pasta · 2 servings");

  const older = dialog.locator('[data-week-digest-archive-entry="older"]');
  const compare = older.getByText("Compare with current digest", { exact: true });
  await compare.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await compare.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await compare.focus();
  await page.keyboard.press("Enter");
  const comparison = older.locator("details").filter({ hasText: "Compare with current digest" });
  await expect(comparison).toHaveAttribute("open", "");
  await expect(comparison).toContainText("Overdue: ↑ Up 1");
  await expect(comparison).toContainText("Food saved: ↓ Down $7.50");
  await expect(comparison).toContainText("Same");

  await dialog.getByRole("button", { name: "Copy as text" }).click();
  await expect(dialog.locator("[data-week-digest-status]")).toContainText("Digest copied");
  const copied = await page.evaluate(() => (window as Window & { __copiedDigest?: string }).__copiedDigest ?? "");
  expect(copied).toContain("Week plan (next 7 days)");
  expect(copied).toContain("Use-it-up Pasta · 2 servings");
  expect(copied).toContain("Missing ingredients: Pasta sauce ×2");
  expect(copied).toContain("Recorded cooked food rows this week: 0");

  await dialog.getByRole("button", { name: "Save digest" }).click();
  await expect(dialog.locator("[data-week-digest-status]")).toContainText("Digest saved");
  const archive = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? "{}"), WEEK_DIGEST_ARCHIVE_STORAGE_KEY);
  expect(archive.entries).toHaveLength(2);
  expect(archive.entries[0].digest.weekPlan).toMatchObject({
    days: [{ id: dayKey, detail: "Use-it-up Pasta · 2 servings" }],
    missingIngredients: ["Pasta sauce ×2"],
    cookedCount: null,
    cookedRowsThisWeek: 0,
  });
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("exports and restores saved digests, then Reset All Safety Undo restores the archive", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const item = makeScenarioItem(now, { id: "pasta", title: "Pasta", quantity: 2 });
  const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([item], [], now), now, "saved-digest").archive;
  const rawArchive = serializeWeekDigestArchive(archive);
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [item]), [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: rawArchive });
  await page.goto("/week");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#main-content").getByRole("button", { name: "Export backup" }).click(),
  ]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const backup = Buffer.concat(chunks);
  expect(JSON.parse(backup.toString()).weekDigestArchive).toEqual(archive);

  await page.evaluate((key) => window.localStorage.removeItem(key), WEEK_DIGEST_ARCHIVE_STORAGE_KEY);
  await page.reload();
  await page.locator('#main-content input[type="file"]').setInputFiles({ name: "daystack-backup.json", mimeType: "application/json", buffer: backup });
  const restore = page.locator("dialog[open]");
  await expect(restore.getByRole("group", { name: "Saved week digests restore choice" })).toBeVisible();
  await restore.getByRole("button", { name: "Restore backup" }).click();
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(rawArchive);
  expect(await noHorizontalOverflow(page)).toBe(true);

  // Reset All is available in the desktop sidebar; return to 390px to use Undo.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Clear everything" }).click();
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBeNull();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Undo Reset All" }).click();
  await expect.poll(() => page.evaluate((key) => window.localStorage.getItem(key), WEEK_DIGEST_ARCHIVE_STORAGE_KEY)).toBe(rawArchive);
  await page.goto("/week");
  await page.getByRole("button", { name: "Open week digest print sheet" }).click();
  await expect(page.locator('dialog[open] [data-week-digest-archive-entry="saved-digest"]')).toBeVisible();
  expect(await noHorizontalOverflow(page)).toBe(true);
});
