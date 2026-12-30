import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays } from "../../lib/dates";
import { KEPT_UNDO_KEYS } from "../../lib/kept-undo-keys";
import { STORAGE_KEY } from "../../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRound(page: Page, items: ReturnType<typeof makeScenarioItem>[]): Promise<void> {
  const storage = buildKeptUndoBaseStorage(new Date(), items);
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_tidy_round_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_tidy_round_seeded", "1");
  }, storage);
}

function toastCard(page: Page, title: string): Locator {
  return page.locator("[data-toast-announce]").filter({ hasText: title });
}

async function storedItems(page: Page): Promise<{ id: string; title: string; quantity: number; expiresAt: string | null }[]> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    return (JSON.parse(raw) as { items: { id: string; title: string; quantity: number; expiresAt: string | null }[] }).items;
  }, STORAGE_KEY);
}

test("duplicate Pantry rows show a preview, refuse mixed units, merge once, and undo split the rows back at 390px", async ({
  page,
}) => {
  const now = new Date();
  const earliest = addDays(now, 2).toISOString();
  const later = addDays(now, 7).toISOString();
  const items = [
    makeScenarioItem(now, { id: "milk", title: "Milk", unit: "L", quantity: 1, expiresAt: later }),
    makeScenarioItem(now, { id: "milk-2", title: "Milk", unit: "L", quantity: 2, expiresAt: earliest }),
    makeScenarioItem(now, { id: "bread-1", title: "Bread", unit: "loaf", quantity: 1, expiresAt: later }),
    makeScenarioItem(now, { id: "bread-2", title: "Bread", unit: "slice", quantity: 4, expiresAt: later }),
  ];
  await seedRound(page, items);
  await page.goto("/pantry");

  // Same-name rows with different units refuse to merge and offer no preview button.
  const breadGroup = page.getByRole("group", { name: "Duplicate group Bread" });
  await expect(breadGroup).toBeVisible();
  await expect(breadGroup.getByRole("note")).toHaveText("Items with different units cannot be merged.");
  await expect(page.getByRole("button", { name: "Preview merge for Bread" })).toHaveCount(0);

  // Preview lists both rows and the new stock before any write.
  await page.getByRole("button", { name: "Preview merge for Milk" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Preview Pantry merge" })).toBeVisible();
  const rows = dialog.getByRole("region", { name: "Rows to combine" });
  await expect(rows).toContainText("Kept row");
  await expect(rows).toContainText("1 L");
  await expect(rows).toContainText("2 L");
  await expect(dialog.getByLabel("Resulting stock")).toHaveText("3 L");
  await expect(dialog.getByRole("region", { name: "Merge result" })).toContainText("Earliest expiry");
  await expect(dialog.getByRole("region", { name: "Merge result" })).toContainText("History rows folded");
  expect((await storedItems(page)).filter((item) => item.title === "Milk")).toHaveLength(2);

  await dialog.getByRole("button", { name: "Merge 2 items" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toastCard(page, "Merged 2 items into Milk")).toBeVisible();
  await expect(page.getByLabel("Quantity: 3 L")).toBeVisible();
  await expect(page.getByRole("group", { name: "Duplicate group Milk" })).toHaveCount(0);
  const merged = (await storedItems(page)).filter((item) => item.title === "Milk");
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ id: "milk", quantity: 3, expiresAt: earliest });
  const keptCopy = await page.evaluate((key) => window.localStorage.getItem(key), KEPT_UNDO_KEYS.pantryMerge);
  expect(keptCopy).not.toBeNull();
  expect(JSON.parse(keptCopy!).title).toBe("Pantry merge (2 items)");

  // One counted Undo split restores the rows and their original stock.
  await toastCard(page, "Merged 2 items into Milk")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(toastCard(page, "Pantry merge undone")).toBeVisible();
  await expect(page.getByRole("group", { name: "Duplicate group Milk" })).toBeVisible();
  const restored = (await storedItems(page)).filter((item) => item.title === "Milk");
  expect(restored.map((item) => ({ id: item.id, quantity: item.quantity }))).toEqual([
    { id: "milk", quantity: 1 },
    { id: "milk-2", quantity: 2 },
  ]);
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), KEPT_UNDO_KEYS.pantryMerge),
  ).toBeNull();
});

test("command palette actions open Pantry tools and the share and print sheet works offline", async ({
  page,
  context,
}) => {
  const now = new Date();
  const items = [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      unit: "L",
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 2).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "bread-1",
      title: "Bread",
      unit: "loaf",
      quantity: 1,
      expiresAt: addDays(now, 7).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "bread-2",
      title: "Bread",
      unit: "loaf",
      quantity: 1,
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ];
  await seedRound(page, items);
  await page.goto("/pantry");

  // Add Pantry item runs the tap-equivalent form and clears the action query.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.getByLabel("Search commands").fill("Add Pantry item");
  const addCommand = page.locator("dialog[open]").getByRole("button", { name: /Add Pantry item/ });
  await expect(addCommand).toContainText("Run");
  await addCommand.click();
  await expect(page).toHaveURL(/\/pantry$/);
  await expect(page.getByRole("heading", { name: "Add a pantry item" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Start shopping trip enters trip mode.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.getByLabel("Search commands").fill("Start shopping trip");
  await page.locator("dialog[open]").getByRole("button", { name: /Start shopping trip/ }).click();
  await expect(page).toHaveURL(/\/pantry$/);
  await expect(page.getByRole("region", { name: "Shopping trip mode" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel shopping trip" }).click();
  await expect(page.getByRole("region", { name: "Shopping trip mode" })).toHaveCount(0);

  // Merge duplicate Pantry items scrolls to and focuses the preview control.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.getByLabel("Search commands").fill("Merge duplicate Pantry items");
  await page.locator("dialog[open]").getByRole("button", { name: /Merge duplicate Pantry items/ }).click();
  await expect(page).toHaveURL(/\/pantry$/);
  await expect(page.getByRole("button", { name: "Preview merge for Bread" })).toBeFocused();

  // The palette share command opens the same local sheet.
  await page.getByRole("button", { name: "Open commands" }).click();
  await page.getByLabel("Search commands").fill("Share or print shopping list");
  await page.locator("dialog[open]").getByRole("button", { name: /Share or print shopping list/ }).click();
  await expect(page).toHaveURL(/\/pantry$/);
  let dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Share or print shopping list" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).toHaveCount(0);

  // Offline share and print: the text comes from the local list only.
  await context.setOffline(true);
  await page.evaluate(() => {
    const holder = window as Window & { __shareFetches?: number };
    holder.__shareFetches = 0;
    const originalFetch = window.fetch;
    window.fetch = (...args) => {
      holder.__shareFetches = (holder.__shareFetches ?? 0) + 1;
      return originalFetch(...args);
    };
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  await page.getByRole("button", { name: "Share or print shopping list" }).click();
  dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Share or print shopping list" })).toBeVisible();
  await expect(dialog).toContainText("Plain text made on this device. Nothing is sent or fetched.");
  const shareText = await dialog.locator("#shopping-share-text").inputValue();
  expect(shareText).toContain("Daystack shopping list");
  expect(shareText).toContain("Milk");
  expect(shareText).not.toMatch(/https?:\/\//);
  expect(shareText).not.toContain("daystack.freebuff.site");
  expect(shareText).not.toContain("127.0.0.1");

  // Print uses one local print call and the print-only checklist media rule.
  await page.evaluate(() => {
    const holder = window as Window & { __printCalls?: number };
    holder.__printCalls = 0;
    window.print = () => {
      holder.__printCalls = (holder.__printCalls ?? 0) + 1;
    };
  });
  const sheet = dialog.locator("[data-print-shopping-list]");
  await expect(sheet).toContainText("Daystack shopping list");
  await expect(sheet).toContainText("Milk");
  await expect(sheet.locator("li").first()).toBeAttached();
  await page.emulateMedia({ media: "print" });
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate((node) => getComputedStyle(node).display)).toBe("block");
  await page.emulateMedia({ media: "screen" });
  await expect(sheet).toBeHidden();
  await dialog.getByRole("button", { name: "Print checklist" }).click();
  expect(await page.evaluate(() => (window as Window & { __printCalls?: number }).__printCalls)).toBe(1);

  expect(await page.evaluate(() => (window as Window & { __shareFetches?: number }).__shareFetches)).toBe(0);
  expect(requests.filter((url) => url.startsWith("http"))).toEqual([]);
  await context.setOffline(false);
});
