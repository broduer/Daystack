import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, toDateInputValue } from "../../lib/dates";
import { STORAGE_KEY, emptyReset, serializeBackup } from "../../lib/storage";
import { KEPT_UNDO_KEYS } from "../../lib/kept-undo-keys";
import type { Item } from "../../lib/types";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_thirteenth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_thirteenth_round_seeded", "1");
  }, storage);
}

/** A real folder from the browser's private file area; only the picker and permission answers are stand-ins. */
async function useTestFolder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const flags = window.sessionStorage;
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle("My backups", { create: true }),
    });
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => flags.getItem("permission") ?? "granted",
      requestPermission: async () => {
        flags.setItem("asked", "1");
        const answer = flags.getItem("answer") ?? "granted";
        flags.setItem("permission", answer);
        return answer;
      },
    });
  });
}

const setFlag = (page: Page, name: string, value: string) => page.evaluate(([key, next]) => window.sessionStorage.setItem(key!, next!), [name, value]);
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const folderPanel = (page: Page) => page.getByRole("group", { name: "Backup folder" });
const openDialog = (page: Page) => page.locator("dialog[open]");
const dailyName = (day: Date, copy = "") => `daystack-auto-${toDateInputValue(day)}${copy}.json`;
const titles = (page: Page) => page.evaluate((key) => (JSON.parse(window.localStorage.getItem(key)!).items as { title: string }[]).map((item) => item.title), STORAGE_KEY);
const backup = (day: Date, items: Item[], device: string | null = null) => serializeBackup({ items, reset: emptyReset(day) }, day, { device });

function putFiles(page: Page, files: Record<string, string>): Promise<void> {
  return page.evaluate(async (entries) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups", { create: true });
    for (const [name, text] of Object.entries(entries)) {
      const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
      await writer.write(text);
      await writer.close();
    }
  }, files);
}

function fileNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups");
    const names: string[] = [];
    for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    return names.sort();
  });
}

async function expectTapTargets(scope: Locator): Promise<void> {
  for (const button of await scope.getByRole("button").all()) await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
}

async function openWeek(page: Page, now: Date, items: Item[], files: Record<string, string> = {}): Promise<Locator> {
  await useTestFolder(page);
  await seedRaw(page, buildKeptUndoBaseStorage(now, items));
  await page.goto("/week");
  await putFiles(page, files);
  const panel = folderPanel(page);
  await panel.getByRole("button", { name: "Choose folder" }).click();
  await expect(panel).toContainText("Last file:");
  return panel;
}

test("lists the saved files by date and opens one in the restore preview", async ({ page }) => {
  const now = new Date();
  const yesterday = addDays(now, -1);
  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "milk", title: "Milk" })], {
    [dailyName(yesterday)]: backup(yesterday, [makeScenarioItem(now, { id: "soup", title: "Soup" })]),
    [dailyName(addDays(now, -2))]: backup(addDays(now, -2), []).slice(0, 90),
    "taxes.json": "{}",
  });
  await panel.getByRole("button", { name: "Show saved files" }).click();
  const rows = panel.getByRole("list", { name: "Saved backup files" }).getByRole("button");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("This device");
  await expect(rows.nth(1)).toContainText("Daily file");
  await expectTapTargets(panel);
  expect(await fitsWidth(page)).toBe(true);

  // A file too damaged to read changes nothing and says so.
  await rows.nth(2).click();
  await expect(page.getByText("Could not restore that file")).toBeVisible();
  await expect(openDialog(page)).toHaveCount(0);

  await rows.nth(1).click();
  await expect(openDialog(page)).toContainText("Restore this backup?");
  await expect(openDialog(page)).toContainText(dailyName(yesterday));
  expect(await titles(page)).toEqual(["Milk"]);
  await openDialog(page).getByRole("button", { name: "Restore backup" }).click();
  await expect.poll(() => titles(page)).toEqual(["Soup"]);
});

test("recovers the readable part of a cut-off file, and explains a file that is gone", async ({ page }) => {
  const now = new Date();
  const yesterday = addDays(now, -1);
  const text = backup(yesterday, [makeScenarioItem(now, { id: "soup", title: "Soup" }), makeScenarioItem(now, { id: "rice", title: "Rice" })]);
  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "milk", title: "Milk" })], {
    [dailyName(yesterday)]: text.slice(0, text.indexOf('"Rice"')),
    [dailyName(addDays(now, -2))]: backup(addDays(now, -2), []),
  });
  await panel.getByRole("button", { name: "Show saved files" }).click();
  const rows = panel.getByRole("list", { name: "Saved backup files" }).getByRole("button");
  await rows.nth(1).click();
  await expect(openDialog(page)).toContainText("Recover data from this file?");
  await openDialog(page).getByRole("button", { name: "Restore chosen" }).click();
  await expect.poll(() => titles(page)).toEqual(["Milk", "Soup"]);

  await page.evaluate(async (name) => {
    await (await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups")).removeEntry(name);
  }, dailyName(addDays(now, -2)));
  await rows.nth(2).click();
  await expect(page.getByText("That file is no longer in the folder")).toBeVisible();
  await expect(rows).toHaveCount(2);
});

test("asks for the folder again when access was taken away", async ({ page }) => {
  const now = new Date();
  const panel = await openWeek(page, now, [makeScenarioItem(now)]);
  await setFlag(page, "permission", "prompt");
  await setFlag(page, "answer", "denied");
  await page.reload();
  expect(await page.evaluate(() => window.sessionStorage.getItem("asked"))).toBeNull();
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await expect(page.getByText("Access was refused")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Allow access" })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Saved backup files" })).toHaveCount(0);

  await setFlag(page, "permission", "prompt");
  await setFlag(page, "answer", "granted");
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await expect(panel.getByRole("list", { name: "Saved backup files" }).getByRole("button")).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Save now" })).toBeVisible();
});

test("shows what a tidy deletes first, and only deletes old Daystack files", async ({ page }) => {
  const now = new Date();
  // Two whole months back, so both old files are in one month and past the 30 days.
  const month = new Date(now.getFullYear(), now.getMonth() - 2, 1, 9);
  const [first, second] = [addDays(month, 3), addDays(month, 9)];
  const files = {
    [dailyName(first)]: backup(first, []),
    [dailyName(second)]: backup(second, []),
    [dailyName(addDays(now, -5))]: backup(addDays(now, -5), []),
    [`daystack-backup-${toDateInputValue(first)}.json`]: backup(first, []),
    "photo list.json": "[]",
  };
  const all = [...Object.keys(files), dailyName(now)].sort();
  const panel = await openWeek(page, now, [makeScenarioItem(now)], files);
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await panel.getByRole("button", { name: "Tidy folder" }).click();
  const list = openDialog(page).getByRole("list", { name: "Files to delete" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText(dailyName(first));
  await expectTapTargets(openDialog(page));
  await openDialog(page).getByRole("button", { name: "Keep all" }).click();
  expect(await fileNames(page)).toEqual(all);

  await panel.getByRole("button", { name: "Tidy folder" }).click();
  await openDialog(page).getByRole("button", { name: "Delete 1 file" }).click();
  await expect(page.getByText("Deleted 1 file", { exact: true })).toBeVisible();
  expect(await fileNames(page)).toEqual(all.filter((name) => name !== dailyName(first)));

  await panel.getByRole("button", { name: "Tidy folder" }).click();
  await expect(openDialog(page)).toContainText("Nothing to tidy");
});

test("adds only what is missing from the other device, says what, and can be undone", async ({ page }) => {
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk" });
  const panel = await openWeek(page, now, [milk], {
    [dailyName(addDays(now, -1))]: backup(addDays(now, -1), [makeScenarioItem(now, { id: "old", title: "Older file" })], "otherdevice1"),
    [dailyName(now)]: backup(now, [{ ...milk, title: "Milk on the phone" }, makeScenarioItem(now, { id: "soup", title: "Soup" })], "otherdevice1"),
  });
  // Today's name was taken by the other device, so this one wrote its own file.
  expect(await fileNames(page)).toContain(dailyName(now, "-2"));
  await panel.getByRole("button", { name: "Show saved files" }).click();
  const other = panel.getByRole("group", { name: "Other device" });
  await other.getByRole("button", { name: "Add what is missing" }).click();
  await expect(openDialog(page)).toContainText("Add from the other device?");
  await expect(openDialog(page)).toContainText("2 rows found. 1 can be added. 1 already here.");
  expect(await titles(page)).toEqual(["Milk"]);
  await openDialog(page).getByRole("button", { name: "Add chosen" }).click();
  await expect.poll(() => titles(page)).toEqual(["Milk", "Soup"]);
  await expect(panel.getByRole("status", { name: "Added from another device" })).toContainText("Cards: 1 added (Soup)");
  expect(await fitsWidth(page)).toBe(true);

  await other.getByRole("button", { name: "Add what is missing" }).click();
  // Nothing is missing any more; only the card that differs is left to look at.
  await expect(openDialog(page)).toContainText("1 card is different on each device");
  await expect(openDialog(page)).not.toContainText("can be added");
  await page.keyboard.press("Escape");
  await expect(openDialog(page)).toHaveCount(0);
  expect(await titles(page)).toEqual(["Milk", "Soup"]);

  await page.goto("/settings");
  await page.getByRole("button", { name: "Undo restore" }).first().click();
  await expect.poll(() => titles(page)).toEqual(["Milk"]);
});

test("explains how to connect a second device when there is no file from one", async ({ page }) => {
  const now = new Date();
  const panel = await openWeek(page, now, [makeScenarioItem(now)]);
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await expect(panel.getByRole("group", { name: "Other device" })).toContainText("No file from another device yet.");
});

test("shows how a bill's price changed", async ({ page }) => {
  const now = new Date();
  const bill = { category: "Money" as const, title: "Internet", quantity: 1 };
  await seedRaw(page, buildKeptUndoBaseStorage(now, [
    makeScenarioItem(now, { ...bill, id: "now", amount: 66, dueAt: addDays(now, 3).toISOString() }),
    makeScenarioItem(now, { ...bill, id: "last", amount: 60, status: "done", dueAt: addDays(now, -27).toISOString(), completedAt: addDays(now, -27).toISOString() }),
  ]));
  await page.goto("/vault");
  const summary = page.getByText("Up $6 from $60 last time (10%)");
  await expect(summary).toBeVisible();
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await summary.click();
  await expect(page.getByRole("list", { name: "Paid before" })).toContainText("$60");
  expect(await fitsWidth(page)).toBe(true);
});

test("suggests recipes for the food that expires first", async ({ page }) => {
  const now = new Date();
  const food = (id: string, title: string, days: number) => makeScenarioItem(now, { id, title, category: "Food", dueAt: null, expiresAt: addDays(now, days).toISOString() });
  await seedRaw(page, buildKeptUndoBaseStorage(now, [food("e", "Eggs", 5), food("c", "Cheddar", 20), food("s", "Salmon", 1), food("p", "Potatoes", 15), food("x", "Chicken", -2)]));
  await page.goto("/pantry");
  const section = page.getByRole("region", { name: "Cook what expires first" });
  await expect(section.getByRole("heading", { level: 3 }).first()).toHaveText("Baked fish and potatoes");
  await expect(section).toContainText("Salmon · Expires tomorrow");
  await expect(section).toContainText("You have everything");
  await expect(section).not.toContainText("Chicken");
  expect(await fitsWidth(page)).toBe(true);
});

test("keeps a change when the page closes right after the tap", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now, { id: "milk", title: "Milk" })]));
  await page.goto("/");
  // The Undo copy is written in the same task as the change, before the screen is drawn again.
  await page.evaluate(([cards, undo]) => {
    const write = Storage.prototype.setItem;
    const status = () => (JSON.parse(window.localStorage.getItem(cards!)!) as { items: { status: string }[] }).items[0]!.status;
    Storage.prototype.setItem = function (key: string, value: string) {
      write.call(this, key, value);
      if (key !== undo) return;
      const before = status();
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
      document.title = `${before} then ${status()}`;
    };
  }, [STORAGE_KEY, KEPT_UNDO_KEYS.cardSnooze]);
  await page.getByRole("button", { name: "Snooze Milk until tomorrow morning" }).click();
  await expect(page).toHaveTitle("open then snoozed");
});
