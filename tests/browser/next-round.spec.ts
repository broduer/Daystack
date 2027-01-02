import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, endOfDay, formatShortDate, toDateInputValue } from "../../lib/dates";
import { buildPantryHistoryEntry, recordItemHistory } from "../../lib/item-history";
import { emptyRestockState } from "../../lib/pantry";
import { REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog } from "../../lib/review-log";
import { emptyShoppingState } from "../../lib/shopping";
import { emptyShoppingExtras } from "../../lib/shopping-extras";
import {
  normalizeShoppingOrder,
  serializeShoppingOrder,
  SHOPPING_ORDER_STORAGE_KEY,
} from "../../lib/shopping-order";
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

test("a shortcut pressed right after Escape reopens the palette and it stays open", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open commands" }).click();
  await expect(page.getByRole("heading", { name: "Commands", exact: true })).toBeVisible();

  // Press ? after the dialog closes but before the browser sends its late close event.
  await page.evaluate(() => {
    const dialog = document.querySelector("dialog[open]")!;
    new MutationObserver((_, observer) => {
      if (dialog.hasAttribute("open")) return;
      observer.disconnect();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true }));
      dialog.addEventListener("close", () => document.body.setAttribute("data-late-close", "seen"), { once: true });
    }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
  });
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveAttribute("data-late-close", "seen");
  await expect(page.getByRole("heading", { name: "Keyboard shortcuts", exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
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

async function storedIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string }>;
    };
    return (raw.items ?? []).map((item) => item.id);
  });
}

test("shop order saves sections, persists over reload, follows share and print, and undoes once at 390px", async ({
  page,
}) => {
  const now = new Date();
  await seedItemsAt(page, [
    makeScenarioItem(now, {
      id: "apple",
      title: "Apple",
      quantity: 0,
      lowStockThreshold: 1,
      unit: null,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      quantity: 0,
      lowStockThreshold: 1,
      unit: "L",
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ]);
  await page.goto("/pantry");
  const orderButton = page.getByRole("button", { name: "Shop order", exact: true });
  await orderButton.scrollIntoViewIfNeeded();
  await orderButton.click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Shop order and sections" })).toBeVisible();
  const sectionsToggle = dialog.getByLabel("Use sections on the shopping list");
  await expect(sectionsToggle).not.toBeChecked();
  await dialog.getByRole("button", { name: "Move Dairy up" }).click();
  await expect(sectionsToggle).toBeChecked();
  await dialog.getByLabel("Section for Apple").selectOption("bakery");
  await dialog.getByRole("button", { name: "Save shop order" }).click();
  await expect(toastCard(page, "Shop order saved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo shop order" })).toBeVisible();

  const sectionOrder = async () =>
    page.locator("[data-shopping-section]").evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-shopping-section")),
    );
  await expect.poll(sectionOrder).toEqual(["section-dairy", "section-bakery"]);
  expect(await storedIds(page)).toEqual(["apple", "milk"]);
  const storedOrder = await page.evaluate(() =>
    JSON.parse(window.localStorage.getItem("daystack:shopping-order:v1") ?? "{}"),
  );
  expect(storedOrder.enabled).toBe(true);
  expect(storedOrder.sections[0]).toBe("dairy");
  expect(storedOrder.assignments.apple).toBe("bakery");

  await page.getByRole("button", { name: "Share or print shopping list" }).click();
  const share = page.locator("dialog[open]");
  const shareText = await share.locator("#shopping-share-text").inputValue();
  expect(shareText.indexOf("Dairy")).toBeLessThan(shareText.indexOf("Bakery"));
  expect(shareText.indexOf("Milk")).toBeLessThan(shareText.indexOf("Apple"));
  const printHeadings = await share
    .locator("[data-print-shopping-list] h2")
    .allTextContents();
  expect(printHeadings).toEqual(["Dairy", "Bakery"]);
  await share.getByRole("button", { name: "Close", exact: true }).click();

  await page.reload();
  await expect.poll(sectionOrder).toEqual(["section-dairy", "section-bakery"]);
  expect(await storedIds(page)).toEqual(["apple", "milk"]);
  await expect(page.getByRole("button", { name: "Undo shop order" })).toBeVisible();
  await page.getByRole("button", { name: "Undo shop order" }).click();
  await expect(toastCard(page, "Shop order undone")).toBeVisible();
  await expect.poll(sectionOrder).toEqual(["group-low"]);
  expect(await storedIds(page)).toEqual(["apple", "milk"]);
});

test("item history restore brings back old stock and expiry, refuses overwrite, and undoes once at 390px", async ({
  page,
}) => {
  const now = new Date();
  const usedAt = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const deletedAt = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const milk = makeScenarioItem(now, {
    id: "milk",
    title: "Milk",
    quantity: 3,
    unit: "L",
    expiresAt: addDays(now, 8).toISOString(),
  });
  const soupBefore = makeScenarioItem(now, {
    id: "soup",
    title: "Soup",
    quantity: 2,
    unit: "can",
    expiresAt: addDays(now, 3).toISOString(),
  });
  const soupDone = { ...soupBefore, status: "done" as const, completedAt: usedAt, quantity: 0 };
  const yogurt = makeScenarioItem(now, {
    id: "yogurt",
    title: "Yogurt",
    quantity: 2,
    unit: "cup",
    expiresAt: addDays(now, 2).toISOString(),
  });
  const history = recordItemHistory([], [
    buildPantryHistoryEntry("used", soupBefore, soupDone, usedAt, "hist-soup-used"),
    buildPantryHistoryEntry("deleted", yogurt, null, deletedAt, "hist-yogurt-deleted"),
    buildPantryHistoryEntry(
      "deleted",
      { ...milk, quantity: 9, expiresAt: addDays(now, 30).toISOString() },
      null,
      deletedAt,
      "hist-milk-deleted",
    ),
  ]);
  await seedRaw(
    page,
    buildKeptUndoBaseStorage(
      now,
      [milk, soupDone],
      {
        itemHistory: history,
        restockState: emptyRestockState(),
        shoppingState: emptyShoppingState(),
        shoppingExtras: emptyShoppingExtras(),
      },
    ),
    "__daystack_next_history_seeded",
  );
  await page.goto("/pantry");
  await page.getByText("All item history", { exact: false }).click();
  await expect(page.getByRole("button", { name: "Restore Yogurt from item history" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore Soup from item history" })).toBeVisible();
  // Milk's deleted row cannot overwrite the active Milk row that came back since.
  await expect(page.getByRole("button", { name: "Restore Milk from item history" })).toHaveCount(0);

  await page.getByRole("button", { name: "Restore Yogurt from item history" }).click();
  await expect(toastCard(page, "Restored · Yogurt")).toContainText("Back in Pantry with 2 cup");
  await expect.poll(() => storedIds(page)).toEqual(["yogurt", "milk", "soup"]);
  const restored = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string; quantity: number; unit: string | null; expiresAt: string | null; completedAt: string | null; status: string }>;
    };
    const item = (raw.items ?? []).find((entry) => entry.id === "yogurt");
    return item ?? null;
  });
  expect(restored).toMatchObject({
    quantity: 2,
    unit: "cup",
    expiresAt: yogurt.expiresAt,
    status: "open",
    completedAt: null,
  });
  await expect(page.getByRole("button", { name: "Undo restore" })).toBeVisible();
  await page.getByRole("button", { name: "Undo restore" }).click();
  await expect(toastCard(page, "Item restore undone").filter({ hasText: "“Yogurt” is back" })).toBeVisible();
  await expect.poll(() => storedIds(page)).toEqual(["milk", "soup"]);

  await page.getByRole("button", { name: "Restore Soup from item history" }).click();
  await expect(toastCard(page, "Restored · Soup")).toBeVisible();
  const soup = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string; quantity: number; unit: string | null; expiresAt: string | null; completedAt: string | null; status: string }>;
    };
    return (raw.items ?? []).find((entry) => entry.id === "soup") ?? null;
  });
  expect(soup).toMatchObject({
    status: "open",
    quantity: 2,
    unit: "can",
    expiresAt: soupBefore.expiresAt,
    completedAt: null,
  });
  await toastCard(page, "Restored · Soup").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Item restore undone").filter({ hasText: "“Soup” is back" })).toBeVisible();
  const soupAfter = await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items?: Array<{ id: string; quantity: number; status: string; completedAt: string | null }>;
    };
    return (raw.items ?? []).find((entry) => entry.id === "soup") ?? null;
  });
  expect(soupAfter).toMatchObject({ status: "done", quantity: 0, completedAt: usedAt });
});

test("week digest shows local overdue, due, loops, savings, and move log, and prints offline at 390px", async ({
  page,
}) => {
  const now = new Date();
  const yesterday = addDays(now, -1);
  const items = [
    makeScenarioItem(now, {
      id: "overdue",
      title: "Overdue bill",
      category: "Money",
      dueAt: yesterday.toISOString(),
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "today",
      title: "Today call",
      dueAt: endOfDay(now).toISOString(),
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "soup",
      title: "Saved soup",
      status: "done",
      completedAt: now.toISOString(),
      expiresAt: addDays(now, 2).toISOString(),
      estimatedValue: 12.5,
      quantity: 0,
    }),
  ];
  const log = [
    {
      id: "move-1",
      movedAt: now.toISOString(),
      itemId: "overdue",
      itemTitle: "Overdue bill",
      fromDate: toDateInputValue(yesterday),
      toDate: toDateInputValue(now),
    },
  ];
  const storage = {
    ...buildKeptUndoBaseStorage(now, items),
    [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog(log),
  };
  await seedRaw(page, storage, "daystack-next-digest-seeded");
  await page.goto("/week");
  const openDigest = page.getByRole("button", { name: "Open week digest print sheet" });
  await expect(openDigest).toBeVisible();
  await page.evaluate(() => {
    const holder = window as Window & { __digestPrints?: number };
    holder.__digestPrints = 0;
    window.print = () => {
      holder.__digestPrints = (holder.__digestPrints ?? 0) + 1;
    };
  });

  // Open the sheet once while online so its code is loaded, as it is after one visit.
  await openDigest.click();
  await expect(page.locator("dialog[open]").getByRole("heading", { name: "Week digest print sheet" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  // Wait for hydration and link prefetch to settle before going offline.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(200);
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.context().setOffline(true);
  try {
    await openDigest.click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByRole("heading", { name: "Week digest print sheet" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Overdue (1)" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Due this week (1)" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Loops closed (1)" })).toBeVisible();
    await expect(dialog.getByText("$12.50 estimated food saved from waste.").first()).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Move log (1)" })).toBeVisible();
    await expect(dialog.getByText("Overdue bill").first()).toBeVisible();
    await expect(dialog.getByText("Today call").first()).toBeVisible();
    await expect(dialog.getByText("Saved soup").first()).toBeVisible();
    const sheet = dialog.locator("[data-print-week-digest]");
    await expect(sheet).toHaveAttribute("data-print-sheet", "true");
    await expect(sheet).toContainText("Daystack week digest");
    await expect(sheet).toContainText("Overdue (1)");
    await expect(sheet).toContainText("Move log (1)");
    await page.emulateMedia({ media: "print" });
    await expect(sheet).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    await expect(sheet).toBeHidden();
    await dialog.getByRole("button", { name: "Print digest" }).click();
    expect(await page.evaluate(() => (window as Window & { __digestPrints?: number }).__digestPrints)).toBe(1);
    expect(requests.filter((url) => url.startsWith("http"))).toEqual([]);
  } finally {
    await page.context().setOffline(false);
  }
});

test("week plan swaps meals and days, scales servings, copies to next week, and undoes each change at 390px", async ({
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
    makeScenarioItem(now, {
      id: "bread",
      title: "Bread",
      locationHint: "Cupboard",
      unit: "loaf",
      quantity: 1,
      expiresAt: addDays(now, 4).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "rice",
      title: "Rice",
      locationHint: "Cupboard",
      unit: "bag",
      quantity: 2,
      expiresAt: addDays(now, 20).toISOString(),
    }),
  ]);
  await page.goto("/pantry");
  const planButton = page.getByRole("button", { name: "Plan use-it-up week" });
  await planButton.scrollIntoViewIfNeeded();
  await planButton.click();
  await expect(toastCard(page, "Use-it-up week planned · 2 rows")).toContainText(
    "2 missing ingredients added to the shopping list.",
  );
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toBeVisible();
  await expect(page.getByText("Eggs · added", { exact: true })).toBeVisible();

  const dayWithRow = (id: string) =>
    page.locator("[data-week-plan-day]").filter({ has: page.locator(`[data-week-plan-row="${id}"]`) });
  const pastaLabel = await dayWithRow("pasta").getAttribute("aria-label");
  const breadLabel = await dayWithRow("bread").getAttribute("aria-label");
  if (!pastaLabel || !breadLabel) throw new Error("missing planned day labels");

  // More servings scales the missing ingredient on the card and in the shopping extra, then Undo restores it.
  const more = page.getByRole("button", { name: `More servings for ${pastaLabel}` });
  const moreBox = await more.boundingBox();
  expect(moreBox?.height).toBeGreaterThanOrEqual(44);
  await more.click();
  await expect(toastCard(page, `Servings set · 2 for ${pastaLabel}`)).toContainText(
    "1 ingredient updated on the shopping list",
  );
  await expect(dayWithRow("pasta")).toContainText("Needs Pasta sauce ×2");
  await expect(page.getByText("Pasta sauce ×2 · added", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Undo week plan" }).click();
  await expect(dayWithRow("pasta")).toContainText("Needs Pasta sauce");
  await expect(dayWithRow("pasta")).not.toContainText("×2");
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toBeVisible();

  // Swap the Pasta row for fresh Rice; the old extra leaves and the new one joins in one step.
  await page.getByRole("button", { name: `Swap Pasta on ${pastaLabel}` }).click();
  let dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Swap Pasta", exact: true })).toBeVisible();
  await dialog.getByLabel("Replace Pasta with").selectOption("rice");
  await dialog.getByRole("button", { name: "Swap item", exact: true }).click();
  await expect(toastCard(page, "Meal swapped · Pasta → Rice")).toContainText(
    "1 ingredient added to the shopping list. 1 ingredient removed from the shopping list.",
  );
  await expect(page.locator('[data-week-plan-row="rice"]')).toBeVisible();
  await expect(page.locator('[data-week-plan-row="pasta"]')).toHaveCount(0);
  await expect(page.getByText("Frozen vegetables · added", { exact: true })).toBeVisible();
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toHaveCount(0);
  await expect(dayWithRow("rice")).toContainText("Needs Frozen vegetables");
  await page.getByRole("button", { name: "Undo week plan" }).click();
  await expect(page.locator('[data-week-plan-row="pasta"]')).toBeVisible();
  await expect(page.locator('[data-week-plan-row="rice"]')).toHaveCount(0);
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toBeVisible();

  // Copy this week to next week, check the preview survives reload, then Undo once.
  await page.getByRole("button", { name: "Copy this week to next week" }).click();
  await expect(toastCard(page, "Week copied to next week")).toContainText(
    "2 rows and their servings are copied.",
  );
  await expect(page.locator("[data-week-plan-next]")).toContainText("Next week is copied");
  await expect(page.locator("[data-week-plan-next]")).toContainText("2 rows with servings");
  await page.reload();
  await expect(page.locator("[data-week-plan-next]")).toContainText("2 rows with servings");
  await page.locator("[data-week-plan-next]").scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();
  await page.getByRole("button", { name: "Undo week plan" }).click();
  await expect(page.locator("[data-week-plan-next]")).toHaveCount(0);
  await expect(page.locator('[data-week-plan-row="pasta"]')).toBeVisible();

  // Swap two planned days, then Undo brings both rows back to their old days.
  await page.getByRole("button", { name: `Swap ${pastaLabel} with another day` }).click();
  dialog = page.locator("dialog[open]");
  await expect(
    dialog.getByRole("heading", { name: `Swap ${pastaLabel} with another day`, exact: true }),
  ).toBeVisible();
  await dialog.getByLabel(`Swap ${pastaLabel} with`).selectOption({ label: breadLabel });
  await dialog.getByRole("button", { name: "Swap days", exact: true }).click();
  await expect(toastCard(page, "Days swapped")).toContainText(
    "traded their meals and servings",
  );
  await expect(dayWithRow("bread")).toHaveAttribute("aria-label", pastaLabel);
  await expect(dayWithRow("pasta")).toHaveAttribute("aria-label", breadLabel);
  await page.getByRole("button", { name: "Undo week plan" }).click();
  await expect(dayWithRow("pasta")).toHaveAttribute("aria-label", pastaLabel);
  await expect(dayWithRow("bread")).toHaveAttribute("aria-label", breadLabel);
});

test("recurring card shows last done and next due, skips this cycle by tap, and keeps one Undo copy at 390px", async ({
  page,
}) => {
  const now = new Date();
  const lastDoneAt = addDays(now, -7).toISOString();
  const dueAt = endOfDay(now).toISOString();
  await seedItemsAt(page, [
    makeScenarioItem(now, {
      id: "plants",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      dueAt,
      dueTime: "17:00",
      lastDoneAt,
    }),
  ]);
  await page.goto("/");
  const summary = page.locator("[data-repeat-summary]").filter({ hasText: "Last done:" }).first();
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toContainText(`Last done: ${formatShortDate(addDays(now, -7))}`);
  await expect(summary).toContainText("Next date:");

  const skip = page.getByRole("button", { name: "Skip this cycle for Water the plants" });
  await skip.scrollIntoViewIfNeeded();
  const box = await skip.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await skip.click();
  const skippedToast = toastCard(page, "Skipped this cycle");
  await expect(skippedToast).toContainText(`Last done: ${formatShortDate(addDays(now, -7))}`);
  await expect(skippedToast).toContainText("Next date:");
  await expect(page.getByRole("button", { name: "Undo repeat" })).toBeVisible();

  const storedItem = async () =>
    page.evaluate(() => {
      const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
        items?: Array<{ id: string; dueAt: string | null; lastDoneAt?: string }>;
      };
      return (raw.items ?? []).find((item) => item.id === "plants") ?? null;
    });
  const afterSkip = await storedItem();
  expect(toDateInputValue(new Date(afterSkip?.dueAt ?? ""))).toBe(
    toDateInputValue(addDays(now, 7)),
  );
  expect(afterSkip?.lastDoneAt).toBe(lastDoneAt);

  await skippedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Repeat change undone")).toBeVisible();
  const afterUndo = await storedItem();
  expect(afterUndo?.dueAt).toBe(dueAt);
  expect(afterUndo?.lastDoneAt).toBe(lastDoneAt);
  await expect(page.getByRole("button", { name: "Undo repeat" })).toHaveCount(0);
  await expect(summary).toContainText(`Last done: ${formatShortDate(addDays(now, -7))}`);
});

test("shopping list rows move up and down inside a section with one Undo copy at 390px", async ({
  page,
}) => {
  const now = new Date();
  const items = [
    makeScenarioItem(now, {
      id: "apple",
      title: "Apple",
      quantity: 0,
      lowStockThreshold: 1,
      unit: null,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "banana",
      title: "Banana",
      quantity: 0,
      lowStockThreshold: 1,
      unit: null,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      quantity: 0,
      lowStockThreshold: 1,
      unit: "L",
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ];
  const order = normalizeShoppingOrder({
    version: 1,
    enabled: true,
    sections: ["produce", "dairy", "frozen", "bakery", "pantry", "drinks", "household", "other"],
    assignments: { apple: "produce", banana: "produce" },
    rowOrder: { produce: ["apple", "banana"] },
  });
  await seedRaw(
    page,
    {
      ...buildKeptUndoBaseStorage(now, items),
      [SHOPPING_ORDER_STORAGE_KEY]: serializeShoppingOrder(order),
    },
    "daystack-next-row-order-seeded",
  );
  await page.goto("/pantry");
  const produceRows = page.locator(
    '[data-shopping-section="section-produce"] [data-shopping-row-key]',
  );
  const rowKeys = async () =>
    produceRows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-shopping-row-key")));
  await expect.poll(rowKeys).toEqual(["apple", "banana"]);
  const storedRowOrder = async () =>
    page.evaluate(() => {
      const order = JSON.parse(
        window.localStorage.getItem("daystack:shopping-order:v1") ?? "{}",
      ) as { rowOrder?: { produce?: string[] } };
      return order.rowOrder?.produce ?? [];
    });

  const moveUp = page.getByRole("button", { name: "Move Banana up" });
  await moveUp.scrollIntoViewIfNeeded();
  const box = await moveUp.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("button", { name: "Move Apple up" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move Banana down" })).toBeDisabled();
  await moveUp.click();
  const movedToast = toastCard(page, "Moved Banana up");
  await expect(movedToast).toContainText("Row order in Produce saved.");
  await expect(page.getByRole("button", { name: "Undo shop order" })).toBeVisible();
  await expect.poll(rowKeys).toEqual(["banana", "apple"]);
  expect(await storedRowOrder()).toEqual(["banana", "apple"]);

  await movedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Shop order undone")).toBeVisible();
  await expect.poll(rowKeys).toEqual(["apple", "banana"]);
  expect(await storedRowOrder()).toEqual(["apple", "banana"]);
});

test("week plan Cooked lowers Pantry stock, clears the day, and Undo restores it at 390px", async ({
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
    makeScenarioItem(now, {
      id: "bread",
      title: "Bread",
      locationHint: "Cupboard",
      unit: "loaf",
      quantity: 3,
      expiresAt: addDays(now, 2).toISOString(),
    }),
  ]);
  await page.goto("/pantry");
  const planButton = page.getByRole("button", { name: "Plan use-it-up week" });
  await planButton.scrollIntoViewIfNeeded();
  await planButton.click();
  await expect(toastCard(page, "Use-it-up week planned · 2 rows")).toBeVisible();

  const day = page.locator("[data-week-plan-day]").filter({ has: page.locator('[data-week-plan-row="pasta"]') });
  const label = await day.getAttribute("aria-label");
  if (!label) throw new Error("missing planned day label");
  await page.getByRole("button", { name: `More servings for ${label}` }).click();
  await expect(toastCard(page, `Servings set · 2 for ${label}`)).toBeVisible();

  const cook = page.getByRole("button", { name: `Mark ${label} cooked` });
  await cook.scrollIntoViewIfNeeded();
  const box = await cook.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await cook.click();
  const cookedToast = toastCard(page, `Cooked · ${label}`);
  await expect(cookedToast).toContainText("Lowered 2 rows by 2 servings.");
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();
  await expect(page.getByLabel("Quantity: 0 boxes")).toBeVisible();
  await expect(page.getByLabel("Quantity: 1 loaf")).toBeVisible();
  await expect(page.locator('[data-week-plan-row="pasta"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Mark ${label} cooked` })).toHaveCount(0);
  await expect(page.getByText("Pasta sauce · added", { exact: true })).toHaveCount(0);

  await cookedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Week plan undone")).toBeVisible();
  await expect(page.getByLabel("Quantity: 1 box")).toBeVisible();
  await expect(page.getByLabel("Quantity: 3 loaves")).toBeVisible();
  await expect(page.locator('[data-week-plan-row="pasta"]')).toBeVisible();
  await expect(page.getByText("Pasta sauce ×2 · added", { exact: true })).toBeVisible();
});
