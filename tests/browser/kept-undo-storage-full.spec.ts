import { expect, test, type Page } from "@playwright/test";
import { createDeletedItemUndoRecord, deletedItemUndoStore } from "../../lib/kept-action-undo";
import { CLEARED_UNDO_ALL_STORAGE_KEY } from "../../lib/kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "../../lib/kept-undo-keys";
import {
  clearedOldCopiesMessage,
  clearOldCopiesDialogDescription,
  oldCopiesButtonText,
} from "../../lib/kept-undo-old-copies";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  KEPT_UNDO_STORAGE_FULL_TITLE,
  keptUndoStorageFullGuidance,
} from "../../lib/kept-undo-storage";
import { SKIPPED_UNDO_ALL_STORAGE_KEY } from "../../lib/kept-undo-skipped";
import { STORAGE_FULL_SESSION_KEY } from "../../lib/storage-write";
import {
  buildKeptUndoBaseStorage,
  buildKeptUndoScenario,
  makeScenarioItem,
} from "../helpers/kept-undo-scenarios";

const HOUR = 60 * 60 * 1000;

type FullStorageWindow = Window & {
  __daystackWriteGuard?: boolean;
  __daystackFailAllWrites?: boolean;
  __daystackFailWriteKey?: string | null;
};

async function seedStorage(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_storage_full_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_storage_full_seeded", "1");
  }, storage);
}

async function storedKey(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key);
}

async function installWriteGuard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const holder = window as FullStorageWindow;
    if (holder.__daystackWriteGuard) return;
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (
        this === window.localStorage &&
        (holder.__daystackFailAllWrites || holder.__daystackFailWriteKey === key)
      ) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return original.call(this, key, value);
    };
    holder.__daystackWriteGuard = true;
  });
}

async function failStorageWrites(page: Page): Promise<void> {
  await installWriteGuard(page);
  await page.evaluate(() => {
    const holder = window as FullStorageWindow;
    holder.__daystackFailAllWrites = true;
    holder.__daystackFailWriteKey = null;
  });
}

async function failStorageKeyWrite(page: Page, key: string): Promise<void> {
  await installWriteGuard(page);
  await page.evaluate((blockedKey) => {
    const holder = window as FullStorageWindow;
    holder.__daystackFailAllWrites = false;
    holder.__daystackFailWriteKey = blockedKey;
  }, key);
}

async function allowStorageWrites(page: Page): Promise<void> {
  await page.evaluate(() => {
    const holder = window as FullStorageWindow;
    holder.__daystackFailAllWrites = false;
    holder.__daystackFailWriteKey = null;
  });
}

function twoCopiesStorage(now: number) {
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now - 2 * HOUR));
  const reviewRaw = review.storage[review.copyKey]!;
  const deletedRaw = deleted.storage[deleted.copyKey]!;
  return {
    storage: {
      ...buildKeptUndoBaseStorage(new Date(now), []),
      [KEPT_UNDO_KEYS.reviewLog]: reviewRaw,
      [KEPT_UNDO_KEYS.deletedItem]: deletedRaw,
    },
    reviewRaw,
    deletedRaw,
  };
}

test("storage full shows one toast, keeps copies on screen, then a later save works", async ({
  page,
}) => {
  const now = Date.now();
  const review = buildKeptUndoScenario("reviewLog", new Date(now));
  const reviewRaw = review.storage[review.copyKey]!;
  const pasta = makeScenarioItem(new Date(now), {
    id: "pasta",
    title: "Pasta",
    nextAction: "Boil it.",
  });
  const oldDeletedRaw = deletedItemUndoStore.serialize(
    createDeletedItemUndoRecord(
      { item: pasta, index: 1, historyEntryId: null, restockPurchases: [] },
      new Date(now - 2 * HOUR),
    ),
  );
  const milk = makeScenarioItem(new Date(now), { id: "milk", title: "Milk" });
  const bread = makeScenarioItem(new Date(now), {
    id: "bread",
    title: "Bread",
    nextAction: "Toast it.",
    locationHint: "Cupboard",
  });
  await seedStorage(page, {
    ...buildKeptUndoBaseStorage(new Date(now), [milk, bread]),
    [KEPT_UNDO_KEYS.reviewLog]: reviewRaw,
    [KEPT_UNDO_KEYS.deletedItem]: oldDeletedRaw,
  });
  await page.goto("/pantry");
  const pantry = page.getByRole("region", { name: "In the pantry" });
  await expect(pantry.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();

  await failStorageWrites(page);
  await page.getByRole("button", { name: "Delete Milk from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();

  const fullToast = page.getByRole("status").filter({ hasText: KEPT_UNDO_STORAGE_FULL_TITLE });
  await expect(fullToast).toBeVisible();
  await expect(fullToast).toHaveCount(1);
  await expect(fullToast).toContainText(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  await expect(page.getByText(KEPT_UNDO_STORAGE_FULL_TITLE, { exact: true })).toHaveCount(1);
  await expect(page.getByText(KEPT_UNDO_STORAGE_FULL_MESSAGE, { exact: true })).toHaveCount(1);
  const failedDeleteToast = page.getByRole("status").filter({ hasText: "Deleted · Milk" });
  await expect(failedDeleteToast).toBeVisible();
  await expect(failedDeleteToast).toContainText("Removed from Pantry. Its item history is kept.");
  await expect(page.getByText("Undo is kept for 24 hours.")).toHaveCount(0);
  await expect(
    failedDeleteToast.getByRole("button", { name: "Undo", exact: true }),
  ).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("dialog"))))
    .toBe(false);

  // The old copies stay on screen in Recovery after the failed save.
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Deleted Pantry item" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Review move log clear" })).toHaveCount(1);

  // Later, storage has room again and a new kept copy saves.
  await page.goto("/pantry");
  await expect(pantry.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete Bread from Pantry" }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Delete item", exact: true })
    .click();
  const savedDeleteToast = page.getByRole("status").filter({ hasText: "Deleted · Bread" });
  await expect(savedDeleteToast).toBeVisible();
  await expect(savedDeleteToast).toContainText("Undo is kept for 24 hours.");
  await expect(
    savedDeleteToast.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  await expect.poll(() => storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toContain("Bread");
  await expect(page.getByText(KEPT_UNDO_STORAGE_FULL_TITLE, { exact: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("dialog"))))
    .toBe(false);

  await page.goto("/settings");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Deleted Pantry item" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Review move log clear" })).toHaveCount(1);
});

test("Clear all failure keeps every copy, focuses the message, then clears after storage frees", async ({
  page,
}) => {
  const now = Date.now();
  const { storage, reviewRaw, deletedRaw } = twoCopiesStorage(now);
  await seedStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const message = page.locator("[data-kept-undo-all-message]");
  await expect(rows).toHaveCount(2);

  await failStorageWrites(page);
  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(message).toHaveText(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  await expect(message).toBeFocused();
  await expect(rows).toHaveCount(2);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await expect(page.locator("[data-kept-undo-undo-clear]")).toHaveCount(0);
  const guidance = page.locator("[data-kept-undo-storage-full-guidance]");
  await expect(guidance).toHaveText(keptUndoStorageFullGuidance(true));

  await allowStorageWrites(page);
  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(rows).toHaveCount(0);
  await expect(message).toHaveText("Cleared 2 active copies.");
  await expect(message).toBeFocused();
  await expect(page.locator("[data-kept-undo-undo-clear]")).toBeVisible();
  await expect(page.locator("[data-kept-undo-old-copies-row]")).toBeVisible();
  await expect(page.locator("[data-kept-undo-clear-old-copies]")).toContainText(
    /Clear old copies \(2 copies, /,
  );
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  await expect(guidance).toHaveCount(0);
});

test("storage full note stays after reload while storage is still full, then clears after a save works", async ({
  page,
}) => {
  const now = Date.now();
  const { storage } = twoCopiesStorage(now);
  await seedStorage(page, storage);
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (
        this === window.localStorage &&
        window.sessionStorage.getItem("__daystack_test_fail_writes") === "1"
      ) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return original.call(this, key, value);
    };
  });
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const guidance = page.locator("[data-kept-undo-storage-full-guidance]");
  const message = page.locator("[data-kept-undo-all-message]");
  await expect(rows).toHaveCount(2);
  await expect(guidance).toHaveCount(0);

  await page.evaluate(() => {
    window.sessionStorage.setItem("__daystack_test_fail_writes", "1");
  });
  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(message).toHaveText(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  await expect(guidance).toHaveText(keptUndoStorageFullGuidance(true));
  expect(
    await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      STORAGE_FULL_SESSION_KEY,
    ),
  ).toBe("1");

  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(guidance).toHaveText(keptUndoStorageFullGuidance(true));
  expect(
    await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      STORAGE_FULL_SESSION_KEY,
    ),
  ).toBe("1");

  await page.evaluate(() => {
    window.sessionStorage.removeItem("__daystack_test_fail_writes");
  });
  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(rows).toHaveCount(0);
  await expect(message).toHaveText("Cleared 2 active copies.");
  await expect(guidance).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) => window.sessionStorage.getItem(key),
      STORAGE_FULL_SESSION_KEY,
    ),
  ).toBeNull();
});

test("Undo clear rollback keeps the safety copy and visible row, keeps focus, then restores after storage frees", async ({
  page,
}) => {
  const now = Date.now();
  const { storage, reviewRaw, deletedRaw } = twoCopiesStorage(now);
  await seedStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const message = page.locator("[data-kept-undo-all-message]");
  await expect(rows).toHaveCount(2);

  await page
    .getByRole("button", { name: "Clear kept Undo: Review move log clear", exact: true })
    .click();
  await expect(rows).toHaveCount(1);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
  const undoClear = page.locator("[data-kept-undo-undo-clear]");
  await expect(undoClear).toBeVisible();

  await failStorageWrites(page);
  await undoClear.click();
  await expect(message).toHaveText(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  await expect(undoClear).toBeFocused();
  await expect(rows).toHaveCount(1);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  await allowStorageWrites(page);
  await undoClear.click();
  await expect(rows).toHaveCount(2);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
  await expect(message).toHaveText("Restored 1 cleared copy.");
  await expect(message).toBeFocused();
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await expect(page.locator("[data-kept-undo-undo-clear]")).toHaveCount(0);
});

test("Undo clear rolls back an earlier copy when a later copy cannot write", async ({ page }) => {
  const now = Date.now();
  const { storage, reviewRaw, deletedRaw } = twoCopiesStorage(now);
  await seedStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const message = page.locator("[data-kept-undo-all-message]");
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: "Clear all active copies", exact: true }).click();
  await page
    .locator("dialog[open]")
    .getByRole("button", { name: "Clear all copies", exact: true })
    .click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator("[data-kept-undo-undo-clear]")).toBeVisible();

  // Let the first copy write, then fail the second copy's write.
  await failStorageKeyWrite(page, KEPT_UNDO_KEYS.deletedItem);
  const undoClear = page.locator("[data-kept-undo-undo-clear]");
  await undoClear.click();
  await expect(message).toHaveText(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  await expect(undoClear).toBeFocused();
  await expect(rows).toHaveCount(0);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBeNull();
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

  await allowStorageWrites(page);
  await undoClear.click();
  await expect(rows).toHaveCount(2);
  expect(await storedKey(page, KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
  expect(await storedKey(page, KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
  await expect(message).toHaveText("Restored 2 cleared copies.");
  await expect(message).toBeFocused();
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
});

test("Clear old copies shows count and size, works when storage is full, and keeps focus", async ({
  page,
}) => {
  const now = Date.now();
  const { storage, reviewRaw, deletedRaw } = twoCopiesStorage(now);
  const expected = {
    copies: 2,
    bytes:
      (KEPT_UNDO_KEYS.reviewLog.length + reviewRaw.length) * 2 +
      (KEPT_UNDO_KEYS.deletedItem.length + deletedRaw.length) * 2,
  };
  await seedStorage(page, storage);
  await page.goto("/settings");
  const rows = page.locator("[data-kept-undo-history-row]");
  const message = page.locator("[data-kept-undo-all-message]");
  await expect(rows).toHaveCount(2);

  const clearOld = page.locator("[data-kept-undo-clear-old-copies]");
  await expect(clearOld).toBeVisible();
  await expect(clearOld).toContainText(oldCopiesButtonText(expected));
  await clearOld.click();
  const cancelDialog = page.locator("dialog[open]");
  await expect(cancelDialog.getByRole("heading", { name: "Clear old copies?" })).toBeVisible();
  await expect(cancelDialog).toContainText(clearOldCopiesDialogDescription(expected));
  await cancelDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(cancelDialog).toHaveCount(0);
  await expect(clearOld).toBeFocused();
  await expect(rows).toHaveCount(2);

  await failStorageWrites(page);
  await clearOld.click();
  const confirmDialog = page.locator("dialog[open]");
  await confirmDialog.getByRole("button", { name: "Clear old copies", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await expect(message).toHaveText(clearedOldCopiesMessage(expected));
  await expect(message).toBeFocused();
  await expect(clearOld).toHaveCount(0);
  for (const key of Object.values(KEPT_UNDO_KEYS)) {
    expect(await storedKey(page, key)).toBeNull();
  }
  expect(await storedKey(page, CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  expect(await storedKey(page, SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  await allowStorageWrites(page);
});
