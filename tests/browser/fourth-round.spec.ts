import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, endOfDay, formatShortDate, toDateInputValue } from "../../lib/dates";
import { REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog } from "../../lib/review-log";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

function toastCard(page: Page, title: string): Locator {
  return page.locator("[data-toast-announce]").filter({ hasText: title });
}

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

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

test("week plan adds any stocked food and removes a planned row by hand with one Undo copy each at 390px", async ({
  page,
}) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  const now = new Date();
  const items = [
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      locationHint: "Cupboard",
      unit: "box",
      quantity: 1,
      expiresAt: addDays(now, 2).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "rice",
      title: "Rice",
      locationHint: "Cupboard",
      unit: "bag",
      quantity: 2,
      expiresAt: addDays(now, 20).toISOString(),
    }),
  ];
  await seedRaw(page, buildKeptUndoBaseStorage(now, items), "daystack_fourth_round_plan_seeded");
  await page.goto("/pantry");

  const planButton = page.getByRole("button", { name: "Plan use-it-up week" });
  await planButton.scrollIntoViewIfNeeded();
  await planButton.click();
  await expect(toastCard(page, "Use-it-up week planned · 1 row")).toBeVisible();

  const pastaDay = page
    .locator("[data-week-plan-day]")
    .filter({ has: page.locator('[data-week-plan-row="pasta"]') });
  const dayKey = await pastaDay.getAttribute("data-week-plan-day");
  if (!dayKey) throw new Error("missing planned day key");

  // The add form starts disabled, then accepts any stocked food, including rice that is not expiring soon.
  const addSection = page.locator("[data-week-plan-add]");
  await addSection.scrollIntoViewIfNeeded();
  const addButton = page.getByRole("button", { name: "Add row to plan" });
  await expect(addButton).toBeDisabled();
  const foodSelect = page.getByLabel("Food to add to the plan");
  const daySelect = page.getByLabel("Day for the added food");
  await expect(foodSelect.locator("option", { hasText: "Rice · Expires in" })).toHaveCount(1);
  await foodSelect.selectOption("rice");
  await daySelect.selectOption(dayKey);
  await expect(addButton).toBeEnabled();
  const addBox = await addButton.boundingBox();
  expect(addBox?.height).toBeGreaterThanOrEqual(44);

  // The add button is keyboard reachable and works with Enter.
  await addButton.focus();
  await page.keyboard.press("Enter");
  const addedToast = toastCard(page, "Added to plan · Rice");
  await expect(addedToast).toBeVisible();
  await expect(addedToast).toContainText("now plans this row.");
  await expect(pastaDay.locator('[data-week-plan-row="rice"]')).toBeVisible();
  await expect(page.getByText("Needs Frozen vegetables", { exact: true })).toBeVisible();
  const storedPlan = async () =>
    page.evaluate(() => JSON.parse(window.localStorage.getItem("daystack:pantry-week-plan:v1") ?? "{}"));
  expect((await storedPlan()).days[dayKey]).toEqual(["pasta", "rice"]);
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();

  await addedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Week plan undone").last()).toBeVisible();
  await expect(page.locator('[data-week-plan-row="rice"]')).toHaveCount(0);
  expect((await storedPlan()).days[dayKey]).toEqual(["pasta"]);

  // Remove the planned row with a 44px keyboard-reachable button, then Undo brings it back.
  const removeButton = page.getByRole("button", { name: /Remove Pasta from/ });
  await removeButton.scrollIntoViewIfNeeded();
  const removeBox = await removeButton.boundingBox();
  expect(removeBox?.height).toBeGreaterThanOrEqual(44);
  await removeButton.focus();
  await page.keyboard.press("Enter");
  const removedToast = toastCard(page, "Removed from plan · Pasta");
  await expect(removedToast).toBeVisible();
  await expect(removedToast).toContainText("no longer plans this row.");
  await expect(page.locator('[data-week-plan-row="pasta"]')).toHaveCount(0);
  expect((await storedPlan()).days[dayKey]).toBeUndefined();
  await expect(page.getByRole("button", { name: "Undo week plan" })).toBeVisible();

  await removedToast.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(toastCard(page, "Week plan undone").last()).toBeVisible();
  await expect(page.locator('[data-week-plan-row="pasta"]')).toBeVisible();
  expect((await storedPlan()).days[dayKey]).toEqual(["pasta"]);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("week digest copies plain text, saves up to four digests locally, and removes with Undo at 390px", async ({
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
      dueAt: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17).toISOString(),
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
  await page.addInitScript(() => {
    const holder = window as Window & { __copiedDigest?: string };
    holder.__copiedDigest = "";
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            holder.__copiedDigest = text;
          },
        },
      });
    } catch {
      // The legacy copy path still covers browsers that lock navigator.clipboard.
    }
  });
  await seedRaw(
    page,
    {
      ...buildKeptUndoBaseStorage(now, items),
      [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog(log),
    },
    "daystack_fourth_round_digest_seeded",
  );
  await page.goto("/week");
  await page.getByRole("button", { name: "Open week digest print sheet" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByRole("heading", { name: "Week digest print sheet" })).toBeVisible();
  await expect(dialog).toContainText("0 of 4");

  const copyButton = dialog.getByRole("button", { name: "Copy as text", exact: true });
  const saveButton = dialog.getByRole("button", { name: "Save digest", exact: true });
  await expect.poll(async () => (await copyButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => (await saveButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await copyButton.click();
  await expect(toastCard(page, "Digest copied")).toBeVisible();
  const copiedStatus = dialog.locator('[data-week-digest-status="success"]');
  await expect(copiedStatus).toContainText("Digest copied");
  await expect.poll(async () => await page.evaluate(() => document.activeElement?.getAttribute("data-week-digest-status"))).toBe("success");
  const copied = await page.evaluate(
    () => (window as Window & { __copiedDigest?: string }).__copiedDigest ?? "",
  );
  expect(copied).toContain("Daystack week digest");
  expect(copied).toContain("Overdue (1)");
  expect(copied).toContain("- Overdue bill: Overdue by 1 day");
  expect(copied).toContain("Due this week (1)");
  expect(copied).toContain("Loops closed (1)");
  expect(copied).toContain("$12.50 estimated food saved from waste.");
  expect(copied).toContain("Move log (1)");
  expect(copied).not.toMatch(/https?:\/\//);

  const storedArchive = async () =>
    page.evaluate(() => {
      const raw = window.localStorage.getItem("daystack:week-digest-archive:v1");
      return raw ? (JSON.parse(raw) as { entries?: Array<{ digest?: { rangeLabel?: string } }> }) : null;
    });

  await saveButton.click();
  await expect(toastCard(page, "Digest saved")).toContainText("up to 4 weekly digests");
  await expect(dialog.locator("[data-week-digest-status]")).toContainText("Digest saved");
  await expect(dialog).toContainText("1 of 4");
  await expect(dialog).toContainText("This week");
  await expect(dialog).toContainText("1 overdue · 1 due · 1 loop closed · $12.50 saved · 1 move");
  expect((await storedArchive())?.entries).toHaveLength(1);
  expect((await storedArchive())?.entries?.[0]?.digest?.rangeLabel).toBeTruthy();

  // Saving again replaces the same week instead of adding another row.
  await saveButton.click();
  await expect(toastCard(page, "Digest updated")).toBeVisible();
  await expect(dialog.locator("[data-week-digest-status]")).toContainText("Digest updated");
  await expect(dialog.locator("[data-week-digest-archive-entry]")).toHaveCount(1);
  expect((await storedArchive())?.entries).toHaveLength(1);

  // Close, reload, and open again: the saved digest is still there.
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Open week digest print sheet" }).click();
  const reloaded = page.locator("dialog[open]");
  await expect(reloaded).toContainText("1 of 4");
  await expect(reloaded.locator("[data-week-digest-archive-entry]")).toHaveCount(1);

  // Remove the saved digest with a 44px button, then use the inline Undo inside the sheet.
  const removeButton = reloaded.getByRole("button", { name: /Remove saved digest for/ });
  await expect.poll(async () => (await removeButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await removeButton.click();
  await expect(toastCard(page, "Saved digest removed")).toBeVisible();
  await expect(reloaded.locator("[data-week-digest-status]")).toContainText("removed");
  await expect(reloaded.locator("[data-week-digest-archive-entry]")).toHaveCount(0);
  expect((await storedArchive())?.entries).toHaveLength(0);
  const undoRow = reloaded.locator("[data-week-digest-undo]");
  await expect(undoRow).toContainText("from the archive");
  const undoButton = undoRow.getByRole("button", { name: "Undo removing saved digest" });
  await expect.poll(async () => (await undoButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
    "Undo removing saved digest",
  );
  await undoButton.click();
  await expect(toastCard(page, "Saved digest restored")).toBeVisible();
  await expect(reloaded.locator("[data-week-digest-status]")).toContainText("restored");
  await expect(reloaded.locator("[data-week-digest-undo]")).toHaveCount(0);
  await expect(reloaded.locator("[data-week-digest-archive-entry]")).toHaveCount(1);
  expect((await storedArchive())?.entries).toHaveLength(1);
  expect(await noHorizontalOverflow(page)).toBe(true);
});

test("repeating cards show Finished N times with the last date and count Done copies at 390px", async ({
  page,
}) => {
  const now = new Date();
  const lastDoneAt = addDays(now, -7).toISOString();
  const items = [
    makeScenarioItem(now, {
      id: "plants-done-1",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      status: "done",
      completedAt: addDays(now, -14).toISOString(),
      dueAt: null,
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "plants-done-2",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      status: "done",
      completedAt: lastDoneAt,
      dueAt: null,
      expiresAt: null,
    }),
    // A plain done card with the same title must not add to the repeat count.
    makeScenarioItem(now, {
      id: "plants-plain-done",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "none",
      status: "done",
      completedAt: addDays(now, -1).toISOString(),
      dueAt: null,
      expiresAt: null,
    }),
    makeScenarioItem(now, {
      id: "plants",
      title: "Water the plants",
      category: "Home",
      repeatCycle: "weekly",
      dueAt: endOfDay(now).toISOString(),
      dueTime: "17:00",
      lastDoneAt,
      expiresAt: null,
    }),
  ];
  await seedRaw(page, buildKeptUndoBaseStorage(now, items), "daystack_fourth_round_finish_seeded");
  await page.goto("/");

  const card = page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Water the plants", exact: true }) })
    .first();
  await card.scrollIntoViewIfNeeded();
  await expect(card).toBeVisible();
  const finishLine = card.locator("[data-repeat-finish-count]");
  await expect(finishLine).toHaveText(`Finished 2 times · Last ${formatShortDate(addDays(now, -7))}`);
  await expect(finishLine).toBeVisible();
  await expect(card.locator("[data-repeat-summary]")).toContainText("Last done:");

  // Complete the active copy: the series now has three done repeating copies,
  // and the new active card shows the updated count and today's date.
  await card.getByRole("button", { name: "Done", exact: true }).click();
  await expect(toastCard(page, "Done").first()).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const raw = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
          items?: Array<{ title?: string; status?: string; repeatCycle?: string }>;
        };
        return (raw.items ?? []).filter(
          (item) =>
            item.title === "Water the plants" &&
            item.status === "done" &&
            item.repeatCycle !== "none",
        ).length;
      }),
    )
    .toBe(3);

  await page.goto("/search?q=Water%20the%20plants&status=active");
  const activeCard = page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Water the plants", exact: true }) })
    .first();
  await expect(activeCard).toBeVisible();
  await expect(activeCard.locator("[data-repeat-finish-count]")).toHaveText(
    `Finished 3 times · Last ${formatShortDate(now)}`,
  );
  expect(await noHorizontalOverflow(page)).toBe(true);
});
