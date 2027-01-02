import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyReset, serializeBackup } from "../lib/storage";
import { addDays } from "../lib/dates";
import {
  createBackupFolderStore,
  folderBackupFilename,
  isFolderBackupDue,
  parseBackupFolderRecord,
  type BackupFolderHandle,
  type BackupFolderRecord,
} from "../lib/backup-folder";

const DAY1 = new Date(2027, 0, 1, 9);
const DAY1_LATE = new Date(2027, 0, 1, 23, 59);
const DAY2 = new Date(2027, 0, 2, 0, 1);
type Permission = "granted" | "denied" | "prompt";
const named = (name: string) => Object.assign(new Error(name), { name });

interface TestFolder {
  files: Map<string, string>;
  permission: Permission;
  answer: Permission;
  asked: number;
  failure: string | null;
  failOnClose: boolean;
  changed: Map<string, number>;
  handle: BackupFolderHandle;
}

function makeFolder(name = "Backups"): TestFolder {
  const files = new Map<string, string>();
  const folder: TestFolder = {
    files,
    permission: "granted",
    answer: "granted",
    asked: 0,
    failure: null,
    failOnClose: false,
    changed: new Map(),
    handle: {
      name,
      getFileHandle: async (file, options) => {
        if (folder.failure) throw named(folder.failure);
        if (!files.has(file)) {
          if (!options?.create) throw named("NotFoundError");
          files.set(file, "");
        }
        return {
          getFile: async () => {
            const text = files.get(file)!;
            return { size: new TextEncoder().encode(text).length, lastModified: folder.changed.get(file) ?? 1, text: async () => text, slice: (start: number, end: number) => ({ text: async () => text.slice(start, end) }) };
          },
          createWritable: async () => {
            let text = "";
            return {
              write: async (part) => { text += part; },
              close: async () => {
                if (folder.failOnClose) throw named("QuotaExceededError");
                files.set(file, text);
              },
              abort: async () => undefined,
            };
          },
        };
      },
      values: async function* () {
        if (folder.failure) throw named(folder.failure);
        yield { kind: "directory", name: "daystack-auto-2026-01-01.json" };
        for (const name of [...files.keys()]) yield { kind: "file", name };
      },
      removeEntry: async (name) => { files.delete(name); },
      queryPermission: async () => folder.permission,
      requestPermission: async () => {
        folder.asked += 1;
        folder.permission = folder.answer;
        return folder.answer;
      },
    },
  };
  return folder;
}

function makeStore() {
  const storage = {
    value: undefined as unknown,
    get: async () => storage.value,
    put: async (next: BackupFolderRecord) => { storage.value = next; },
    remove: async () => { storage.value = undefined; },
  };
  return { storage, store: createBackupFolderStore(() => storage) };
}
const file = (now: Date, text = "data é") => () => ({ now, text });

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the folder picker", () => {
  it("saves the first file right away and remembers the folder", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    expect(await store.choose(async () => folder.handle, file(DAY1))).toBe("saved");
    expect([...folder.files]).toEqual([["daystack-auto-2027-01-01.json", "data é"]]);
    expect(await store.read()).toMatchObject({ lastFile: "daystack-auto-2027-01-01.json", lastSavedAt: DAY1.toISOString(), problem: null });
  });

  it("changes nothing when the picker is closed or access is refused", async () => {
    const { store } = makeStore();
    const first = makeFolder("First");
    await store.choose(async () => first.handle, file(DAY1));
    expect(await store.choose(async () => { throw named("AbortError"); }, file(DAY1))).toBe("cancelled");
    expect(await store.choose(async () => { throw named("SecurityError"); }, file(DAY1))).toBe("refused");
    const second = makeFolder("Second");
    Object.assign(second, { permission: "prompt", answer: "denied" });
    expect(await store.choose(async () => second.handle, file(DAY1))).toBe("refused");
    expect(second.files.size).toBe(0);
    expect((await store.read())?.handle.name).toBe("First");
  });

  it("connects without a file when there is nothing to save yet", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    expect(await store.choose(async () => folder.handle, () => null)).toBe("nothing-to-save");
    expect(folder.files.size).toBe(0);
    expect(await store.saveIfDue(DAY1, file(DAY1))).toBe("saved");
  });
});

describe("the once-a-day rule", () => {
  it("uses the local calendar day", () => {
    expect(isFolderBackupDue(null, DAY1)).toBe(true);
    expect(isFolderBackupDue(DAY1.toISOString(), DAY1_LATE)).toBe(false);
    expect(isFolderBackupDue(DAY1_LATE.toISOString(), DAY2)).toBe(true);
  });

  it("saves one file a day and keeps the earlier ones", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    await store.choose(async () => folder.handle, file(DAY1, "one"));
    expect(await store.saveIfDue(DAY1_LATE, file(DAY1_LATE, "two"))).toBe("not-due");
    expect(await Promise.all([store.saveIfDue(DAY2, file(DAY2, "three")), store.saveIfDue(DAY2, file(DAY2, "four"))])).toEqual(["saved", "not-due"]);
    expect([...folder.files]).toEqual([["daystack-auto-2027-01-01.json", "one"], ["daystack-auto-2027-01-02.json", "three"]]);
  });

  it("updates its own file with Save now, but never another device's file", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    folder.files.set(folderBackupFilename(DAY1), "from another device");
    await store.choose(async () => folder.handle, file(DAY1, "mine"));
    expect(await store.saveNow(file(DAY1_LATE, "mine, newer"))).toBe("saved");
    expect([...folder.files]).toEqual([["daystack-auto-2027-01-01.json", "from another device"], ["daystack-auto-2027-01-01-2.json", "mine, newer"]]);
  });

  it("does nothing without a folder", async () => {
    const { store } = makeStore();
    expect(await store.saveIfDue(DAY1, file(DAY1))).toBe("not-connected");
    expect(await store.saveNow(file(DAY1))).toBe("not-connected");
  });
});

describe("permission and failures", () => {
  it("never asks by itself, saves after the person allows it, and stays quiet after a refusal", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    await store.choose(async () => folder.handle, file(DAY1));
    folder.permission = "prompt";
    expect(await store.saveIfDue(DAY2, file(DAY2))).toBe("permission");
    expect(folder.asked).toBe(0);
    folder.answer = "denied";
    expect(await store.saveNow(file(DAY2))).toBe("refused");
    expect(await store.saveIfDue(DAY2, file(DAY2))).toBe("refused");
    expect(folder.asked).toBe(1);
    expect(folder.files.size).toBe(1);
    Object.assign(folder, { permission: "prompt", answer: "granted" });
    expect(await store.saveNow(file(DAY2))).toBe("saved");
    expect(await store.read()).toMatchObject({ problem: null, lastFile: "daystack-auto-2027-01-02.json" });
  });

  it("reports a missing folder and a failed write, keeps the old file, and tries again", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    await store.choose(async () => folder.handle, file(DAY1, "good"));
    folder.failOnClose = true;
    expect(await store.saveNow(file(DAY1_LATE, "half"))).toBe("failed");
    expect(folder.files.get("daystack-auto-2027-01-01.json")).toBe("good");
    folder.failOnClose = false;
    folder.failure = "NotAllowedError";
    expect(await store.saveIfDue(DAY2, file(DAY2))).toBe("permission");
    folder.failure = "InvalidStateError";
    expect(await store.saveIfDue(DAY2, file(DAY2))).toBe("failed");
    expect(await store.read()).toMatchObject({ problem: "failed", lastSavedAt: DAY1.toISOString() });
    folder.failure = null;
    expect(await store.saveIfDue(DAY2, file(DAY2))).toBe("saved");
    vi.spyOn(folder.handle, "getFileHandle").mockRejectedValue(named("NotFoundError"));
    expect(await store.saveNow(file(DAY2))).toBe("missing");
  });

  it("does not save when the data cannot be read, and forgets the folder on request", async () => {
    const { store } = makeStore();
    const folder = makeFolder();
    await store.choose(async () => folder.handle, file(DAY1));
    expect(await store.saveIfDue(DAY2, () => { throw new Error("Blocked"); })).toBe("failed");
    expect(await store.disconnect()).toBe(true);
    expect(await store.read()).toBeNull();
    expect(folder.files.size).toBe(1);
  });

  it("rejects a saved record it cannot use", () => {
    for (const value of [undefined, null, "x", {}, { handle: {} }]) expect(parseBackupFolderRecord(value)).toBeNull();
  });
});

const backup = (now: Date, device: string | null = null) => serializeBackup({ items: [], reset: emptyReset(now) }, now, { device });
const MINE = "aaaaaaaaaaaa";
const OTHER = "bbbbbbbbbbbb";

describe("the saved files", () => {
  async function connected() {
    const { store } = makeStore();
    const folder = makeFolder();
    await store.choose(async () => folder.handle, file(DAY1, backup(DAY1, MINE)));
    return { store, folder };
  }

  it("lists only Daystack backups, newest first, and says which device wrote them", async () => {
    const { store, folder } = await connected();
    folder.files.set("daystack-auto-2027-01-02.json", backup(DAY2, OTHER));
    folder.files.set("daystack-auto-2026-12-30.json", backup(new Date(2026, 11, 30, 9)));
    folder.files.set("daystack-auto-2026-12-29.json", "{ cut");
    folder.files.set("daystack-backup-2026-12-28 (1).json", backup(new Date(2026, 11, 28, 9)));
    for (const name of ["taxes.json", "daystack-auto-2027-02-31.json", "daystack-auto-2027-01-02.json.tmp", "my daystack-auto-2027-01-02.json"]) folder.files.set(name, "x");
    const result = await store.list(MINE);
    expect(result.ok && result.value.map(({ name, mine, kind, recognized }) => [name, mine, kind, recognized])).toEqual([
      ["daystack-auto-2027-01-02.json", false, "auto", true],
      ["daystack-auto-2027-01-01.json", true, "auto", true],
      ["daystack-auto-2026-12-30.json", null, "auto", true],
      ["daystack-auto-2026-12-29.json", null, "auto", false],
      ["daystack-backup-2026-12-28 (1).json", null, "manual", true],
    ]);
  });

  it("asks for access only from a click, and remembers a refusal", async () => {
    const { store, folder } = await connected();
    Object.assign(folder, { permission: "prompt", answer: "denied" });
    expect(await store.allow()).toEqual({ ok: false, reason: "refused" });
    expect((await store.read())?.problem).toBe("refused");
    Object.assign(folder, { permission: "prompt", answer: "granted" });
    expect(await store.allow()).toEqual({ ok: true, value: true });
    expect((await store.read())?.problem).toBeNull();
    folder.failure = "NotAllowedError";
    expect(await store.list(MINE)).toEqual({ ok: false, reason: "permission" });
    expect((await store.read())?.problem).toBe("permission");
    folder.failure = "NotFoundError";
    expect(await store.list(MINE)).toEqual({ ok: false, reason: "missing" });
  });

  it("opens a file, and explains one that is gone or too large", async () => {
    const { store, folder } = await connected();
    expect(await store.open("daystack-auto-2027-01-01.json")).toEqual({ ok: true, value: backup(DAY1, MINE) });
    folder.files.set("daystack-auto-2026-12-30.json", "x".repeat(5 * 1024 * 1024 + 1));
    expect(await store.open("daystack-auto-2026-12-30.json")).toEqual({ ok: false, reason: "too-large" });
    expect(await store.open("daystack-auto-2026-12-01.json")).toEqual({ ok: false, reason: "gone" });
    expect((await store.read())?.problem).toBeNull();
    expect(await makeStore().store.open("x")).toEqual({ ok: false, reason: "not-connected" });
  });
});

describe("tidying the folder", () => {
  const nameFor = (now: Date) => folderBackupFilename(now);
  async function filled() {
    const { store } = makeStore();
    const folder = makeFolder();
    const now = new Date(2027, 2, 20, 9);
    for (let back = 100; back > 0; back -= 1) folder.files.set(nameFor(addDays(now, -back)), backup(addDays(now, -back), MINE));
    await store.choose(async () => folder.handle, file(now, backup(now, MINE)));
    return { store, folder, now };
  }

  it("shows the files first and deletes nothing until asked", async () => {
    const { store, folder, now } = await filled();
    const plan = await store.planTidy(MINE, now);
    expect(folder.files.size).toBe(101);
    if (!plan.ok) throw new Error("no plan");
    // 101 files: today, 30 days back, and the last day of December and January stay.
    expect(plan.value).toHaveLength(101 - 31 - 2);
    const names = plan.value.map((entry) => entry.name);
    expect(names).not.toContain("daystack-auto-2026-12-31.json");
    expect(names).not.toContain("daystack-auto-2027-01-31.json");
    expect(names).not.toContain(nameFor(addDays(now, -30)));
    expect(names).toContain(nameFor(addDays(now, -31)));
    expect(await store.tidy(plan.value, MINE, now)).toMatchObject({ ok: true, value: { kept: [] } });
    expect(folder.files.size).toBe(33);
    expect(await store.planTidy(MINE, now)).toEqual({ ok: true, value: [] });
  });

  it("never deletes files it did not make, exported files, or files it cannot recognize", async () => {
    const { store, folder, now } = await filled();
    const safe = ["photo.json", "daystack-backup-2026-12-20.json", "daystack-auto-2026-12-20 copy.json"];
    for (const name of safe) folder.files.set(name, backup(new Date(2026, 11, 20)));
    folder.files.set("daystack-auto-2026-12-20.json", '{"my":"own notes"}');
    const plan = await store.planTidy(MINE, now);
    if (!plan.ok) throw new Error("no plan");
    await store.tidy(plan.value, MINE, now);
    for (const name of [...safe, "daystack-auto-2026-12-20.json"]) expect(folder.files.has(name), name).toBe(true);
  });

  it("keeps the newest file that can be read in full, and everything when none can", async () => {
    const { store, folder, now } = await filled();
    const cut = (name: string) => folder.files.set(name, folder.files.get(name)!.slice(0, 200));
    cut("daystack-auto-2026-12-31.json");
    for (const name of [...folder.files.keys()].filter((entry) => entry.includes("2027-01"))) cut(name);
    const plan = await store.planTidy(MINE, now);
    const names = plan.ok ? plan.value.map((entry) => entry.name) : [];
    expect(names).toContain("daystack-auto-2026-12-31.json");
    expect(names).not.toContain("daystack-auto-2026-12-30.json");
    expect(names.some((name) => name.includes("2027-01"))).toBe(false);
  });

  it("keeps a monthly file for each device", async () => {
    const { store, folder, now } = await filled();
    folder.files.set("daystack-auto-2026-12-15-2.json", backup(new Date(2026, 11, 15), OTHER));
    const plan = await store.planTidy(MINE, now);
    expect(plan.ok && plan.value.some((entry) => entry.name === "daystack-auto-2026-12-15-2.json")).toBe(false);
  });

  it("leaves a file that was not shown or changed since", async () => {
    const { store, folder, now } = await filled();
    const plan = await store.planTidy(MINE, now);
    if (!plan.ok) throw new Error("no plan");
    const [changed, ...rest] = plan.value;
    folder.changed.set(changed!.name, 2);
    const hidden = rest.pop()!;
    expect(await store.tidy([changed!, ...rest], MINE, now)).toMatchObject({ ok: true, value: { kept: [changed!.name] } });
    expect(folder.files.has(changed!.name)).toBe(true);
    expect(folder.files.has(hidden.name)).toBe(true);
  });
});
