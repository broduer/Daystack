import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBackupPasswordStore, readWithSavedKey } from "../lib/backup-password";
import { createBackupFolderStore, type BackupFolderHandle } from "../lib/backup-folder";
import { BACKUP_HEADER_BYTES, parseBackupHeader, planFolderTidy, type SavedBackupFile } from "../lib/backup-folder-files";
import { readBrokenBackup } from "../lib/broken-backup";
import { addDays, toDateInputValue } from "../lib/dates";
import { readOriginalFile } from "../lib/original-data-file";
import { createBackupKey, isProtectedBackup, keyForFile, openProtectedBackup, passwordProblem, protectBackup, readProtectedBackup, type BackupKey, type ProtectedBackup } from "../lib/protected-backup";
import { BACKUP_FILE_MAX_BYTES, emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2027, 0, 2, 9);
const PASSWORD = "correct horse é 🐎";
const plain = (day = NOW, device = "aaaaaaaaaaaa") =>
  serializeBackup({ items: [makeScenarioItem(day, { id: "milk", title: "Secret milk" })], reset: emptyReset(day) }, day, { device, deviceName: "Secret laptop" });

function makeStore() {
  const state = { key: undefined as unknown, flag: false, broken: false };
  const storage = {
    get: async () => { if (state.broken) throw new Error("blocked"); return state.key; },
    put: async (key: BackupKey) => { state.key = key; },
    remove: async () => { state.key = undefined; },
  };
  return { state, store: createBackupPasswordStore(() => storage, { read: () => state.flag, write: (on) => { state.flag = on; return true; } }) };
}
const read = (raw: string) => readProtectedBackup(raw) as ProtectedBackup;

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });

describe("a backup with a password", () => {
  it("opens with the right password and gives back the exact text", async () => {
    const { store } = makeStore();
    await store.set(PASSWORD);
    const { text, locked } = await store.lock(plain());
    expect(locked).toBe(true);
    expect(text).not.toContain("Secret");
    expect(text).not.toContain(PASSWORD);
    // A new page that only knows the typed password.
    const opened = await makeStore().store.openWithPassword(read(text), PASSWORD);
    expect(opened).toEqual({ ok: true, text: plain() });
    // The same letters, typed as "e" and an accent.
    expect((await makeStore().store.openWithPassword(read(text), PASSWORD.normalize("NFD"))).ok).toBe(true);
  });

  it("refuses a wrong password, and can be tried again", async () => {
    const { store } = makeStore();
    await store.set(PASSWORD);
    const file = read((await store.lock(plain())).text);
    const other = makeStore().store;
    for (const wrong of ["", "x", PASSWORD.toUpperCase(), `${PASSWORD} `]) {
      expect(await other.openWithPassword(file, wrong)).toEqual({ ok: false, reason: "password" });
    }
    expect(await other.openAgain(file)).toBeNull();
    expect((await other.openWithPassword(file, PASSWORD)).ok).toBe(true);
    expect((await other.openAgain(file))?.ok).toBe(true);
  });

  it("opens an older locked file when its password was typed since this page opened", async () => {
    const old = makeStore();
    await old.store.set("the old password");
    const text = (await old.store.lock(plain())).text;
    const now = makeStore();
    await now.store.set("the new password");
    expect(await readWithSavedKey(text, now.store)).toBe("locked");
    expect((await now.store.openWithPassword(read(text), "the old password")).ok).toBe(true);
    expect(await readWithSavedKey(text, now.store)).toEqual({ text: plain() });
  });

  it("leaves files as they are when no password is set", async () => {
    const { store, state } = makeStore();
    expect(await store.lock(plain())).toEqual({ text: plain(), locked: false });
    expect(isProtectedBackup(plain())).toBe(false);
    expect(await readWithSavedKey(plain(), store)).toEqual({ text: plain() });
    await store.set(PASSWORD);
    // An older open file still opens without a question.
    expect(await readWithSavedKey(plain(), store)).toEqual({ text: plain() });
    await store.remove();
    expect((await store.lock(plain())).locked).toBe(false);
    // A browser without a working database can still export when there is no password.
    state.broken = true;
    expect((await store.lock(plain())).locked).toBe(false);
  });

  it("never writes an open file when the key went missing", async () => {
    const { store, state } = makeStore();
    await store.set(PASSWORD);
    expect(await store.state()).toBe("on");
    state.key = undefined;
    expect(await store.state()).toBe("lost");
    await expect(store.lock(plain())).rejects.toThrow("missing");
    state.broken = true;
    await expect(store.lock(plain())).rejects.toThrow();
  });

  it("is turned away whole by a Daystack from before passwords", async () => {
    const { text } = await (async () => { const { store } = makeStore(); await store.set(PASSWORD); return store.lock(plain()); })();
    // These readers did not change, and this is the header rule that version used for its folder list and its tidy.
    const oldHeader = /^\{\s*"version"\s*:\s*\d+\s*,\s*"exportedAt"\s*:\s*"([^"]+)"(?:\s*,\s*"device"\s*:\s*"([a-z0-9]{8,40})")?/;
    expect(oldHeader.test(text)).toBe(false);
    expect(oldHeader.test(plain())).toBe(true);
    expect(parseBackup(text, NOW)).toBeNull();
    expect(readBrokenBackup(text, NOW)?.sections ?? []).toEqual([]);
    expect(readOriginalFile(text, "daystack-backup-2027-01-02.json")).toBeNull();
  });

  it("tells a damaged, cut off, changed, or newer file from a wrong password", async () => {
    const { store } = makeStore();
    await store.set(PASSWORD);
    const { text } = await store.lock(plain());
    for (const cut of [30, 200, text.length - 3]) expect(readProtectedBackup(text.slice(0, cut))).toBe("damaged");
    expect(readProtectedBackup(text.replace('"daystackProtected": 1', '"daystackProtected": 2'))).toBe("newer");
    const key = await keyForFile(PASSWORD, read(text));
    const file = read(text);
    const flipped = { ...file, content: { ...file.content, data: `${file.content.data[0] === "A" ? "B" : "A"}${file.content.data.slice(1)}` } };
    expect(await openProtectedBackup(flipped, key)).toEqual({ ok: false, reason: "damaged" });
    // The date and device mark can be read, but not changed.
    expect(await openProtectedBackup({ ...file, device: "bbbbbbbbbbbb" }, key)).toEqual({ ok: false, reason: "damaged" });
    expect(await openProtectedBackup({ ...file, exportedAt: "2030-01-01T00:00:00.000Z" }, key)).toEqual({ ok: false, reason: "damaged" });
  });

  it("does not let a file ask for too much or too little work", async () => {
    const { store } = makeStore();
    await store.set(PASSWORD);
    const { text } = await store.lock(plain());
    for (const rounds of [1, 99_999, 2_000_001, 1e12, 600000.5]) expect(readProtectedBackup(text.replace("600000", String(rounds)))).toBe("damaged");
    for (const bad of ['{"daystackProtected":1}', '{"daystackProtected":"1"}', '{"daystackProtected":null,"salt":{}}', text.replace(/"salt": "[^"]+"/, '"salt": "AAAA"')]) {
      expect(readProtectedBackup(bad)).toBe("damaged");
    }
  });

  it("uses a new lock for each file and keeps a key that cannot be read out", async () => {
    const key = await createBackupKey(PASSWORD);
    expect(key.key.extractable).toBe(false);
    const header = { exportedAt: NOW.toISOString(), device: null };
    const [a, b] = [read(await protectBackup("x", key, header)), read(await protectBackup("x", key, header))];
    expect(a.content).not.toEqual(b.content);
    expect((await createBackupKey(PASSWORD)).salt).not.toBe(key.salt);
  });

  it("still fits the size limit when the backup inside is as large as allowed", async () => {
    const text = await protectBackup("é".repeat(2_500_000), await createBackupKey(PASSWORD), { exportedAt: NOW.toISOString(), device: "aaaaaaaaaaaa" });
    expect(text.length).toBeLessThan(BACKUP_FILE_MAX_BYTES);
  });

  it("explains what is wrong with a new password", () => {
    expect(passwordProblem("", "")).toBe("Type a password.");
    expect(passwordProblem("          ", "          ")).toBe("Type a password.");
    expect(passwordProblem("short", "short")).toContain("at least 10");
    expect(passwordProblem("long enough one", "long enough two")).toContain("not the same");
    expect(passwordProblem("long enough one", "long enough one")).toBeNull();
  });
});

describe("locked files in the folder", () => {
  it("show their date and device, but not the device name", async () => {
    const { store } = makeStore();
    await store.set(PASSWORD);
    const { text } = await store.lock(plain());
    expect(parseBackupHeader(text.slice(0, BACKUP_HEADER_BYTES))).toEqual({ savedAt: NOW.toISOString(), device: "aaaaaaaaaaaa", locked: true });
    expect(parseBackupHeader(plain().slice(0, BACKUP_HEADER_BYTES))).toEqual({ savedAt: NOW.toISOString(), device: "aaaaaaaaaaaa", deviceName: "Secret laptop" });
  });

  it("are tidied with the saved key, and stay when the key does not fit", async () => {
    const mine = makeStore().store;
    await mine.set(PASSWORD);
    const theirs = makeStore().store;
    await theirs.set("another password");
    const files = new Map<string, string>();
    for (const back of [60, 61, 62]) {
      const day = addDays(new Date(2027, 2, 31, 9), -back);
      files.set(`daystack-auto-${toDateInputValue(day)}.json`, (await mine.lock(plain(day))).text);
      files.set(`daystack-auto-${toDateInputValue(day)}-2.json`, (await theirs.lock(plain(day, "bbbbbbbbbbbb"))).text);
    }
    const handle = {
      name: "Backups",
      getFileHandle: async (name: string) => ({ getFile: async () => { const text = files.get(name)!; return { size: text.length, lastModified: 1, text: async () => text, slice: (start: number, end: number) => ({ text: async () => text.slice(start, end) }) }; } }),
      values: async function* () { for (const name of files.keys()) yield { kind: "file" as const, name }; },
    } as unknown as BackupFolderHandle;
    const record = { handle, lastSavedAt: null, lastFile: null, problem: null };
    const folder = (passwords: typeof mine | null) => createBackupFolderStore(() => ({ get: async () => record, put: async () => undefined, remove: async () => undefined }), undefined, undefined, passwords);
    const plan = await folder(mine).planTidy("aaaaaaaaaaaa", new Date(2027, 2, 31, 9));
    const names = plan.ok ? plan.value.map((file) => file.name) : [];
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((name) => !name.endsWith("-2.json"))).toBe(true);
    expect(await folder(null).planTidy("aaaaaaaaaaaa", new Date(2027, 2, 31, 9))).toEqual({ ok: true, value: [] });
  });

  it("never lose a file that could not be checked next to a good one", async () => {
    const row = (day: string, locked: boolean): SavedBackupFile => ({ name: day, kind: "auto", day, savedAt: null, size: 1, lastModified: 1, device: "a", mine: true, recognized: true, locked });
    const files = [row("2026-10-20", false), row("2026-10-19", true), row("2026-10-18", false)];
    const plan = await planFolderTidy(files, NOW, async (file) => (file.locked ? "locked" : true));
    expect(plan.map((file) => file.day)).toEqual(["2026-10-18"]);
  });
});
