import { expect, test, type Page } from "@playwright/test";
import { STORAGE_KEY } from "../../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_eleventh_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_eleventh_round_seeded", "1");
  }, storage);
}

const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const cardTitles = (page: Page) => page.evaluate((key) => (JSON.parse(window.localStorage.getItem(key) ?? "{\"items\":[]}").items as { title: string }[]).map((item) => item.title), STORAGE_KEY);

test("adds rows back from a cut-off original file, then undoes it", async ({ page }) => {
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk" });
  const soup = makeScenarioItem(now, { id: "soup", title: "Soup" });
  const lost = makeScenarioItem(now, { id: "lost", title: "Lost" });
  await seedRaw(page, buildKeptUndoBaseStorage(now, [milk]));
  await page.goto("/week");
  const input = page.locator('#main-content input[type="file"][accept*=".txt"], main input[type="file"][accept*=".txt"]').first();
  await expect(page.getByRole("group", { name: "Daily copy" })).toContainText("has 1 card");
  const text = JSON.stringify({ version: 1, items: [milk, soup, lost] });
  await input.setInputFiles({ name: "daystack-original-cards-2027-01-02.txt", mimeType: "text/plain", buffer: Buffer.from(text.slice(0, -40)) });
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Add rows from this file?");
  await expect(dialog).toContainText("2 readable rows of saved cards found. 1 can be added. 1 is already here.");
  await expect(dialog.getByText("Added (1)")).toBeVisible();
  await expect(dialog.getByText("Removed", { exact: false }).filter({ hasText: /^Removed \(/ })).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
  await dialog.getByRole("button", { name: "Add rows" }).click();
  await expect.poll(() => cardTitles(page)).toEqual(["Milk", "Soup"]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => cardTitles(page)).toEqual(["Milk"]);

  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText("No readable rows were found in this one.", { exact: false })).toBeVisible();
});

test("offers the daily copy when the saved cards are gone, and restores it", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now, { id: "a", title: "First" }), makeScenarioItem(now, { id: "b", title: "Second" })]));
  await page.goto("/week");
  const panel = page.getByRole("group", { name: "Daily copy" });
  await expect(panel).toContainText("has 2 cards");

  await page.evaluate((key) => window.localStorage.removeItem(key), STORAGE_KEY);
  await page.goto("/");
  await expect(page.getByText("A daily copy of your data is ready")).toBeVisible();
  await page.getByRole("button", { name: "Open Week" }).click();
  await expect(panel).toContainText("this copy is not being replaced");
  for (const name of ["Review daily copy", "Start new copies"]) expect((await panel.getByRole("button", { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await fitsWidth(page)).toBe(true);

  await panel.getByRole("button", { name: "Review daily copy" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("The daily copy from");
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await expect.poll(() => cardTitles(page)).toEqual(["First", "Second"]);
  await expect(panel).not.toContainText("this copy is not being replaced");
});

test("Reset All deletes the daily copy", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  const panel = page.getByRole("group", { name: "Daily copy" });
  await expect(panel).toContainText("has 1 card");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Reset All", exact: true }).first().click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("The daily copy is deleted too.");
  await dialog.getByRole("button").last().click();
  await expect.poll(() => cardTitles(page)).toEqual([]);
  await page.goto("/week");
  await expect(panel).toContainText("There is none yet");
});

for (const width of [320, 360, 375, 390, 430]) {
  test(`keeps the header parts apart at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const header = page.locator("header").first();
    const boxes = await header.locator("a, button").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0).map(({ left, right }) => ({ left, right })));
    expect(boxes.length).toBeGreaterThanOrEqual(4);
    for (let index = 1; index < boxes.length; index += 1) expect(boxes[index]!.left - boxes[index - 1]!.right).toBeGreaterThanOrEqual(4);
    expect(boxes.at(-1)!.right).toBeLessThanOrEqual(width);
    expect(await header.getByRole("link", { name: "Daystack home" }).evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(await fitsWidth(page)).toBe(true);
  });
}
