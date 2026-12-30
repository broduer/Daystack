import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays } from "../../lib/dates";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedPantry(page: Page): Promise<void> {
  const now = new Date();
  const items = [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      locationHint: "Fridge",
      unit: "L",
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      locationHint: "Cupboard",
      unit: "box",
      quantity: 2,
      lowStockThreshold: 1,
      expiresAt: addDays(now, 20).toISOString(),
    }),
  ];
  const storage = buildKeptUndoBaseStorage(now, items);
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_next_round_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_next_round_seeded", "1");
  }, storage);
}

function toastCard(page: Page, title: string): Locator {
  return page.locator("[data-toast-announce]").filter({ hasText: title });
}

test("manual shopping extras can be added, removed, undone, and ticked in a trip at 390px", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await seedPantry(page);
  await page.goto("/pantry");
  await expect(page.getByRole("button", { name: "Start shopping trip" })).toBeVisible();

  await page.locator("#shopping-extra-title").fill("Dish soap");
  await page.locator("#shopping-extra-quantity").fill("2");
  await page.locator("#shopping-extra-unit").fill("pack");
  await page
    .getByRole("form", { name: "Add a shopping extra" })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(toastCard(page, "Added extra · Dish soap")).toBeVisible();
  await expect(page.getByText("Added by you", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("×2 pack")).toBeVisible();

  // Remove, then use the counted Undo button on the toast.
  await page.getByRole("button", { name: "Remove extra Dish soap" }).click();
  await expect(toastCard(page, "Removed extra · Dish soap")).toBeVisible();
  await expect(page.getByText("×2 pack")).toHaveCount(0);
  await toastCard(page, "Removed extra · Dish soap")
    .getByRole("button", { name: "Undo", exact: true })
    .click();
  await expect(page.getByText("×2 pack")).toBeVisible();

  // Tick the extra in a trip; finishing clears it and trip Undo brings it back.
  await page.getByRole("button", { name: "Start shopping trip" }).click();
  await page.getByRole("checkbox", { name: "Tick Dish soap as bought" }).click();
  await page.getByRole("button", { name: "Add 1 ticked shopping row to Pantry" }).click();
  await expect(page.getByText("Shopping trip cleared 1 extra · 2 items total.")).toBeVisible();
  await expect(page.getByText("×2 pack")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo shopping trip" }).click();
  await expect(page.getByText("×2 pack")).toBeVisible();
});

test("bulk Pantry stock and expiry edits validate, apply, and undo with one counted copy at 390px", async ({
  page,
}) => {
  await seedPantry(page);
  await page.goto("/pantry");
  await expect(page.getByRole("checkbox", { name: "Select Milk" })).toBeVisible();

  await page.getByRole("checkbox", { name: "Select Milk" }).click();
  await page.getByRole("checkbox", { name: "Select Pasta" }).click();
  const bulk = page.getByRole("region", { name: "Bulk Pantry edit" });
  await expect(bulk).toBeVisible();
  await expect(bulk.getByText("Bulk edit 2 items", { exact: true })).toBeVisible();

  // Blank fields fail validation inline and in a toast, with no changes.
  await bulk.getByRole("button", { name: "Apply bulk edit" }).click();
  await expect(bulk.getByRole("alert")).toContainText("Enter a stock amount or expiry date.");
  await expect(toastCard(page, "Could not apply bulk edit")).toBeVisible();

  // Out-of-range stock also fails before any write.
  await page.locator("#bulk-stock").fill("1000");
  await bulk.getByRole("button", { name: "Apply bulk edit" }).click();
  await expect(bulk.getByRole("alert")).toContainText("Stock must be a number from 0 to 999.");
  await expect(page.getByLabel("Quantity: 1 L")).toBeVisible();

  await page.locator("#bulk-stock").fill("4");
  await page.locator("#bulk-expiry").fill("2027-01-10");
  await bulk.getByRole("button", { name: "Apply bulk edit" }).click();
  const applied = toastCard(page, "Bulk edit applied · 2 items");
  await expect(applied).toBeVisible();
  await expect(page.getByLabel("Quantity: 4 L")).toBeVisible();
  await expect(page.getByLabel("Quantity: 4 boxes")).toBeVisible();
  await expect(page.getByLabel("Quantity: 4 L")).toContainText("4 L");

  await applied.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Quantity: 1 L")).toBeVisible();
  await expect(page.getByLabel("Quantity: 2 boxes")).toBeVisible();
});

test("command palette opens by tap and shortcut, filters commands, and shows the small key list", async ({
  page,
}) => {
  await seedPantry(page);
  await page.goto("/");
  const openCommands = page.getByRole("button", { name: "Open commands" });
  await expect(openCommands).toBeVisible();

  // Tap open, search, and tap a command.
  await openCommands.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Commands", exact: true })).toBeVisible();
  await page.getByLabel("Search commands").fill("pantry");
  await expect(page.getByRole("button", { name: /Open Pantry/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Go to Today/ })).toHaveCount(0);
  await page.getByRole("button", { name: /Open Pantry/ }).click();
  await expect(page).toHaveURL(/\/pantry$/);

  // Shortcuts stay quiet while another dialog is open.
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page.getByRole("heading", { name: "Add a pantry item" })).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await page.keyboard.press("Control+k");
  await expect(page).toHaveURL(/\/pantry$/);
  await expect(page.getByRole("heading", { name: "Add a pantry item" })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Keyboard open, Escape close.
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("heading", { name: "Commands", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // ? shows the key list, and the button path opens it by tap too.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("?");
  await expect(page.getByRole("heading", { name: "Keyboard shortcuts", exact: true })).toBeVisible();
  await expect(page.getByText("Ctrl or ⌘ + K", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to commands" }).click();
  await expect(page.getByRole("heading", { name: "Commands", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByText("g then t / d / p / v / w / s", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // g then key navigation works outside fields and is ignored while typing.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page).toHaveURL(/\/search$/);
  const searchField = page.locator("input").first();
  if (await searchField.isVisible().catch(() => false)) {
    await searchField.focus();
    await page.keyboard.press("g");
    await page.keyboard.press("p");
    await expect(page).toHaveURL(/\/search$/);
  }
});
