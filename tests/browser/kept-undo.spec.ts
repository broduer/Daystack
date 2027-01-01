import { expect, test, type Page } from "@playwright/test";

type SeedItem = Record<string, unknown>;

const STORAGE_KEY = "daystack:v1";
const KEPT_KEYS = {
  cardEdit: "daystack:card-edit-undo:v1",
  repeat: "daystack:repeat-undo:v1",
  cardComplete: "daystack:card-complete-undo:v1",
  cardSplit: "daystack:card-split-undo:v1",
  cardSnooze: "daystack:card-snooze-undo:v1",
  pantryAdd: "daystack:pantry-add-undo:v1",
  restock: "daystack:restock-undo:v1",
  bulkCards: "daystack:bulk-card-undo:v1",
  reviewBulkMove: "daystack:review-bulk-move-undo:v1",
};

function makeItem(overrides: SeedItem = {}): SeedItem {
  return {
    id: "task",
    title: "Task",
    category: "Home",
    nextAction: "Do the next small step.",
    dueAt: new Date().toISOString(),
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date().toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    estimatedValue: null,
    firstStepOf: null,
    ...overrides,
  };
}

async function seed(page: Page, items: SeedItem[]) {
  await page.addInitScript(
    ({ storageKey, seededItems }) => {
      if (window.localStorage.getItem("__daystack_e2e_seeded") === "1") return;
      window.localStorage.clear();
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          version: 1,
          items: seededItems,
          reset: { weekKey: "2026-12-21", done: [] },
        }),
      );
      window.localStorage.setItem("__daystack_e2e_seeded", "1");
    },
    { storageKey: STORAGE_KEY, seededItems: items },
  );
}

async function storedTitle(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as { title?: string }).title ?? null;
    } catch {
      return null;
    }
  }, key);
}

async function storedKey(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key);
}

async function waitForTitles(page: Page, titles: string[]) {
  for (const title of titles) {
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
}

async function pickSearchBulk(page: Page, titles: string[], action: "Close" | "Snooze") {
  const selectButton = page.getByRole("button", { name: "Select cards" });
  if (await selectButton.isVisible().catch(() => false)) {
    await selectButton.click();
  }
  for (const title of titles) {
    await page.getByRole("checkbox", { name: `Select ${title}` }).click();
  }
  await page
    .getByRole("toolbar", { name: "Bulk actions" })
    .getByRole("button", { name: action, exact: true })
    .click();
}

async function storedBulk(page: Page, key: string): Promise<{
  title: string;
  kind: string;
  count: number;
  ids: string[];
} | null> {
  return page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      title: string;
      payload: {
        kind: string;
        entries: Array<{
          id?: string;
          after?: { id: string };
          completedItem?: { id: string };
        }>;
      };
    };
    return {
      title: parsed.title,
      kind: parsed.payload.kind,
      count: parsed.payload.entries.length,
      ids: parsed.payload.entries.map(
        (entry) => entry.id ?? entry.after?.id ?? entry.completedItem?.id ?? "",
      ),
    };
  }, key);
}

async function storedItems(page: Page): Promise<
  Array<{ id: string; title: string; status: string; dueAt: string | null }>
> {
  return page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    return (
      JSON.parse(raw) as {
        items: Array<{ id: string; title: string; status: string; dueAt: string | null }>;
      }
    ).items.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      dueAt: item.dueAt,
    }));
  }, STORAGE_KEY);
}

test("kept Undo for card edit and repeat changes survives reload at 390px", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await seed(page, [
    makeItem({ id: "edit", title: "Edit me", nextAction: "Do the edit." }),
    makeItem({
      id: "repeat",
      title: "Repeat me",
      nextAction: "Do the repeat.",
      repeatCycle: "weekly",
    }),
  ]);
  await page.goto("/");
  await waitForTitles(page, ["Edit me", "Repeat me"]);

  // Card edit shows the kept notice and restores after a reload.
  await page.getByRole("button", { name: "Edit Edit me" }).click();
  await page.getByLabel("Title").fill("Edited task");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Edited task", exact: true })).toBeVisible();
  await expect(
    page.getByText("Card edit to “Edited task” is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await storedTitle(page, KEPT_KEYS.cardEdit)).toBe("Edited task");

  await page.reload();
  await expect(page.getByRole("heading", { name: "Edited task", exact: true })).toBeVisible();
  await expect(
    page.getByText("Card edit to “Edited task” is kept for Undo for 24 hours."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit me", exact: true })).toBeVisible();
  await expect(page.getByText("Card edit to “Edited task”")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).toBeNull();

  // Repeat pause shows its kept notice and restores after a reload.
  const repeatButton = page.getByRole("button", { name: "Repeat options for Repeat me" });
  await repeatButton.scrollIntoViewIfNeeded();
  // Let the scroll event settle: the menu closes on viewport scroll by design.
  await page.waitForTimeout(150);
  await repeatButton.click();
  await page.getByRole("menuitem", { name: "Pause repeat" }).click();
  await expect(page.getByText("Repeat change for “Repeat me” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByText(/Paused by you/).first()).toBeVisible();
  expect(await storedTitle(page, KEPT_KEYS.repeat)).toBe("Repeat me");

  await page.reload();
  await expect(page.getByText("Repeat change for “Repeat me” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByText(/Paused by you/).first()).toBeVisible();
  await page.getByRole("button", { name: "Undo repeat" }).click();
  await expect(page.getByText(/Paused by you/)).toHaveCount(0);
  await expect(page.getByText("Repeat change for “Repeat me”")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.repeat)).toBeNull();
});

test("split and complete kept Undo survives reload; an older toast refuses and leaves the newer copy", async ({
  page,
}) => {
  await seed(page, [
    makeItem({ id: "split-one", title: "Split one", effortMins: 10 }),
    makeItem({ id: "split-two", title: "Split two", effortMins: 10 }),
    makeItem({ id: "complete", title: "Complete me" }),
  ]);
  await page.goto("/");
  await waitForTitles(page, ["Split one", "Split two", "Complete me"]);

  // Split two cards, then press the older split toast Undo.
  await page.getByRole("button", { name: "Split Split one into a 2-minute first step" }).click();
  await expect(page.getByRole("heading", { name: "Start: Split one", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Split Split two into a 2-minute first step" }).click();
  await expect(page.getByRole("heading", { name: "Start: Split two", exact: true })).toBeVisible();
  expect(await storedTitle(page, KEPT_KEYS.cardSplit)).toBe("Split two");

  const splitToasts = page
    .getByRole("status")
    .filter({ hasText: "Split into a 2-minute start" });
  await expect(splitToasts).toHaveCount(2);
  await splitToasts.first().getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Could not undo split")).toBeVisible();
  await expect(page.getByText("A newer change replaced this copy. Nothing changed.")).toBeVisible();
  // The newer Split two copy is still in place and still visible in its notice.
  expect(await storedTitle(page, KEPT_KEYS.cardSplit)).toBe("Split two");
  await expect(page.getByText("Split “Split two” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Start: Split two", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Start: Split one", exact: true })).toBeVisible();

  // The notice Undo restores Split two and leaves Split one split.
  await page.getByRole("button", { name: "Undo split" }).click();
  await expect(page.getByRole("heading", { name: "Start: Split two", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Start: Split one", exact: true })).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardSplit)).toBeNull();

  // Completing a card keeps Undo across a reload.
  await page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Complete me", exact: true }) })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expect(page.getByText("Completed “Complete me” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Complete me", exact: true })).toHaveCount(0);
  expect(await storedTitle(page, KEPT_KEYS.cardComplete)).toBe("Complete me");

  await page.reload();
  await expect(page.getByText("Completed “Complete me” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Complete me", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo complete" }).click();
  await expect(page.getByRole("heading", { name: "Complete me", exact: true })).toBeVisible();
  await expect(page.getByText("Completed “Complete me”")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.cardComplete)).toBeNull();
});

test("Add to Pantry kept Undo survives reload, appears in Recovery, and is pruned by a stock change", async ({
  page,
}) => {
  await seed(page, [
    makeItem({
      id: "pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      dueAt: null,
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
    }),
  ]);
  await page.goto("/pantry");
  const pantryRegion = page.getByRole("region", { name: "In the pantry" });
  await expect(pantryRegion.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Got it for Pasta" }).click();
  await page.getByRole("button", { name: "Add Pasta to Pantry" }).click();
  await expect(page.getByText("Add to Pantry for “Pasta” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByLabel("Quantity: 3 boxes")).toBeVisible();
  expect(await storedTitle(page, KEPT_KEYS.pantryAdd)).toBe("Pasta");

  await page.reload();
  await expect(page.getByText("Add to Pantry for “Pasta” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByLabel("Quantity: 3 boxes")).toBeVisible();

  // Recovery lists the active copy with what it restores and time left.
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Kept Undo copies." })).toBeVisible();
  await expect(page.getByText("Pantry add", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "Restores Pantry stock and shopping row for “Pasta” from before Add to Pantry.",
    ),
  ).toBeVisible();
  await expect(page.locator("li", { hasText: "Pantry add" }).getByText(/left$/)).toBeVisible();

  // A stock change on Pasta prunes the Add to Pantry copy before Recovery lists it again.
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Increase Pasta quantity" }).click();
  await expect(page.getByLabel("Quantity: 4 boxes")).toBeVisible();
  await expect(page.getByText("Add to Pantry for “Pasta”")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.pantryAdd)).toBeNull();

  await page.goto("/settings");
  await expect(page.getByText("Pantry add", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No kept Undo copies are active.")).toBeVisible();
});

test("Recovery card clears one kept copy and hides an expired copy after reload", async ({ page }) => {
  await seed(page, [
    makeItem({ id: "clear", title: "Clear me" }),
    makeItem({ id: "expire", title: "Expire me" }),
  ]);
  await page.goto("/");
  await waitForTitles(page, ["Clear me", "Expire me"]);

  // Make a card edit copy and a split copy.
  await page.getByRole("button", { name: "Edit Clear me" }).click();
  await page.getByLabel("Title").fill("Clear me edited");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Clear me edited", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Split Expire me into a 2-minute first step" }).click();
  await expect(page.getByRole("heading", { name: "Start: Expire me", exact: true })).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).not.toBeNull();
  expect(await storedKey(page, KEPT_KEYS.cardSplit)).not.toBeNull();

  await page.goto("/settings");
  await expect(page.getByText("Card edit", { exact: true })).toBeVisible();
  await expect(page.getByText("Split card", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Restores Card details for “Clear me edited” from before the edit."),
  ).toBeVisible();
  await expect(
    page.getByText("Restores Card “Expire me” and its 2-minute first step."),
  ).toBeVisible();

  // Clear removes just the card edit copy.
  await page.getByRole("button", { name: "Clear kept Undo: Card edit" }).click();
  await expect(page.getByText("Card edit", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Split card", { exact: true })).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).toBeNull();
  expect(await storedKey(page, KEPT_KEYS.cardSplit)).not.toBeNull();

  // Age the split copy past 24 hours, reload, and check it is gone from notice and Recovery.
  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error("missing split copy");
    const parsed = JSON.parse(raw) as { savedAt: string };
    parsed.savedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    window.localStorage.setItem(key, JSON.stringify(parsed));
  }, KEPT_KEYS.cardSplit);
  await page.reload();
  await expect(page.getByText("Split card", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No kept Undo copies are active.")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardSplit)).toBeNull();

  await page.goto("/");
  await expect(page.getByText("Split “Expire me”")).toHaveCount(0);
  await expect(page.getByText("Card edit to “Clear me edited”")).toHaveCount(0);

  // A copy that expires while Settings is open disappears at its boundary,
  // before the 15-second refresh tick.
  await page.getByRole("button", { name: "Edit Clear me edited" }).click();
  await page.getByLabel("Title").fill("Live expire");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Live expire", exact: true })).toBeVisible();
  await page.goto("/settings");
  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error("missing edit copy");
    const parsed = JSON.parse(raw) as { savedAt: string };
    parsed.savedAt = new Date(Date.now() - 24 * 60 * 60 * 1000 + 6000).toISOString();
    window.localStorage.setItem(key, JSON.stringify(parsed));
  }, KEPT_KEYS.cardEdit);
  await page.reload();
  await expect(page.getByText("Card edit", { exact: true })).toBeVisible();
  await expect(page.getByText("Card edit", { exact: true })).toHaveCount(0, { timeout: 12_000 });
  await expect(page.getByText("No kept Undo copies are active.")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).toBeNull();
  await page.goto("/");
  await expect(page.getByText("Card edit to “Live expire”")).toHaveCount(0);
});

test("bulk close and snooze keep one multi-card Undo for the toast, reload, and Recovery", async ({
  page,
}) => {
  await seed(page, [
    makeItem({ id: "bulk-a", title: "Bulk A" }),
    makeItem({ id: "bulk-b", title: "Bulk B" }),
    makeItem({ id: "bulk-c", title: "Bulk C" }),
    makeItem({ id: "bulk-d", title: "Bulk D" }),
  ]);
  await page.goto("/search");
  await waitForTitles(page, ["Bulk A", "Bulk B", "Bulk C", "Bulk D"]);

  const readStatuses = () =>
    page.evaluate((storageKey) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return [];
      return (JSON.parse(raw) as { items: Array<{ id: string; status: string }> }).items
        .map((item) => `${item.id}:${item.status}`)
        .sort();
    }, STORAGE_KEY);
  const readBulk = () =>
    page.evaluate((storageKey) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        title: string;
        payload: { kind: string; entries: unknown[] };
      };
      return {
        title: parsed.title,
        kind: parsed.payload.kind,
        count: parsed.payload.entries.length,
      };
    }, KEPT_KEYS.bulkCards);

  const pickForBulk = async (titles: string[], action: "Close" | "Snooze") => {
    const selectButton = page.getByRole("button", { name: "Select cards" });
    if (await selectButton.isVisible().catch(() => false)) {
      await selectButton.click();
    }
    for (const title of titles) {
      await page.getByRole("checkbox", { name: `Select ${title}` }).click();
    }
    await page
      .getByRole("toolbar", { name: "Bulk actions" })
      .getByRole("button", { name: action, exact: true })
      .click();
  };

  // Bulk close saves one kept copy with two cards and a count in the notice.
  await pickForBulk(["Bulk A", "Bulk B"], "Close");
  await expect(page.getByText("Closed 2 cards")).toBeVisible();
  await expect(
    page.getByText("Bulk change (2 closed cards) is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await readBulk()).toEqual({ title: "2 closed cards", kind: "close", count: 2 });
  // Bulk close must not write a partial single-card complete copy.
  expect(await storedKey(page, KEPT_KEYS.cardComplete)).toBeNull();
  expect(await readStatuses()).toEqual([
    "bulk-a:done",
    "bulk-b:done",
    "bulk-c:open",
    "bulk-d:open",
  ]);

  // Undo from the toast reopens both closed cards and clears the copy.
  await page
    .getByRole("status")
    .filter({ hasText: "Closed 2 cards" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  await expect.poll(readStatuses).toEqual([
    "bulk-a:open",
    "bulk-b:open",
    "bulk-c:open",
    "bulk-d:open",
  ]);
  expect(await storedKey(page, KEPT_KEYS.bulkCards)).toBeNull();
  await expect(page.getByText("Bulk change (2 closed cards)")).toHaveCount(0);

  // Close both again, reload, and Undo from Recovery.
  await pickForBulk(["Bulk A", "Bulk B"], "Close");
  await expect(page.getByText("Closed 2 cards")).toBeVisible();
  expect(await readBulk()).toEqual({ title: "2 closed cards", kind: "close", count: 2 });
  await page.reload();
  await expect(
    page.getByText("Bulk change (2 closed cards) is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await readBulk()).toEqual({ title: "2 closed cards", kind: "close", count: 2 });
  await page.goto("/settings");
  await expect(page.getByText("Bulk close (2 cards)", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Restores 2 closed cards and their repeat copies."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo kept copy: Bulk close (2 cards)" }).click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.bulkCards)).toBeNull();
  await page.goto("/search");
  await waitForTitles(page, ["Bulk A", "Bulk B"]);
  expect(await readStatuses()).toEqual([
    "bulk-a:open",
    "bulk-b:open",
    "bulk-c:open",
    "bulk-d:open",
  ]);

  // Bulk snooze saves one kept copy with two cards and Undo from the toast wakes both.
  await pickForBulk(["Bulk C", "Bulk D"], "Snooze");
  await expect(page.getByText("Snoozed 2 cards")).toBeVisible();
  await expect(
    page.getByText("Bulk change (2 snoozed cards) is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await readBulk()).toEqual({ title: "2 snoozed cards", kind: "snooze", count: 2 });
  expect(await storedKey(page, KEPT_KEYS.cardComplete)).toBeNull();
  expect(await readStatuses()).toEqual([
    "bulk-a:open",
    "bulk-b:open",
    "bulk-c:snoozed",
    "bulk-d:snoozed",
  ]);
  await page
    .getByRole("status")
    .filter({ hasText: "Snoozed 2 cards" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  await expect.poll(readStatuses).toEqual([
    "bulk-a:open",
    "bulk-b:open",
    "bulk-c:open",
    "bulk-d:open",
  ]);
  expect(await storedKey(page, KEPT_KEYS.bulkCards)).toBeNull();
  await expect(page.getByText("Bulk change (2 snoozed cards)")).toHaveCount(0);
});

test("a change in another tab prunes card and stock kept copies in this tab through the storage event", async ({
  context,
}) => {
  const tabA = await context.newPage();
  await seed(tabA, [
    makeItem({ id: "cross-card", title: "Cross card" }),
    makeItem({
      id: "cross-pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      dueAt: null,
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
    }),
  ]);
  await tabA.goto("/");
  await waitForTitles(tabA, ["Cross card"]);

  // Tab A makes a card edit kept copy.
  await tabA.getByRole("button", { name: "Edit Cross card" }).click();
  await tabA.getByLabel("Title").fill("Cross card edited");
  await tabA.getByRole("button", { name: "Save changes" }).click();
  await expect(tabA.getByRole("heading", { name: "Cross card edited", exact: true })).toBeVisible();
  await expect(
    tabA.getByText("Card edit to “Cross card edited” is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await storedKey(tabA, KEPT_KEYS.cardEdit)).not.toBeNull();

  // Tab B opens the shared state and completes the same card.
  const tabB = await context.newPage();
  await tabB.goto("/");
  await expect(tabB.getByRole("heading", { name: "Cross card edited", exact: true })).toBeVisible();
  await tabB
    .locator("article")
    .filter({ has: tabB.getByRole("heading", { name: "Cross card edited", exact: true }) })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expect(tabB.getByRole("heading", { name: "Cross card edited", exact: true })).toHaveCount(0);

  // Tab A follows the storage event and prunes its now-stale card edit copy.
  await expect(tabA.getByRole("heading", { name: "Cross card edited", exact: true })).toHaveCount(0);
  await expect(tabA.getByText("Card edit to “Cross card edited”")).toHaveCount(0);
  await expect.poll(() => storedKey(tabA, KEPT_KEYS.cardEdit)).toBeNull();

  // Tab A makes an Add to Pantry kept copy for Pasta.
  await tabA.goto("/pantry");
  const tabAPantry = tabA.getByRole("region", { name: "In the pantry" });
  await expect(tabAPantry.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await tabA.getByRole("button", { name: "Got it for Pasta" }).click();
  await tabA.getByRole("button", { name: "Add Pasta to Pantry" }).click();
  await expect(tabA.getByText("Add to Pantry for “Pasta” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(tabA.getByLabel("Quantity: 3 boxes")).toBeVisible();
  expect(await storedKey(tabA, KEPT_KEYS.pantryAdd)).not.toBeNull();

  // Tab B changes Pasta stock; Tab A follows the storage event and prunes the copy.
  await tabB.goto("/pantry");
  const tabBPantry = tabB.getByRole("region", { name: "In the pantry" });
  await expect(tabBPantry.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await expect(tabB.getByLabel("Quantity: 3 boxes")).toBeVisible();
  await tabB.getByRole("button", { name: "Increase Pasta quantity" }).click();
  await expect(tabB.getByLabel("Quantity: 4 boxes")).toBeVisible();
  await expect(tabA.getByLabel("Quantity: 4 boxes")).toBeVisible();
  await expect(tabA.getByText("Add to Pantry for “Pasta”")).toHaveCount(0);
  await expect.poll(() => storedKey(tabA, KEPT_KEYS.pantryAdd)).toBeNull();
});

test("partial bulk prune shrinks the snooze count in storage and the notice after one card is edited by hand", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await seed(page, [
    makeItem({ id: "bulk-a", title: "Bulk A" }),
    makeItem({ id: "bulk-b", title: "Bulk B" }),
    makeItem({ id: "bulk-c", title: "Bulk C" }),
  ]);
  await page.goto("/search");
  await waitForTitles(page, ["Bulk A", "Bulk B", "Bulk C"]);

  await pickSearchBulk(page, ["Bulk A", "Bulk B"], "Snooze");
  await expect(page.getByText("Bulk change (2 snoozed cards) is kept for Undo for 24 hours.")).toBeVisible();
  expect(await storedBulk(page, KEPT_KEYS.bulkCards)).toEqual({
    title: "2 snoozed cards",
    kind: "snooze",
    count: 2,
    ids: ["bulk-a", "bulk-b"],
  });

  // Edit the snoozed Bulk A by hand through its Search result card.
  await page.getByRole("button", { name: "Edit Bulk A" }).click();
  await page.getByLabel("Title").fill("Bulk A edited");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Bulk A edited", exact: true })).toBeVisible();

  // The copy keeps only Bulk B and its stored and visible count shrink to one.
  await expect(page.getByText("Bulk change (1 snoozed card) is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByText("Bulk change (2 snoozed cards)")).toHaveCount(0);
  expect(await storedBulk(page, KEPT_KEYS.bulkCards)).toEqual({
    title: "1 snoozed card",
    kind: "snooze",
    count: 1,
    ids: ["bulk-b"],
  });
  expect(
    (await storedItems(page))
      .map((item) => `${item.id}:${item.status}:${item.title}`)
      .sort(),
  ).toEqual([
    "bulk-a:snoozed:Bulk A edited",
    "bulk-b:snoozed:Bulk B",
    "bulk-c:open:Bulk C",
  ]);
});

test("bulk Undo after one closed card is edited by hand restores only the untouched card", async ({
  page,
}) => {
  await seed(page, [
    makeItem({ id: "bulk-a", title: "Bulk A" }),
    makeItem({ id: "bulk-b", title: "Bulk B" }),
    makeItem({ id: "bulk-c", title: "Bulk C" }),
  ]);
  await page.goto("/search");
  await waitForTitles(page, ["Bulk A", "Bulk B", "Bulk C"]);

  await pickSearchBulk(page, ["Bulk A", "Bulk B"], "Close");
  await expect(page.getByText("Bulk change (2 closed cards) is kept for Undo for 24 hours.")).toBeVisible();
  expect(await storedBulk(page, KEPT_KEYS.bulkCards)).toEqual({
    title: "2 closed cards",
    kind: "close",
    count: 2,
    ids: ["bulk-a", "bulk-b"],
  });

  // Change the closed Bulk A by hand; the copy now holds only Bulk B.
  await page.getByRole("button", { name: "Edit Bulk A" }).click();
  await page.getByLabel("Title").fill("Bulk A edited");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Bulk A edited", exact: true })).toBeVisible();
  await expect(page.getByText("Bulk change (1 closed card) is kept for Undo for 24 hours.")).toBeVisible();
  expect(await storedBulk(page, KEPT_KEYS.bulkCards)).toEqual({
    title: "1 closed card",
    kind: "close",
    count: 1,
    ids: ["bulk-b"],
  });

  // Undo restores Bulk B only. The hand-edited Bulk A stays closed with its new title.
  await page.getByRole("button", { name: "Undo bulk change" }).click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  await expect(page.getByText("Bulk change (1 closed card)")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.bulkCards)).toBeNull();
  await expect
    .poll(async () =>
      (await storedItems(page))
        .map((item) => `${item.id}:${item.status}:${item.title}`)
        .sort(),
    )
    .toEqual([
      "bulk-a:done:Bulk A edited",
      "bulk-b:open:Bulk B",
      "bulk-c:open:Bulk C",
    ]);
});

test("Week review bulk move keeps one Undo copy for the toast, reload, Recovery, and expiry", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const oldA = new Date(now - 2 * day).toISOString();
  const oldB = new Date(now - 3 * day).toISOString();
  const oldC = new Date(now - 4 * day).toISOString();
  await seed(page, [
    makeItem({ id: "over-a", title: "Overdue A", dueAt: oldA }),
    makeItem({ id: "over-b", title: "Overdue B", dueAt: oldB }),
    makeItem({ id: "over-c", title: "Overdue C", dueAt: oldC }),
  ]);
  await page.goto("/week");
  await expect(page.getByRole("checkbox", { name: "Select Overdue A" })).toBeVisible();

  const moveDates = async () => {
    const items = await storedItems(page);
    return Object.fromEntries(items.map((item) => [item.id, item.dueAt]));
  };
  const storedReviewCopy = () =>
    page.evaluate((storageKey) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        title: string;
        payload: { entries: Array<{ id: string }> };
      };
      return {
        title: parsed.title,
        count: parsed.payload.entries.length,
        ids: parsed.payload.entries.map((entry) => entry.id),
      };
    }, KEPT_KEYS.reviewBulkMove);
  const pickOverduePair = async () => {
    await page.getByRole("checkbox", { name: "Select Overdue A" }).click();
    await page.getByRole("checkbox", { name: "Select Overdue B" }).click();
    await page.getByRole("button", { name: "Move selected to today" }).click();
    await expect(
      page.getByText("Bulk change (2 moved cards) is kept for Undo for 24 hours."),
    ).toBeVisible();
  };

  // Bulk move two overdue cards and Undo from the toast.
  await pickOverduePair();
  const movedToast = page.getByRole("status").filter({ hasText: "2 cards moved to today" });
  await expect(movedToast).toBeVisible();
  expect(await storedReviewCopy()).toEqual({
    title: "2 moved cards",
    count: 2,
    ids: ["over-a", "over-b"],
  });
  let dates = await moveDates();
  expect(dates["over-a"]).not.toBe(oldA);
  expect(dates["over-b"]).not.toBe(oldB);
  expect(dates["over-c"]).toBe(oldC);

  await movedToast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.reviewBulkMove)).toBeNull();
  await expect(page.getByText("Bulk change (2 moved cards)")).toHaveCount(0);
  await expect.poll(async () => {
    const current = await moveDates();
    return `${current["over-a"]}|${current["over-b"]}|${current["over-c"]}`;
  }).toBe(`${oldA}|${oldB}|${oldC}`);

  // Bulk move again, reload, and Undo from Recovery in Settings.
  await pickOverduePair();
  await page.reload();
  await expect(
    page.getByText("Bulk change (2 moved cards) is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await storedReviewCopy()).toEqual({
    title: "2 moved cards",
    count: 2,
    ids: ["over-a", "over-b"],
  });
  // The kept notice is global, like the Search bulk notice, so it follows navigation.
  await page.goto("/");
  await expect(
    page.getByText("Bulk change (2 moved cards) is kept for Undo for 24 hours."),
  ).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText("Bulk move (2 cards)", { exact: true })).toBeVisible();
  await expect(page.getByText("Restores 2 cards back on their old days.")).toBeVisible();
  await page.getByRole("button", { name: "Undo kept copy: Bulk move (2 cards)" }).click();
  await expect(page.getByText("Bulk change undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.reviewBulkMove)).toBeNull();
  await expect.poll(async () => {
    const current = await moveDates();
    return `${current["over-a"]}|${current["over-b"]}`;
  }).toBe(`${oldA}|${oldB}`);

  // Move once more, age the copy past 24 hours, and reload: the notice is gone
  // and the moved cards stay on their new day.
  await page.goto("/week");
  await pickOverduePair();
  const movedPair = await moveDates();
  await page.evaluate(
    ({ key, hours }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) throw new Error("missing review bulk move copy");
      const parsed = JSON.parse(raw) as { savedAt: string };
      parsed.savedAt = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      window.localStorage.setItem(key, JSON.stringify(parsed));
    },
    { key: KEPT_KEYS.reviewBulkMove, hours: 25 },
  );
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Select Overdue C" })).toBeVisible();
  await expect(page.getByText("Bulk change (2 moved cards)")).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.reviewBulkMove)).toBeNull();
  await expect.poll(async () => {
    const current = await moveDates();
    return `${current["over-a"]}|${current["over-b"]}`;
  }).toBe(`${movedPair["over-a"]}|${movedPair["over-b"]}`);
});

test("Week review single-card move keeps one Undo copy for the toast, reload, and Recovery", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const oldA = new Date(now - 2 * day).toISOString();
  await seed(page, [makeItem({ id: "over-a", title: "Overdue A", dueAt: oldA })]);
  await page.goto("/week");
  const storedReviewCopy = () =>
    page.evaluate((storageKey) => {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        title: string;
        payload: { entries: Array<{ id: string }> };
      };
      return {
        title: parsed.title,
        ids: parsed.payload.entries.map((entry) => entry.id),
      };
    }, KEPT_KEYS.reviewBulkMove);
  const dueDate = async () => {
    const items = await storedItems(page);
    return items.find((item) => item.id === "over-a")?.dueAt ?? null;
  };
  const noticeText = "Week review move (1 moved card) is kept for Undo for 24 hours.";

  // A single-card Move to today writes one kept copy, and toast Undo restores the old date.
  await page.getByRole("button", { name: "Move Overdue A to today" }).click();
  const movedToast = page.getByRole("status").filter({ hasText: "Moved to today" });
  await expect(movedToast).toBeVisible();
  await expect(page.getByText(noticeText)).toBeVisible();
  expect(await storedReviewCopy()).toEqual({ title: "1 moved card", ids: ["over-a"] });
  expect(await dueDate()).not.toBe(oldA);
  await movedToast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Move undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.reviewBulkMove)).toBeNull();
  await expect.poll(dueDate).toBe(oldA);

  // A single-card Pick new date keeps its copy across reload, and Recovery Undo restores the old date.
  await page.getByRole("button", { name: "Pick a new date for Overdue A" }).click();
  const newDate = new Date(now + 2 * day);
  const newKey = `${newDate.getFullYear()}-${String(newDate.getMonth() + 1).padStart(2, "0")}-${String(newDate.getDate()).padStart(2, "0")}`;
  await page.locator("#reschedule-date").fill(newKey);
  await page.getByRole("button", { name: "Save date" }).click();
  const savedToast = page.getByRole("status").filter({ hasText: "New date saved" });
  await expect(savedToast).toBeVisible();
  await expect(page.getByText(noticeText)).toBeVisible();
  expect(await storedReviewCopy()).toEqual({ title: "1 moved card", ids: ["over-a"] });
  expect(await dueDate()).not.toBe(oldA);
  await page.reload();
  await expect(page.getByText(noticeText)).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByText("Week review move", { exact: true })).toBeVisible();
  await expect(page.getByText("Restores 1 card back on its old day.")).toBeVisible();
  await page.getByRole("button", { name: "Undo kept copy: Week review move" }).click();
  await expect(page.getByText("Move undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.reviewBulkMove)).toBeNull();
  await expect.poll(dueDate).toBe(oldA);
});

test("another tab's stock change sends the Pantry restock section key and prunes this tab's stale kept copy", async ({
  context,
}) => {
  const tabA = await context.newPage();
  expect(tabA.viewportSize()).toEqual({ width: 390, height: 844 });
  await seed(tabA, [
    makeItem({
      id: "cross-pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      dueAt: null,
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
    }),
  ]);

  // Tab A makes a card edit kept copy whose snapshot includes the old stock dates.
  await tabA.goto("/search");
  await waitForTitles(tabA, ["Pasta"]);
  await tabA.getByRole("button", { name: "Edit Pasta" }).click();
  await tabA.getByLabel("Title").fill("Pasta edited");
  await tabA.getByRole("button", { name: "Save changes" }).click();
  await expect(tabA.getByRole("heading", { name: "Pasta edited", exact: true })).toBeVisible();
  await expect(
    tabA.getByText("Card edit to “Pasta edited” is kept for Undo for 24 hours."),
  ).toBeVisible();
  expect(await storedTitle(tabA, KEPT_KEYS.cardEdit)).toBe("Pasta edited");

  // Tab A opens Pantry, records storage events, and buys the restock card.
  await tabA.goto("/pantry");
  await expect(
    tabA.getByRole("heading", { name: "Pasta edited", exact: true }).first(),
  ).toBeVisible();
  await tabA.evaluate(() => {
    const keys: string[] = [];
    (window as Window & { __daystackStorageKeys?: string[] }).__daystackStorageKeys = keys;
    window.addEventListener("storage", (event) => {
      if (event.key) keys.push(event.key);
    });
  });
  await tabA
    .getByRole("button", { name: "Buy Pasta edited and add it to the shopping list" })
    .click();
  await expect(tabA.getByText("Added to shopping list")).toBeVisible();
  expect(await storedTitle(tabA, KEPT_KEYS.restock)).toBe("Pasta edited");

  // Tab B opens the shared Pantry state and completes the Restock row, which
  // changes Pasta stock and expiry and writes the Pantry restock section key.
  const tabB = await context.newPage();
  await tabB.goto("/pantry");
  await expect(
    tabB.getByRole("heading", { name: "Pasta edited", exact: true }).first(),
  ).toBeVisible();
  await tabB
    .getByRole("button", { name: "Complete restock for Pasta edited and add it to stock" })
    .click();
  await expect(tabB.getByText("Restocked · Pasta edited")).toBeVisible();

  // Tab A follows the Pantry section key and prunes its now-stale card edit copy.
  await expect
    .poll(() =>
      tabA.evaluate(
        () => (window as Window & { __daystackStorageKeys?: string[] }).__daystackStorageKeys ?? [],
      ),
    )
    .toContain("daystack:pantry-restock:v1");
  await expect.poll(() => storedKey(tabA, KEPT_KEYS.cardEdit)).toBeNull();
  await expect(tabA.getByText("Card edit to “Pasta edited”")).toHaveCount(0);
  const stock = await tabA.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      items: Array<{ id: string; quantity: number; expiresAt: string | null }>;
    };
    const item = parsed.items.find((entry) => entry.id === "cross-pasta");
    return item ? { quantity: item.quantity, expiresAt: item.expiresAt } : null;
  }, STORAGE_KEY);
  expect(stock?.quantity ?? 0).toBeGreaterThan(0);
  expect(stock?.expiresAt).not.toBeNull();
});

test("Recovery Undo restores a Pantry copy after a reload and clears its row", async ({ page }) => {
  await seed(page, [
    makeItem({
      id: "recover-pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      dueAt: null,
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
    }),
  ]);
  await page.goto("/pantry");
  const pantryRegion = page.getByRole("region", { name: "In the pantry" });
  await expect(pantryRegion.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Got it for Pasta" }).click();
  await page.getByRole("button", { name: "Add Pasta to Pantry" }).click();
  await expect(
    page.getByText("Add to Pantry for “Pasta” is kept for Undo for 24 hours."),
  ).toBeVisible();
  await expect(page.getByLabel("Quantity: 3 boxes")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.pantryAdd)).not.toBeNull();

  // Reload Settings, then undo the copy from its Recovery row instead of the notice.
  await page.goto("/settings");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Kept Undo copies." })).toBeVisible();
  await expect(page.getByText("Pantry add", { exact: true })).toBeVisible();
  const recoveryUndo = page.getByRole("button", { name: "Undo kept copy: Pantry add" });
  await expect(recoveryUndo).toBeEnabled();
  await recoveryUndo.click();
  await expect(page.getByText("Pantry add undone")).toBeVisible();
  await expect(page.getByText("Pantry add", { exact: true })).toHaveCount(0);
  expect(await storedKey(page, KEPT_KEYS.pantryAdd)).toBeNull();

  const quantity = await page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { items: Array<{ id: string; quantity: number }> };
    return parsed.items.find((item) => item.id === "recover-pasta")?.quantity ?? null;
  }, STORAGE_KEY);
  expect(quantity).toBe(0);
  await page.goto("/pantry");
  await expect(page.getByLabel("Quantity: 0 boxes")).toBeVisible();
});

test("a Pantry kept notice is shared on another screen and Undo clears it in both open screens", async ({
  context,
}) => {
  const screenA = await context.newPage();
  await seed(screenA, [
    makeItem({
      id: "shared-pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      dueAt: null,
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
    }),
  ]);
  await screenA.goto("/pantry");
  const pantryRegion = screenA.getByRole("region", { name: "In the pantry" });
  await expect(pantryRegion.getByRole("heading", { name: "Pasta", exact: true })).toBeVisible();
  await screenA.getByRole("button", { name: "Got it for Pasta" }).click();
  await screenA.getByRole("button", { name: "Add Pasta to Pantry" }).click();
  const noticeText = "Add to Pantry for “Pasta” is kept for Undo for 24 hours.";
  await expect(screenA.getByText(noticeText)).toHaveCount(1);

  // A second screen shows the same copy once, not a duplicate from a local notice.
  const screenB = await context.newPage();
  await screenB.goto("/week");
  await expect(screenB.getByText(noticeText)).toHaveCount(1);
  await expect(screenB.locator("[data-kept-undo-notice]")).toHaveCount(1);
  await expect(screenA.getByText(noticeText)).toHaveCount(1);

  await screenB.getByRole("button", { name: "Undo add" }).click();
  await expect(screenB.getByText("Pantry add undone")).toBeVisible();
  await expect(screenB.getByText(noticeText)).toHaveCount(0);
  await expect(screenA.getByText(noticeText)).toHaveCount(0);
  expect(await storedKey(screenB, KEPT_KEYS.pantryAdd)).toBeNull();
  const quantity = await screenB.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { items: Array<{ id: string; quantity: number }> };
    return parsed.items.find((item) => item.id === "shared-pasta")?.quantity ?? null;
  }, STORAGE_KEY);
  expect(quantity).toBe(0);
});

test("a cleared-log kept notice is shared on another screen and Undo clears it", async ({ page }) => {
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  await seed(page, [
    makeItem({ id: "shared-clear", title: "Shared clear", dueAt: old }),
  ]);
  await page.goto("/week");
  await page.getByRole("button", { name: "Move Shared clear to today" }).click();
  await page.getByRole("button", { name: "Clear move log" }).click();
  await page.getByRole("button", { name: "Clear log", exact: true }).click();
  const noticeText = "1 cleared move is kept for Undo for 24 hours.";
  await expect(page.getByText(noticeText)).toHaveCount(1);
  expect(await storedKey(page, "daystack:review-log-undo:v1")).not.toBeNull();

  await page.goto("/pantry");
  await expect(page.getByText(noticeText)).toHaveCount(1);
  await page.getByRole("button", { name: "Undo clear" }).click();
  await expect(page.getByText("Move log restored")).toBeVisible();
  await expect(page.getByText(noticeText)).toHaveCount(0);
  expect(await storedKey(page, "daystack:review-log-undo:v1")).toBeNull();
  const restoredLog = await storedKey(page, "daystack:review-log:v1");
  expect(restoredLog).toContain("Shared clear");
});

test("the newest-copy command names the newest action, undoes it, and leaves the older copy", async ({ page }) => {
  await seed(page, [
    makeItem({ id: "older", title: "Older card", nextAction: "Do the older task." }),
    makeItem({
      id: "newer",
      title: "Newer repeat",
      nextAction: "Do the newer task.",
      repeatCycle: "weekly",
    }),
  ]);
  await page.goto("/");
  await waitForTitles(page, ["Older card", "Newer repeat"]);

  // First make an older card edit copy.
  await page.getByRole("button", { name: "Edit Older card" }).click();
  await page.getByLabel("Title").fill("Older edited");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Older edited", exact: true })).toBeVisible();
  await expect(page.getByText("Card edit to “Older edited” is kept for Undo for 24 hours.")).toBeVisible();
  await page.waitForTimeout(30);

  // Then make a newer repeat change copy in another slot.
  const repeatButton = page.getByRole("button", { name: "Repeat options for Newer repeat" });
  await repeatButton.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await repeatButton.click();
  await page.getByRole("menuitem", { name: "Pause repeat" }).click();
  await expect(
    page.getByText("Repeat change for “Newer repeat” is kept for Undo for 24 hours."),
  ).toBeVisible();

  // Check the card, not the "Repeat paused" message, which stays on screen for a few seconds.
  const pausedOnCard = page.getByRole("main").getByText(/Paused by you/);
  await expect(pausedOnCard).toHaveCount(1);

  const newest = page.locator("[data-kept-newest-undo]");
  await expect(newest).toContainText("Newest kept copy: Repeat change for “Newer repeat”");
  await page
    .getByRole("button", { name: "Undo newest copy: Repeat change for “Newer repeat”" })
    .click();
  await expect(page.getByText("Repeat change undone")).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.repeat)).toBeNull();
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).not.toBeNull();
  await expect(page.getByText("Card edit to “Older edited” is kept for Undo for 24 hours.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Older edited", exact: true })).toBeVisible();
  await expect(pausedOnCard).toHaveCount(0);

  // The older copy is still there and still undoable from its own notice.
  await expect(newest).toContainText("Newest kept copy: Card edit to “Older edited”");
  await page.getByRole("button", { name: "Undo edit" }).click();
  await expect(page.getByRole("heading", { name: "Older card", exact: true })).toBeVisible();
  expect(await storedKey(page, KEPT_KEYS.cardEdit)).toBeNull();
});
