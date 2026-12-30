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

async function seedItemsAt(page: Page, items: ReturnType<typeof makeScenarioItem>[]): Promise<void> {
  const now = new Date();
  const storage = buildKeptUndoBaseStorage(now, items);
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_next_round_merge_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_next_round_merge_seeded", "1");
  }, storage);
}

test("card merge previews, refuses mixed units, folds cards, and undoes at 390px", async ({ page }) => {
  const now = new Date();
  await seedItemsAt(page, [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      unit: "L",
      quantity: 1,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk-2",
      title: "Milk",
      unit: "L",
      quantity: 2,
      repeatCycle: "weekly",
      expiresAt: addDays(now, 2).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk-cup",
      title: "Milk",
      unit: "cup",
      quantity: 1,
      expiresAt: addDays(now, 4).toISOString(),
    }),
  ]);
  await page.goto("/");
  await expect(page.getByText("Tidy duplicate cards", { exact: true })).toBeVisible();
  await expect(page.getByText("2 cards named “Milk”", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Preview merge for Milk" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Preview card merge" })).toBeVisible();
  await expect(dialog.getByText("Cards with different types or units are never merged.")).toBeVisible();
  await expect(dialog.getByText("3 L", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Merge 2 cards" }).click();
  const toast = toastCard(page, "Merged 2 cards into Milk");
  await expect(toast).toBeVisible();
  const afterMerge = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string; unit: string; quantity: number }>;
    };
    return (raw.items ?? [])
      .filter((item) => item.id.startsWith("milk"))
      .map((item) => `${item.id}:${item.unit}:${item.quantity}`)
      .sort();
  });
  expect(afterMerge).toEqual(["milk-cup:cup:1", "milk:L:3"]);
  await toast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("2 cards named “Milk”", { exact: true })).toBeVisible();
  const afterUndo = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string }>;
    };
    return (raw.items ?? []).map((item) => item.id).sort();
  });
  expect(afterUndo).toEqual(["milk", "milk-2", "milk-cup"]);
});

test("Safety Undo keeps Load Demo and Reset All copies, asks before replacing, and says 24 hours", async ({
  page,
}) => {
  const now = new Date();
  await seedItemsAt(page, [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      unit: "L",
      quantity: 1,
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ]);
  await page.goto("/");
  await expect(page.getByText("Milk", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "Demo", exact: true }).click();
  let dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Load demo mode?" })).toBeVisible();
  await expect(dialog.getByText(/safety copy of your current cards and sections is kept for 24 hours/)).toBeVisible();
  await dialog.getByRole("button", { name: "Load demo" }).click();
  await expect(toastCard(page, "Demo mode loaded")).toContainText("kept for 24 hours");
  await expect(page.getByText("Load Demo safety copy (1 card) is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo Load Demo" })).toBeVisible();

  // A second Load Demo asks before replacing the older safety copy.
  await page.getByRole("button", { name: "Demo", exact: true }).click();
  dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Load demo" }).click();
  dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Replace older safety copy?" })).toBeVisible();
  await expect(dialog.getByText(/Loading demo now replaces it with a new copy that lasts 24 hours\./)).toBeVisible();
  await dialog.getByRole("button", { name: "Keep older copy" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByText("Load Demo safety copy (1 card) is kept for Undo for 24 hours.")).toBeVisible();

  await page.getByRole("button", { name: "Undo Load Demo" }).click();
  await expect(page.getByText("Milk", { exact: true }).first()).toBeVisible();

  // Clear on the desktop sidebar keeps a Reset All safety copy and restores everything.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Clear all local data?" })).toBeVisible();
  await expect(dialog.getByText(/safety copy of your cards and sections is kept for 24 hours/)).toBeVisible();
  await dialog.getByRole("button", { name: "Clear everything" }).click();
  await expect(toastCard(page, "Local data cleared")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo Reset All" })).toBeVisible();
  await page.getByRole("button", { name: "Undo Reset All" }).click();
  await expect(page.getByText("Milk", { exact: true }).first()).toBeVisible();
});

test("Pantry use-it-up week plan assigns days, adds missing ingredients, survives reload, and undoes once at 390px", async ({
  page,
}) => {
  const now = new Date();
  await seedItemsAt(page, [
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      locationHint: "Cupboard",
      unit: "box",
      quantity: 1,
      expiresAt: addDays(now, 2).toISOString(),
    }),
  ]);
  await page.goto("/pantry");
  const planButton = page.getByRole("button", { name: "Plan use-it-up week" });
  await planButton.scrollIntoViewIfNeeded();
  await expect(planButton).toBeVisible();
  await planButton.click();
  await expect(toastCard(page, "Use-it-up week planned · 1 row")).toContainText("1 missing ingredient added");
  await expect(page.getByRole("heading", { name: "Use-it-up week plan" })).toBeVisible();
  await expect(page.getByText("Week at a glance")).toBeVisible();
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();

  // A second Plan tap does not replace the working Undo copy.
  await planButton.click();
  await expect(toastCard(page, "Could not plan the week")).toContainText("already up to date");
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();

  await page.reload();
  await expect(page.getByText("Week at a glance")).toBeVisible();
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo week plan" }).click();
  await expect(page.getByText("Week at a glance")).toHaveCount(0);
  await expect(page.getByText("No food expires in the next 7 days.")).toHaveCount(0);
});
