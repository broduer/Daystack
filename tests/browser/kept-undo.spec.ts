import { expect, test, type Page } from "@playwright/test";

type SeedItem = Record<string, unknown>;

const STORAGE_KEY = "daystack:v1";
const KEPT_KEYS = {
  cardEdit: "daystack:card-edit-undo:v1",
  repeat: "daystack:repeat-undo:v1",
  cardComplete: "daystack:card-complete-undo:v1",
  cardSplit: "daystack:card-split-undo:v1",
  pantryAdd: "daystack:pantry-add-undo:v1",
  bulkCards: "daystack:bulk-card-undo:v1",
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
