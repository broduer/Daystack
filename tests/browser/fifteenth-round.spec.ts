import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, toDateInputValue } from "../../lib/dates";
import { STORAGE_KEY, emptyReset, serializeBackup, type BackupExtras } from "../../lib/storage";
import type { Item } from "../../lib/types";
import { DELETED_CARDS_STORAGE_KEY, deletedCardMark } from "../../lib/deleted-cards";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.context().addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_fifteenth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_fifteenth_round_seeded", "1");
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

const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const folderPanel = (page: Page) => page.getByRole("group", { name: "Backup folder" });
const openDialog = (page: Page) => page.locator("dialog[open]");
const dailyName = (day: Date, copy = "") => `daystack-auto-${toDateInputValue(day)}${copy}.json`;
const backup = (day: Date, items: Item[], device: string | null = null, extras: BackupExtras = {}) => serializeBackup({ items, reset: emptyReset(day) }, day, { device, ...extras });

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

const items = (page: Page) => page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)!).items as Item[], STORAGE_KEY);
const OTHER = "otherdevice1";

const PASSWORD = "three green apples";

function readFolder(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
    for (let attempt = 0; ; attempt += 1) {
      try {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups") as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemFileHandle> };
        const found: Record<string, string> = {};
        for await (const file of folder.values()) found[file.name] = await (await file.getFile()).text();
        return found;
      } catch (error) {
        // A write swaps today's file for a moment, so the folder or file can be missing briefly.
        if (attempt >= 20) throw error;
        await sleep(25);
      }
    }
  });
}

async function setPassword(page: Page, password = PASSWORD): Promise<void> {
  const group = page.getByRole("group", { name: "Backup password" });
  await group.getByRole("button", { name: /Set a password|Change password/ }).click();
  const dialog = openDialog(page);
  await dialog.getByLabel("New password").fill(password);
  await dialog.getByLabel("Type it again").fill(password);
  await dialog.getByLabel(/I understand/).check();
  await dialog.getByRole("button", { name: /^(Set|Change) password$/ }).click();
  await expect(openDialog(page)).toHaveCount(0);
  await expect(group).toContainText("Backup password is on");
}

const choosePlainFile = (page: Page, name: string, text: string) =>
  page.locator('input[type="file"][accept*=".json"]').last().setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });

test("locks new backups with a password, and opens them only with it", async ({ page }) => {
  const now = new Date();
  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "milk", title: "Secret milk" })]);
  await expect(panel).toContainText("Last file:");
  expect((await readFolder(page))[dailyName(now)]).toContain("Secret milk");

  // The warning is plain, and the form says what is wrong.
  await page.getByRole("button", { name: "Set a password" }).click();
  let dialog = openDialog(page);
  await expect(dialog.getByRole("note")).toContainText("If you lose this password, the backups made with it are lost too.");
  const save = dialog.getByRole("button", { name: "Set password" });
  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Type a password.");
  await dialog.getByLabel("New password").fill("short");
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("at least 10");
  await dialog.getByLabel("New password").fill(PASSWORD);
  await dialog.getByLabel("Type it again").fill("three green pears");
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("not the same");
  await dialog.getByLabel("Type it again").fill(PASSWORD);
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("Tick the box");
  await expectTapTargets(dialog);
  expect(await fitsWidth(page)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await setPassword(page);

  // Today's folder file is locked at once.
  const locked = (await readFolder(page))[dailyName(now)]!;
  expect(locked).toContain('"daystackProtected": 1');
  expect(locked).not.toContain("Secret");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const exported = await readFile(await (await download).path(), "utf8");
  await expect(page.getByText("It opens only with your password.")).toBeVisible();
  expect(exported).not.toContain("Secret");

  // The password is nowhere in the browser's storage as text.
  await page.reload();
  expect(await page.evaluate(() => JSON.stringify({ ...window.localStorage }))).not.toContain(PASSWORD);
  await choosePlainFile(page, "my-backup.json", exported);
  dialog = openDialog(page);
  await expect(dialog).toContainText("This backup has a password");
  const open = dialog.getByRole("button", { name: "Open backup" });
  await open.click();
  await expect(dialog.getByRole("alert")).toHaveText("Type the password first.");
  await dialog.getByLabel("Password", { exact: true }).fill("Three green apples");
  await open.click();
  await expect(dialog.getByRole("alert")).toContainText("That password does not open this file.");
  await expectTapTargets(dialog);
  await dialog.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await dialog.getByLabel("Password", { exact: true }).press("Enter");
  await expect(openDialog(page)).toContainText("Restore this backup?");
  await expect(openDialog(page)).toContainText("has 1 card");
  await openDialog(page).getByRole("button", { name: "Cancel" }).click();

  // Cut off: said plainly, and nothing opens.
  await choosePlainFile(page, "cut.json", exported.slice(0, 900));
  await expect(page.getByText("This backup is damaged")).toBeVisible();
  await expect(openDialog(page)).toHaveCount(0);

  // A file without a password opens without a question.
  await choosePlainFile(page, "plain.json", backup(now, [makeScenarioItem(now, { id: "soup", title: "Soup" })]));
  await expect(openDialog(page)).toContainText("Restore this backup?");
  await openDialog(page).getByRole("button", { name: "Cancel" }).click();

  // Without the password again, new files are open.
  await page.getByRole("button", { name: "Stop using it" }).click();
  await openDialog(page).getByRole("button", { name: "Stop using it" }).click();
  await expect(page.getByRole("button", { name: "Set a password" })).toBeVisible();
  await folderPanel(page).getByRole("button", { name: "Save now" }).click();
  await expect.poll(async () => (await readFolder(page))[dailyName(now)]).toContain("Secret milk");
});

test("saves nothing when the key for the password is gone", async ({ page }) => {
  const now = new Date();
  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "milk", title: "Secret milk" })]);
  await setPassword(page);
  await page.evaluate(() => new Promise((done) => { const request = indexedDB.deleteDatabase("daystack-backup-password"); request.onsuccess = done; }));
  await page.reload();
  await expect(page.getByRole("group", { name: "Backup password" })).toContainText("This browser lost the key");
  await page.getByRole("button", { name: "Export backup" }).click();
  await expect(page.getByText("Could not lock the backup")).toBeVisible();
  await panel.getByRole("button", { name: "Save now" }).click();
  await expect(panel).toContainText("could not be saved");
  expect((await readFolder(page))[dailyName(now)]).not.toContain("Secret");
  await setPassword(page);
  await expect(panel).not.toContainText("could not be saved");
});

test("checks the newest backup and says what it holds", async ({ page, browser, baseURL }) => {
  const now = new Date();
  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "milk", title: "Milk" }), makeScenarioItem(now, { id: "done", title: "Old", status: "done", completedAt: now.toISOString() })]);
  const group = panel.getByRole("group", { name: "Backup check" });
  const check = group.getByRole("button", { name: "Check newest backup" });
  const result = group.getByRole("status");
  await expect(group).toContainText("See if your newest backup can really be restored.");
  await check.click();
  await expect(result).toContainText("This backup can be restored");
  await expect(result).toContainText("2 cards (1 open) and");
  await expect(result).toContainText("This device,");
  await expectTapTargets(group);

  // A file locked here is checked without a question.
  await setPassword(page);
  await check.click();
  await expect(result).toContainText("It opens only with its password.");
  await expect(openDialog(page)).toHaveCount(0);

  // A newer file locked with another device's password asks for it first.
  const other = await (await browser.newContext({ baseURL })).newPage();
  await openWeek(other, now, [makeScenarioItem(now, { id: "tea", title: "Tea" })]);
  await setPassword(other, "another green apple");
  const lockedOther = (await readFolder(other))[dailyName(now)]!;
  expect(lockedOther).toContain('"daystackProtected": 1');
  await putFiles(page, { [dailyName(addDays(now, 1))]: lockedOther });
  await check.click();
  let dialog = openDialog(page);
  await expect(dialog).toContainText("This backup has a password");
  await dialog.getByLabel("Password", { exact: true }).fill("not the password");
  await dialog.getByRole("button", { name: "Open backup" }).click();
  await expect(dialog.getByRole("alert")).toContainText("That password does not open this file.");
  await dialog.getByLabel("Password", { exact: true }).fill("another green apple");
  await dialog.getByRole("button", { name: "Open backup" }).click();
  await expect(openDialog(page)).toHaveCount(0);
  await expect(result).toContainText("This backup can be restored");
  await expect(result).toContainText("It opens only with its password.");
  await other.context().close();

  // A newer file that is cut off is called out. The result stays after a reload.
  const later = backup(addDays(now, 1), [makeScenarioItem(now, { id: "soup", title: "Soup" })], OTHER, { deviceName: "Phone" });
  await putFiles(page, { [dailyName(addDays(now, 1))]: later.slice(0, 1500) });
  await check.click();
  await expect(result).toContainText("cannot be restored");
  await expect(result).toContainText("Phone,");
  await page.reload();
  await expect(result).toContainText("cannot be restored");
  expect((await items(page)).map((item) => item.id)).toEqual(["milk", "done"]);
  expect(await fitsWidth(page)).toBe(true);
});

test("finishes and deletes the same cards as the other device, after a preview", async ({ page }) => {
  const now = new Date();
  const card = (id: string, title: string, more: Partial<Item> = {}) => makeScenarioItem(now, { id, title, ...more });
  const mine = [card("rent", "Rent"), card("milk", "Milk"), card("soup", "Soup")];
  const panel = await openWeek(page, now, mine, {
    [dailyName(addDays(now, -1))]: backup(addDays(now, -1), [{ ...mine[0]!, status: "done", completedAt: addDays(now, -1).toISOString() }, mine[2]!], OTHER, { deviceName: "Phone", deletedCards: [deletedCardMark("milk")] }),
  });
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await panel.getByRole("group", { name: "Phone" }).getByRole("button", { name: "Add what is missing" }).click();
  const dialog = openDialog(page);
  await expect(dialog).toContainText("Add from Phone?");
  const changes = dialog.getByRole("region", { name: "1 finished and 1 deleted on Phone" });
  await expect(changes).toContainText("Finished there on");
  await expect(changes).toContainText("Deleted there. Still open here.");
  // Nothing is picked at first.
  await expect(dialog.getByRole("button", { name: "Add chosen" })).toBeDisabled();
  await changes.getByRole("button", { name: "Do the same here for all 2" }).click();
  await expect(dialog.getByRole("region", { name: "What will change" })).toContainText("Removed (1)");
  await expect(dialog.getByRole("region", { name: "What will change" })).toContainText("Changed (1)");
  expect((await items(page)).length).toBe(3);
  await expectTapTargets(dialog);
  expect(await fitsWidth(page)).toBe(true);
  // One card can still be kept.
  await changes.getByRole("group", { name: "Milk here" }).getByRole("button", { name: "Keep" }).click();
  await expect(dialog.getByRole("region", { name: "What will change" })).not.toContainText("Removed");
  await changes.getByRole("group", { name: "Milk here" }).getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Save choices" }).click();
  await expect.poll(async () => (await items(page)).map((item) => [item.id, item.status])).toEqual([["rent", "done"], ["soup", "open"]]);
  await expect(panel.getByRole("status", { name: "Added from another device" })).toContainText("Deleted here too: Milk");
  // It stays deleted here as well.
  expect(await page.evaluate((key) => window.localStorage.getItem(key), DELETED_CARDS_STORAGE_KEY)).toContain(deletedCardMark("milk"));

  await page.goto("/settings");
  await page.getByRole("button", { name: "Undo restore" }).first().click();
  await expect.poll(async () => (await items(page)).map((item) => [item.id, item.status])).toEqual([["rent", "open"], ["milk", "open"], ["soup", "open"]]);
});

test("uses the names of the devices, also for a file with a password", async ({ page, browser, baseURL }) => {
  const now = new Date();
  const other = await (await browser.newContext({ baseURL })).newPage();
  const theirs = await openWeek(other, now, [makeScenarioItem(now, { id: "rent", title: "Rent", amount: 950, category: "Money" })]);
  await theirs.getByRole("button", { name: "Name this device" }).click();
  await theirs.getByLabel("Name this device").fill("  Kitchen   tablet ");
  await theirs.getByRole("button", { name: "Save name" }).click();
  await expect(theirs.getByRole("group", { name: "This device" })).toContainText("This device: Kitchen tablet");
  await expect.poll(async () => (await readFolder(other))[dailyName(now)]).toContain('"deviceName": "Kitchen tablet"');
  await setPassword(other);
  const locked = (await readFolder(other))[dailyName(now)]!;
  expect(locked).not.toContain("Kitchen");

  const panel = await openWeek(page, now, [makeScenarioItem(now, { id: "rent", title: "Rent", amount: 900, category: "Money" })], { [dailyName(addDays(now, 1))]: locked });
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await panel.getByRole("group", { name: "Other device" }).getByRole("button", { name: "Add what is missing" }).click();
  await openDialog(page).getByLabel("Password", { exact: true }).fill(PASSWORD);
  await openDialog(page).getByRole("button", { name: "Open backup" }).click();
  await expect(openDialog(page)).toContainText("Add from Kitchen tablet?");
  await expect(openDialog(page).getByRole("button", { name: /^Kitchen tablet/ })).toContainText("Amount: $950");
  await openDialog(page).getByRole("button", { name: "Cancel" }).click();

  // The name is known from now on, and another one can be chosen here.
  const group = panel.getByRole("group", { name: "Kitchen tablet" });
  await group.getByRole("button", { name: /Change the name/ }).click();
  await group.getByLabel("Name the other device").fill("Tablet");
  await group.getByRole("button", { name: "Save name" }).click();
  await expect(panel.getByRole("group", { name: "Tablet", exact: true })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Saved backup files" })).toContainText("Tablet");
  // The password was typed once since the page opened, so it is not asked again.
  await panel.getByRole("group", { name: "Tablet", exact: true }).getByRole("button", { name: "Add what is missing" }).click();
  await expect(openDialog(page)).toContainText("Add from Tablet?");
  await expect(openDialog(page)).not.toContainText("other device");
  await openDialog(page).getByRole("button", { name: "Cancel" }).click();
  // A name removed here stays removed, even after the files are read again.
  const tablet = panel.getByRole("group", { name: "Tablet", exact: true });
  await tablet.getByRole("button", { name: /Change the name/ }).click();
  await tablet.getByLabel("Name the other device").fill("");
  await tablet.getByRole("button", { name: "Save name" }).click();
  const unnamed = panel.getByRole("group", { name: "Other device" });
  await expect(unnamed).toBeVisible();
  await expect(panel.getByRole("list", { name: "Saved backup files" })).not.toContainText("Tablet");
  await unnamed.getByRole("button", { name: "Add what is missing" }).click();
  await expect(openDialog(page)).toContainText("Add from the other device?");
  await expect(openDialog(page)).not.toContainText("Tablet");
  await openDialog(page).getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await panel.getByRole("button", { name: "Show saved files" }).click();
  await expect(panel.getByRole("group", { name: "Other device" })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Saved backup files" })).not.toContainText("Tablet");
  expect(await fitsWidth(page)).toBe(true);
  await other.context().close();
});
