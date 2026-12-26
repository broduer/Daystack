import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STORAGE_SAVE_FAILED_TITLE,
  getStorageFullSnapshot,
  handleStorageWriteFailure,
  notifyStorageFull,
  resetStorageFullNotice,
  setStorageFullListener,
  subscribeStorageFull,
  writeStoredValue,
  type StorageFullNotice,
} from "../lib/storage-write";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  KEPT_UNDO_STORAGE_FULL_TITLE,
} from "../lib/kept-undo-storage";

function memoryStorage(options: { fail?: boolean } = {}) {
  const data = new Map<string, string>();
  const state = { fail: options.fail ?? false, writes: 0 };
  return {
    state,
    data,
    storage: {
      setItem(key: string, value: string) {
        if (state.fail) throw new DOMException("Quota exceeded", "QuotaExceededError");
        state.writes += 1;
        data.set(key, value);
      },
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  setStorageFullListener(null);
  resetStorageFullNotice();
  vi.restoreAllMocks();
});

describe("shared storage write handler", () => {
  it("shows the same storage-full message when a save fails and drops a duplicate from the same action", async () => {
    const warn = vi.mocked(console.warn);
    const notices: StorageFullNotice[] = [];
    setStorageFullListener((notice) => notices.push(notice));
    const { storage, data } = memoryStorage({ fail: true });

    expect(writeStoredValue(storage, "saved-searches", "[]")).toBe(false);
    expect(writeStoredValue(storage, "focus-goal", "45")).toBe(false);
    await Promise.resolve();

    expect(data.size).toBe(0);
    expect(warn.mock.calls.length).toBe(2);
    expect(notices).toEqual([
      {
        title: STORAGE_SAVE_FAILED_TITLE,
        description: KEPT_UNDO_STORAGE_FULL_MESSAGE,
      },
    ]);
  });

  it("saves on retry after storage frees and reports a later full save again", async () => {
    const notices: StorageFullNotice[] = [];
    setStorageFullListener((notice) => notices.push(notice));
    const { storage, state, data } = memoryStorage({ fail: true });

    expect(writeStoredValue(storage, "focus-goal", "30")).toBe(false);
    await Promise.resolve();
    expect(notices).toHaveLength(1);

    state.fail = false;
    expect(writeStoredValue(storage, "focus-goal", "45")).toBe(true);
    expect(data.get("focus-goal")).toBe("45");
    expect(state.writes).toBe(1);
    expect(notices).toHaveLength(1);

    state.fail = true;
    expect(writeStoredValue(storage, "focus-goal", "60")).toBe(false);
    await Promise.resolve();
    expect(notices).toHaveLength(2);
    expect(data.get("focus-goal")).toBe("45");
  });

  it("uses the kept Undo title when asked and stays silent after the listener unmounts", async () => {
    const notices: StorageFullNotice[] = [];
    const listener = (notice: StorageFullNotice) => notices.push(notice);
    setStorageFullListener(listener);
    const { storage } = memoryStorage({ fail: true });

    expect(
      writeStoredValue(storage, "kept-copy", "{}", { title: KEPT_UNDO_STORAGE_FULL_TITLE }),
    ).toBe(false);
    await Promise.resolve();
    expect(notices[0]).toEqual({
      title: KEPT_UNDO_STORAGE_FULL_TITLE,
      description: KEPT_UNDO_STORAGE_FULL_MESSAGE,
    });

    setStorageFullListener(null);
    resetStorageFullNotice();
    handleStorageWriteFailure(new Error("quota"), { title: "Custom title" });
    notifyStorageFull();
    await Promise.resolve();
    expect(notices).toHaveLength(1);
  });

  it("lets the kept Undo title win when a state save and kept copy fail together", async () => {
    const notices: StorageFullNotice[] = [];
    setStorageFullListener((notice) => notices.push(notice));
    const { storage } = memoryStorage({ fail: true });

    expect(writeStoredValue(storage, "main-state", "{}")).toBe(false);
    expect(
      writeStoredValue(storage, "kept-copy", "{}", { title: KEPT_UNDO_STORAGE_FULL_TITLE }),
    ).toBe(false);
    await Promise.resolve();

    expect(notices).toEqual([
      {
        title: KEPT_UNDO_STORAGE_FULL_TITLE,
        description: KEPT_UNDO_STORAGE_FULL_MESSAGE,
      },
    ]);
  });

  it("returns false without a notice for missing or server storage", () => {
    const notices: StorageFullNotice[] = [];
    setStorageFullListener((notice) => notices.push(notice));
    expect(writeStoredValue(null, "key", "value")).toBe(false);
    expect(writeStoredValue(undefined, "key", "value")).toBe(false);
    expect(notices).toHaveLength(0);
  });

  it("tracks storage-full state for inline guidance until a write works or the listener resets", () => {
    const { storage, state } = memoryStorage({ fail: true });
    const snapshots: boolean[] = [];
    const unsubscribe = subscribeStorageFull(() => snapshots.push(getStorageFullSnapshot()));
    expect(getStorageFullSnapshot()).toBe(false);

    expect(writeStoredValue(storage, "key", "one")).toBe(false);
    expect(getStorageFullSnapshot()).toBe(true);
    expect(writeStoredValue(storage, "key", "one")).toBe(false);
    expect(snapshots).toEqual([true]);

    state.fail = false;
    expect(writeStoredValue(storage, "key", "two")).toBe(true);
    expect(getStorageFullSnapshot()).toBe(false);
    expect(snapshots).toEqual([true, false]);

    unsubscribe();
    notifyStorageFull("Custom title");
    expect(getStorageFullSnapshot()).toBe(true);
    expect(snapshots).toEqual([true, false]);
    setStorageFullListener(null);
    expect(getStorageFullSnapshot()).toBe(false);
  });
});
