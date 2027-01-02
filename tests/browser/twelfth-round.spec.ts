import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, toDateInputValue } from "../../lib/dates";
import { FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal } from "../../lib/focus-goal";
import { FOCUS_LOG_STORAGE_KEY } from "../../lib/focus-log";
import { SAVED_SEARCHES_STORAGE_KEY, makeSavedSearch } from "../../lib/saved-searches";
import { defaultSearchFilters } from "../../lib/search";
import { STORAGE_KEY, emptyReset, serializeBackup } from "../../lib/storage";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "../helpers/kept-undo-scenarios";

async function seedRaw(page: Page, storage: Record<string, string>): Promise<void> {
  await page.addInitScript((entries) => {
    if (window.localStorage.getItem("__daystack_twelfth_round_seeded")) return;
    window.localStorage.clear();
    for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
    window.localStorage.setItem("__daystack_twelfth_round_seeded", "1");
  }, storage);
}

/**
 * The system picker cannot be used in a test, so it returns a real folder from
 * the browser's private file area. Writing files and remembering the folder are
 * real; only the picker and the permission answers are stand-ins.
 */
async function useTestFolder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const flags = window.sessionStorage;
    const count = (name: string) => flags.setItem(name, String(Number(flags.getItem(name) ?? 0) + 1));
    Object.assign(window, {
      showDirectoryPicker: async () => {
        count("picker");
        const mode = flags.getItem("pick");
        if (mode) throw new DOMException("Stopped", mode);
        return (await navigator.storage.getDirectory()).getDirectoryHandle("My backups", { create: true });
      },
    });
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => flags.getItem("permission") ?? "granted",
      requestPermission: async () => {
        count("asked");
        const answer = flags.getItem("answer") ?? "granted";
        flags.setItem("permission", answer);
        return answer;
      },
    });
  });
}

const setFlag = (page: Page, name: string, value: string) => page.evaluate(([key, next]) => window.sessionStorage.setItem(key!, next!), [name, value]);
const getFlag = (page: Page, name: string) => page.evaluate((key) => window.sessionStorage.getItem(key), name);
const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const read = (page: Page, key: string) => page.evaluate((name) => window.localStorage.getItem(name), key);
const folderPanel = (page: Page) => page.getByRole("group", { name: "Backup folder" });
const fileFor = (now: Date) => `daystack-auto-${toDateInputValue(now)}.json`;

function folderFiles(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups", { create: true });
    const files: Record<string, number> = {};
    for await (const [name, handle] of (folder as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) {
      files[name] = (JSON.parse(await (await handle.getFile()).text()) as { items: unknown[] }).items.length;
    }
    return files;
  });
}

async function expectTapTargets(scope: Locator): Promise<void> {
  // Dialogs grow a little while they open, so wait for the final size.
  for (const button of await scope.getByRole("button").all()) await expect.poll(async () => (await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
}

test("saves one backup file a day to a chosen folder", async ({ page }) => {
  const now = new Date();
  await useTestFolder(page);
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  const panel = folderPanel(page);
  await expectTapTargets(panel);
  await panel.getByRole("button", { name: "Choose folder" }).click();
  await expect(panel).toContainText("Saves one file a day to “My backups”");
  await expect(panel).toContainText(fileFor(now));
  await expect(page.getByRole("status", { name: "Backup status" })).toContainText("Last backup: today");
  expect(await folderFiles(page)).toEqual({ [fileFor(now)]: 1 });
  await expectTapTargets(panel);
  expect(await fitsWidth(page)).toBe(true);

  // The same day saves nothing more by itself, even after a reload.
  await page.evaluate(async (name) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("My backups");
    await folder.removeEntry(name);
  }, fileFor(now));
  await page.reload();
  await expect(panel).toContainText(fileFor(now));
  await page.waitForTimeout(500);
  expect(await folderFiles(page)).toEqual({});

  // The next day saves a new file without a click.
  const tomorrow = addDays(now, 1);
  await page.clock.setFixedTime(tomorrow);
  await page.reload();
  await expect(panel).toContainText(fileFor(tomorrow));
  expect(await folderFiles(page)).toEqual({ [fileFor(tomorrow)]: 1 });
  expect(await getFlag(page, "picker")).toBe("1");

  await panel.getByRole("button", { name: "Stop folder backups" }).click();
  await expect(panel.getByRole("button", { name: "Choose folder" })).toBeVisible();
  expect(Object.keys(await folderFiles(page))).toHaveLength(1);
});

test("changes nothing when the picker is closed or access is refused", async ({ page }) => {
  const now = new Date();
  await useTestFolder(page);
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  const panel = folderPanel(page);
  const choose = panel.getByRole("button", { name: "Choose folder" });

  await setFlag(page, "pick", "AbortError");
  await choose.click();
  await expect.poll(() => getFlag(page, "picker")).toBe("1");
  await expect(choose).toBeEnabled();

  await setFlag(page, "pick", "");
  await setFlag(page, "permission", "prompt");
  await setFlag(page, "answer", "denied");
  await choose.click();
  await expect(page.getByText("Access was refused")).toBeVisible();
  await expect(choose).toBeVisible();
  expect(await folderFiles(page)).toEqual({});
  await expect(page.getByRole("status", { name: "Backup status" })).toContainText("No backup yet");
});

test("asks again when the browser takes permission back, and respects a refusal", async ({ page }) => {
  const now = new Date();
  const tomorrow = addDays(now, 1);
  await useTestFolder(page);
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  const panel = folderPanel(page);
  await panel.getByRole("button", { name: "Choose folder" }).click();
  await expect(panel).toContainText(fileFor(now));

  await setFlag(page, "permission", "prompt");
  await setFlag(page, "answer", "denied");
  await page.clock.setFixedTime(tomorrow);
  await page.goto("/");
  await expect(page.getByText("Allow your backup folder")).toBeVisible();
  // The app never opens the browser's question without a click.
  expect(await getFlag(page, "asked")).toBeNull();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.getByText("Access was refused")).toBeVisible();
  expect(Object.keys(await folderFiles(page))).toEqual([fileFor(now)]);

  await page.goto("/week");
  await expect(panel).toContainText("new files are not being saved");
  await expect(page.getByText("Allow your backup folder")).toHaveCount(0);
  await expectTapTargets(panel);
  expect(await fitsWidth(page)).toBe(true);
  await setFlag(page, "permission", "prompt");
  await setFlag(page, "answer", "granted");
  await panel.getByRole("button", { name: "Allow access" }).click();
  await expect(panel).toContainText(fileFor(tomorrow));
  await expect(panel).not.toContainText("new files are not being saved");
  expect(Object.keys(await folderFiles(page)).sort()).toEqual([fileFor(now), fileFor(tomorrow)]);
});

test("explains when the browser cannot save to a folder", async ({ page }) => {
  const now = new Date();
  await page.addInitScript(() => { Object.assign(window, { showDirectoryPicker: undefined }); });
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  await expect(folderPanel(page)).toContainText("This browser cannot save to a folder by itself.");
  await expect(folderPanel(page).getByRole("button")).toHaveCount(0);
});

test("lets the person choose sections from a cut-off backup, and undoes it after a reload", async ({ page }) => {
  const now = new Date();
  const milk = makeScenarioItem(now, { id: "milk", title: "Milk" });
  const soup = makeScenarioItem(now, { id: "soup", title: "Soup" });
  const focus = { id: "f", itemId: "milk", itemTitle: "Milk", minutes: 15, finishedAt: now.toISOString() };
  const text = serializeBackup({ items: [milk, soup], reset: emptyReset(now) }, now, {
    focusHistory: [focus],
    savedSearches: [makeSavedSearch("Bills", defaultSearchFilters(), now, "s")],
    focusGoalMinutes: 60,
  });
  await seedRaw(page, { ...buildKeptUndoBaseStorage(now, [milk]), [FOCUS_GOAL_STORAGE_KEY]: serializeFocusGoal(45) });
  await page.goto("/week");
  await page.locator('#main-content input[type="file"]').first().setInputFiles({
    name: "backup.json", mimeType: "application/json", buffer: Buffer.from(text.slice(0, text.indexOf('"weekPlan"'))),
  });
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Recover data from this file?");
  await expect(dialog).toContainText("2 rows found. 1 can be added. 1 already here.");
  await expect(dialog).toContainText("Not in this file: ");
  const choice = (name: string) => dialog.getByRole("group", { name: `${name} choice` });
  await expect(choice("Cards").getByRole("button", { name: "Add" })).toHaveAttribute("aria-pressed", "true");
  await expect(choice("Focus goal").getByRole("button", { name: "Leave out" })).toHaveAttribute("aria-pressed", "true");
  await expectTapTargets(dialog.getByRole("group", { name: "Sections found in this file" }));
  expect(await fitsWidth(page)).toBe(true);

  // Leaving everything out leaves nothing to confirm.
  for (const name of ["Cards", "Focus history", "Saved searches"]) await choice(name).getByRole("button", { name: "Leave out" }).click();
  await expect(dialog.getByRole("button", { name: "Restore chosen" })).toBeDisabled();
  await choice("Cards").getByRole("button", { name: "Add" }).click();
  await choice("Saved searches").getByRole("button", { name: "Add" }).click();
  await choice("Focus goal").getByRole("button", { name: "Replace" }).click();
  await dialog.getByRole("button", { name: "Restore chosen" }).click();
  await expect(page.getByText("Readable data restored")).toBeVisible();

  const titles = async () => (JSON.parse((await read(page, STORAGE_KEY))!).items as { title: string }[]).map((item) => item.title);
  await expect.poll(titles).toEqual(["Milk", "Soup"]);
  expect(await read(page, SAVED_SEARCHES_STORAGE_KEY)).toContain("Bills");
  expect(JSON.parse((await read(page, FOCUS_GOAL_STORAGE_KEY))!).goalMinutes).toBe(60);
  expect((await read(page, FOCUS_LOG_STORAGE_KEY)) ?? "").not.toContain('"f"');

  await page.goto("/settings");
  await page.getByRole("button", { name: "Undo restore" }).first().click();
  await expect.poll(titles).toEqual(["Milk"]);
  expect(JSON.parse((await read(page, FOCUS_GOAL_STORAGE_KEY))!).goalMinutes).toBe(45);
  expect(await read(page, SAVED_SEARCHES_STORAGE_KEY)).not.toContain("Bills");
});

const storageCard = (page: Page) => page.locator("[data-storage-level]");

async function fillTo(page: Page, ratio: number): Promise<void> {
  await page.evaluate((target) => {
    window.localStorage.removeItem("filler");
    let used = 0;
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)!;
      used += key.length + window.localStorage.getItem(key)!.length;
    }
    window.localStorage.setItem("filler", "x".repeat(Math.round(5 * 1024 * 1024 * target) - used - 6));
  }, ratio);
}

test("shows how much space is used when there is plenty", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/settings");
  const card = storageCard(page);
  await expect(card).toHaveAttribute("data-storage-level", "ok");
  await expect(card).toContainText("Plenty of space");
  await expect(card.getByRole("list", { name: "What uses the space" })).toContainText("Cards");
  await expect(card).toContainText("of about 5.0 MB");
  await expect(page.getByText(/Storage space is/)).toHaveCount(0);
  expect(await fitsWidth(page)).toBe(true);
});

for (const { ratio, level, title, notice } of [
  { ratio: 0.82, level: "low", title: "Space is getting low", notice: "Storage space is getting low" },
  { ratio: 0.96, level: "critical", title: "Space is almost gone", notice: "Storage space is almost gone" },
]) {
  test(`warns when storage is ${level}`, async ({ page }) => {
    const now = new Date();
    await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
    await page.goto("/");
    await fillTo(page, ratio);
    await page.reload();
    await expect(page.getByText(notice)).toBeVisible();
    await page.getByRole("button", { name: "Open Settings" }).click();
    const card = storageCard(page);
    await expect(card).toHaveAttribute("data-storage-level", level);
    await expect(card).toContainText(title);
    await expect(card.getByRole("meter", { name: "Space used" })).toHaveAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    await expect(card.getByRole("status")).toContainText("Export a backup first.");
    expect(await fitsWidth(page)).toBe(true);

    await page.evaluate(() => {
      window.localStorage.removeItem("filler");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(card).toHaveAttribute("data-storage-level", "ok");
  });
}

test("says storage is full after a real save fails, and clears when saving works again", async ({ page }) => {
  const now = new Date();
  await seedRaw(page, buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
  await page.goto("/week");
  await expect(page.getByRole("button", { name: "Export backup" }).first()).toBeVisible();
  await page.evaluate(() => {
    let size = 4 * 1024 * 1024;
    let text = "";
    while (size >= 1) {
      try {
        window.localStorage.setItem("filler", text + "x".repeat(size));
        text += "x".repeat(size);
      } catch {
        // Try a smaller piece until not one more character fits.
      }
      size = Math.floor(size / 2);
    }
  });
  const exportBackup = page.locator("#main-content").getByRole("button", { name: "Export backup" });
  await exportBackup.click();
  await page.getByRole("link", { name: "Settings" }).first().click();
  const card = storageCard(page);
  await expect(card).toHaveAttribute("data-storage-level", "full");
  await expect(card).toContainText("Storage is full");
  await expect(card.getByRole("status")).toContainText("The last change could not be saved.");
  expect(await fitsWidth(page)).toBe(true);

  await page.evaluate(() => window.localStorage.removeItem("filler"));
  await page.goto("/week");
  await exportBackup.click();
  await expect(page.getByRole("status", { name: "Backup status" })).toContainText("Last backup: today");
  await page.goto("/settings");
  await expect(card).toHaveAttribute("data-storage-level", "ok");
});
