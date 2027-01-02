import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    handle: {
      name,
      getFileHandle: async (file, options) => {
        if (folder.failure) throw named(folder.failure);
        if (!files.has(file)) {
          if (!options?.create) throw named("NotFoundError");
          files.set(file, "");
        }
        return {
          getFile: async () => ({ size: new TextEncoder().encode(files.get(file)).length }),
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
