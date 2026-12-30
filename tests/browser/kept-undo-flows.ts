import { expect, type Page } from "@playwright/test";
import {
  FOCUS_LOG_STORAGE_KEY,
  serializeFocusLog,
  type FocusLogEntry,
} from "../../lib/focus-log";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../../lib/reminder-history";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../../lib/review-log";
import {
  buildKeptUndoBaseStorage,
  makeScenarioItem,
  type KeptUndoKind,
} from "../helpers/kept-undo-scenarios";
import type { KeptUndoRestoreExpectation } from "../helpers/kept-undo-restore-assertions";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface KeptUndoRealFlow {
  id: string;
  kind: KeptUndoKind;
  label: string;
  noticeMessage: string;
  noticeAction: string;
  recoveryLabel: string;
  recoveryRestores: string;
  /** Expected storage state after Undo, built from this flow's own data. */
  restore: (now: number) => KeptUndoRestoreExpectation;
  otherRoute: string;
  prepare: (page: Page, now: number) => Promise<void>;
  act: (page: Page, now: number) => Promise<void>;
}

async function seedFlowStorage(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_flow_seeded") === "1") return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem("__daystack_flow_seeded", "1");
  }, storage);
}

async function openWith(
  page: Page,
  now: number,
  route: string,
  items: ReturnType<typeof makeScenarioItem>[],
  extra: Record<string, string> = {},
): Promise<void> {
  const storage = buildKeptUndoBaseStorage(new Date(now), items, undefined, extra);
  await seedFlowStorage(page, storage);
  await page.goto(route);
}

function remindEntries(now: number): ReminderHistoryEntry[] {
  const dueAt = new Date(now + 3 * HOUR).toISOString();
  return [1, 2].map((index) => ({
    id: reminderOccurrenceId(`card-${index}`, dueAt),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt,
    outcome: "shown" as const,
    snoozedTo: null,
    occurredAt: new Date(now - 30 * 60 * 1000).toISOString(),
  }));
}

function focusEntries(now: number): FocusLogEntry[] {
  return [
    {
      id: "f-1",
      itemId: "card-1",
      itemTitle: "Card 1",
      minutes: 25,
      finishedAt: new Date(now - 2 * HOUR).toISOString(),
    },
    {
      id: "f-2",
      itemId: "card-2",
      itemTitle: "Card 2",
      minutes: 25,
      finishedAt: new Date(now - HOUR).toISOString(),
    },
  ];
}

function reviewMoveEntry(now: number): ReviewMoveLogEntry {
  return {
    id: "move-1",
    movedAt: new Date(now - DAY).toISOString(),
    itemId: "card-1",
    itemTitle: "Card 1",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

export const KEPT_UNDO_REAL_FLOWS: readonly KeptUndoRealFlow[] = [
  {
    id: "cardEdit",
    kind: "cardEdit",
    label: "edit a card on Today",
    noticeMessage: "Card edit to “Oat milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo edit",
    recoveryLabel: "Card edit",
    recoveryRestores: "Card details for “Oat milk” from before the edit",
    restore: () => ({ items: [{ id: "milk", title: "Milk" }] }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/", [makeScenarioItem(new Date(now))]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Edit Milk" }).click();
      await page.getByLabel("Title").fill("Oat milk");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("heading", { name: "Oat milk", exact: true })).toBeVisible();
    },
  },
  {
    id: "repeat",
    kind: "repeat",
    label: "pause a repeat on Today",
    noticeMessage: "Repeat change for “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo repeat",
    recoveryLabel: "Repeat change",
    recoveryRestores: "Repeat schedule for “Milk” from before pausing the repeat",
    restore: () => ({
          items: [{ id: "milk", repeatPaused: false, repeatCycle: "weekly" }],
        }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/", [
        makeScenarioItem(new Date(now), { repeatCycle: "weekly" }),
      ]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      const repeatButton = page.getByRole("button", { name: "Repeat options for Milk" });
      await repeatButton.scrollIntoViewIfNeeded();
      // Let the scroll event settle: the menu closes on viewport scroll by design.
      await page.waitForTimeout(150);
      await repeatButton.click();
      await page.getByRole("menuitem", { name: "Pause repeat" }).click();
      await expect(page.getByText(/Paused by you/).first()).toBeVisible();
    },
  },
  {
    id: "cardComplete",
    kind: "cardComplete",
    label: "complete a card on Today",
    noticeMessage: "Completed “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo complete",
    recoveryLabel: "Completed card",
    recoveryRestores: "Completed card “Milk”",
    restore: () => ({ items: [{ id: "milk", status: "open" }] }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/", [makeScenarioItem(new Date(now))]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page
        .locator("article")
        .filter({ has: page.getByRole("heading", { name: "Milk", exact: true }) })
        .getByRole("button", { name: "Done", exact: true })
        .click();
    },
  },
  {
    id: "cardSplit",
    kind: "cardSplit",
    label: "split a card on Today",
    noticeMessage: "Split “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo split",
    recoveryLabel: "Split card",
    recoveryRestores: "Card “Milk” and its 2-minute first step",
    restore: () => ({
          exactItemIds: ["milk"],
          items: [{ id: "milk", effortMins: 5 }],
        }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/", [makeScenarioItem(new Date(now))]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page
        .getByRole("button", { name: "Split Milk into a 2-minute first step" })
        .click();
      await expect(page.getByRole("heading", { name: "Start: Milk", exact: true })).toBeVisible();
    },
  },
  {
    id: "pantryAdd",
    kind: "pantryAdd",
    label: "add Milk to Pantry from a Got it offer",
    noticeMessage: "Add to Pantry for “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo add",
    recoveryLabel: "Pantry add",
    recoveryRestores: "Pantry stock and shopping row for “Milk” from before Add to Pantry",
    restore: () => ({ items: [{ id: "milk", quantity: 1 }] }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/pantry", [
        makeScenarioItem(new Date(now), { quantity: 1, lowStockThreshold: 2 }),
      ]);
      const pantry = page.getByRole("region", { name: "In the pantry" });
      await expect(pantry.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Got it for Milk" }).click();
      const add = page.getByRole("button", { name: "Add Milk to Pantry" });
      await expect(add).toBeVisible();
      await add.click();
    },
  },
  {
    id: "bulkClose",
    kind: "bulkCards",
    label: "bulk close two cards in Search",
    noticeMessage: "Bulk change (2 closed cards) is kept for Undo for 24 hours.",
    noticeAction: "Undo bulk change",
    recoveryLabel: "Bulk close (2 cards)",
    recoveryRestores: "2 closed cards and their repeat copies",
    restore: () => ({
          items: [
            { id: "milk", status: "open" },
            { id: "eggs", status: "open" },
          ],
        }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/search", [
        makeScenarioItem(new Date(now)),
        makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
      ]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Eggs", exact: true })).toBeVisible();
    },
    act: async (page) => {
      const select = page.getByRole("button", { name: "Select cards" });
      if (await select.isVisible().catch(() => false)) await select.click();
      await page.getByRole("checkbox", { name: "Select Milk" }).click();
      await page.getByRole("checkbox", { name: "Select Eggs" }).click();
      await page
        .getByRole("toolbar", { name: "Bulk actions" })
        .getByRole("button", { name: "Close", exact: true })
        .click();
    },
  },
  {
    id: "bulkSnooze",
    kind: "bulkCards",
    label: "bulk snooze two cards in Search",
    noticeMessage: "Bulk change (2 snoozed cards) is kept for Undo for 24 hours.",
    noticeAction: "Undo bulk change",
    recoveryLabel: "Bulk snooze (2 cards)",
    recoveryRestores: "2 snoozed cards",
    restore: () => ({
          items: [
            { id: "milk", status: "open" },
            { id: "eggs", status: "open" },
          ],
        }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/search", [
        makeScenarioItem(new Date(now)),
        makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
      ]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Eggs", exact: true })).toBeVisible();
    },
    act: async (page) => {
      const select = page.getByRole("button", { name: "Select cards" });
      if (await select.isVisible().catch(() => false)) await select.click();
      await page.getByRole("checkbox", { name: "Select Milk" }).click();
      await page.getByRole("checkbox", { name: "Select Eggs" }).click();
      await page
        .getByRole("toolbar", { name: "Bulk actions" })
        .getByRole("button", { name: "Snooze", exact: true })
        .click();
    },
  },
  {
    id: "reviewBulkMove",
    kind: "reviewBulkMove",
    label: "bulk move two overdue cards on Week",
    noticeMessage: "Bulk change (2 moved cards) is kept for Undo for 24 hours.",
    noticeAction: "Undo bulk move",
    recoveryLabel: "Bulk move (2 cards)",
    recoveryRestores: "2 cards back on their old days",
    restore: (now) => {
          const oldDue = new Date(now - 2 * DAY).toISOString();
          return {
            items: [
              { id: "milk", dueAt: oldDue },
              { id: "eggs", dueAt: oldDue },
            ],
          };
        },
    otherRoute: "/pantry",
    prepare: async (page, now) => {
      const oldDue = new Date(now - 2 * DAY).toISOString();
      await openWith(page, now, "/week", [
        makeScenarioItem(new Date(now), { dueAt: oldDue }),
        makeScenarioItem(new Date(now), {
          id: "eggs",
          title: "Eggs",
          unit: null,
          quantity: 6,
          dueAt: oldDue,
        }),
      ]);
      await expect(page.getByRole("checkbox", { name: "Select Milk" })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("checkbox", { name: "Select Milk" }).click();
      await page.getByRole("checkbox", { name: "Select Eggs" }).click();
      await page.getByRole("button", { name: "Move selected to today" }).click();
    },
  },
  {
    id: "reviewLog",
    kind: "reviewLog",
    label: "clear the move log on Week",
    noticeMessage: "1 cleared move is kept for Undo for 24 hours.",
    noticeAction: "Undo clear",
    recoveryLabel: "Review move log clear",
    recoveryRestores: "1 cleared move in the Week review move log",
    restore: (now) => ({ reviewLog: [reviewMoveEntry(now)] }),
    otherRoute: "/pantry",
    prepare: async (page, now) => {
      await openWith(page, now, "/week", [], {
        [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([reviewMoveEntry(now)]),
      });
      await expect(page.getByRole("button", { name: "Clear move log" })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Clear move log" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Clear log", exact: true })
        .click();
    },
  },
  {
    id: "reminderHistory",
    kind: "reminderHistory",
    label: "clear reminder history in Settings",
    noticeMessage: "2 cleared reminders are kept for Undo for 24 hours.",
    noticeAction: "Undo clear",
    recoveryLabel: "Reminder history clear",
    recoveryRestores: "2 cleared reminders in reminder history",
    restore: (now) => ({ reminders: remindEntries(now) }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/settings", [], {
        [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory(remindEntries(now)),
      });
      await expect(page.getByRole("button", { name: "Clear history", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Clear history", exact: true }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Clear history", exact: true })
        .click();
    },
  },
  {
    id: "focusHistory",
    kind: "focusHistory",
    label: "clear focus history on Week",
    noticeMessage: "2 cleared sessions are kept for Undo for 24 hours.",
    noticeAction: "Undo clear",
    recoveryLabel: "Focus history clear",
    recoveryRestores: "2 cleared focus sessions",
    restore: (now) => ({ focusLog: focusEntries(now) }),
    otherRoute: "/pantry",
    prepare: async (page, now) => {
      await openWith(page, now, "/week", [], {
        [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog(focusEntries(now)),
      });
      await expect(page.getByRole("button", { name: "Clear focus history" })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Clear focus history" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Clear history", exact: true })
        .click();
    },
  },
  {
    id: "deletedItem",
    kind: "deletedItem",
    label: "delete Milk from Pantry",
    noticeMessage: "Deleted “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo delete",
    recoveryLabel: "Deleted Pantry item",
    recoveryRestores: "Deleted Pantry item “Milk” and its stock",
    restore: () => ({
          exactItemIds: ["milk"],
          items: [{ id: "milk", title: "Milk" }],
        }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/pantry", [makeScenarioItem(new Date(now))]);
      const pantry = page.getByRole("region", { name: "In the pantry" });
      await expect(pantry.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Delete Milk from Pantry" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete item", exact: true })
        .click();
    },
  },
  {
    id: "restock",
    kind: "restock",
    label: "buy Milk on its restock card",
    noticeMessage: "Restock change for “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo change",
    recoveryLabel: "Restock change",
    recoveryRestores: "Restock purchase for “Milk” on the shopping list",
    restore: () => ({ restockPurchaseCount: 0 }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/pantry", [
        makeScenarioItem(new Date(now), { quantity: 1, lowStockThreshold: 2 }),
      ]);
      await expect(
        page.getByRole("button", { name: "Buy Milk and add it to the shopping list" }),
      ).toBeVisible();
    },
    act: async (page) => {
      await page
        .getByRole("button", { name: "Buy Milk and add it to the shopping list" })
        .click();
    },
  },
  {
    id: "shoppingRow",
    kind: "shoppingRow",
    label: "mark Milk as Got it in Pantry",
    noticeMessage: "Shopping row change for “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo change",
    recoveryLabel: "Shopping row change",
    recoveryRestores: "Shopping row “Milk” removed by Got it",
    restore: () => ({ absentShoppingRowIds: ["milk"] }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/pantry", [
        makeScenarioItem(new Date(now), { expiresAt: null }),
      ]);
      await expect(page.getByRole("button", { name: "Got it for Milk" })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Got it for Milk" }).click();
      await expect(page.getByRole("button", { name: "Add Milk to Pantry" })).toBeVisible();
    },
  },
  {
    id: "cardSnooze",
    kind: "cardSnooze",
    label: "snooze a card on Today",
    noticeMessage: "Snoozed “Milk” is kept for Undo for 24 hours.",
    noticeAction: "Undo snooze",
    recoveryLabel: "Snoozed card",
    recoveryRestores: "Card “Milk” and its old stack place",
    restore: () => ({ items: [{ id: "milk", status: "open" }] }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/", [makeScenarioItem(new Date(now))]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Snooze Milk until tomorrow morning" }).click();
    },
  },
  {
    id: "cardDelete",
    kind: "deletedItem",
    label: "delete a non-Food card from its edit sheet",
    noticeMessage: "Deleted “Water bill” is kept for Undo for 24 hours.",
    noticeAction: "Undo delete",
    recoveryLabel: "Deleted card",
    recoveryRestores: "Deleted card “Water bill”",
    restore: () => ({
      exactItemIds: ["bill"],
      items: [{ id: "bill", title: "Water bill" }],
    }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/search", [
        makeScenarioItem(new Date(now), {
          id: "bill",
          title: "Water bill",
          category: "Money",
          unit: null,
          quantity: 1,
          lowStockThreshold: null,
          dueAt: new Date(now + DAY).toISOString(),
        }),
      ]);
      await expect(page.getByRole("heading", { name: "Water bill", exact: true })).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Edit Water bill" }).click();
      await page
        .locator("dialog[open]")
        .last()
        .getByRole("button", { name: "Delete card", exact: true })
        .click();
      await page
        .locator("dialog[open]")
        .last()
        .getByRole("button", { name: "Delete card", exact: true })
        .click();
    },
  },
  {
    id: "bulkDelete",
    kind: "bulkCards",
    label: "bulk delete two cards in Search",
    noticeMessage: "Bulk delete (2 deleted cards) is kept for Undo for 24 hours.",
    noticeAction: "Undo delete",
    recoveryLabel: "Bulk delete (2 cards)",
    recoveryRestores: "2 deleted cards back in their old places",
    restore: () => ({
      exactItemIds: ["milk", "eggs"],
      items: [
        { id: "milk", status: "open" },
        { id: "eggs", status: "open" },
      ],
    }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      await openWith(page, now, "/search", [
        makeScenarioItem(new Date(now)),
        makeScenarioItem(new Date(now), { id: "eggs", title: "Eggs", unit: null, quantity: 6 }),
      ]);
      await expect(page.getByRole("heading", { name: "Milk", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Eggs", exact: true })).toBeVisible();
    },
    act: async (page) => {
      const select = page.getByRole("button", { name: "Select cards" });
      if (await select.isVisible().catch(() => false)) await select.click();
      await page.getByRole("checkbox", { name: "Select Milk" }).click();
      await page.getByRole("checkbox", { name: "Select Eggs" }).click();
      await page
        .getByRole("toolbar", { name: "Bulk actions" })
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete cards", exact: true })
        .click();
    },
  },
  {
    id: "pantryMerge",
    kind: "pantryMerge",
    label: "merge two Milk rows in Pantry",
    noticeMessage: "Pantry merge (2 items) is kept for Undo for 24 hours.",
    noticeAction: "Undo merge",
    recoveryLabel: "Pantry merge (2 items)",
    recoveryRestores: "2 Pantry items split back into separate rows",
    restore: () => ({
      exactItemIds: ["milk", "milk-2"],
      items: [
        { id: "milk", quantity: 1 },
        { id: "milk-2", quantity: 2 },
      ],
    }),
    otherRoute: "/week",
    prepare: async (page, now) => {
      const earliest = new Date(now + 2 * DAY).toISOString();
      const later = new Date(now + 7 * DAY).toISOString();
      await openWith(page, now, "/pantry", [
        makeScenarioItem(new Date(now), {
          id: "milk",
          title: "Milk",
          unit: "L",
          quantity: 1,
          expiresAt: earliest,
        }),
        makeScenarioItem(new Date(now), {
          id: "milk-2",
          title: "Milk",
          unit: "L",
          quantity: 2,
          expiresAt: later,
        }),
      ]);
      await expect(
        page.getByRole("button", { name: "Preview merge for Milk" }),
      ).toBeVisible();
    },
    act: async (page) => {
      await page.getByRole("button", { name: "Preview merge for Milk" }).click();
      const dialog = page.locator("dialog[open]");
      await expect(dialog.getByRole("heading", { name: "Preview Pantry merge" })).toBeVisible();
      await dialog.getByRole("button", { name: "Merge 2 items" }).click();
      await expect(page.getByRole("button", { name: "Undo merge" })).toBeVisible();
    },
  },
];
