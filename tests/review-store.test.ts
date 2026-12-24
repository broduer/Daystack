import { describe, expect, it, vi } from "vitest";
import {
  REVIEW_LOG_SAVE_MESSAGE,
  REVIEW_MOVE_LOG_STORAGE_KEY,
  createReviewStore,
} from "../lib/review-store";
import { serializeReviewMoveLog, type ReviewMoveLogEntry } from "../lib/review-log";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

const ENTRIES: ReviewMoveLogEntry[] = [
  {
    id: "move-1",
    movedAt: NOW.toISOString(),
    itemId: "bill",
    itemTitle: "Electric bill",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  },
];

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe("review move log store", () => {
  it("hydrates once from storage and falls back to empty for bad data", () => {
    const storage = fakeStorage({
      [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog(ENTRIES),
    });
    const store = createReviewStore({ storage });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    expect(store.getSnapshot()).toEqual({ entries: [], hydrated: false });
    const first = store.hydrate();
    expect(first.hydrated).toBe(true);
    expect(first.entries).toEqual(ENTRIES);
    expect(calls).toBe(1);
    expect(storage.data.get(REVIEW_MOVE_LOG_STORAGE_KEY)).toBe(serializeReviewMoveLog(ENTRIES));

    expect(store.hydrate()).toBe(first);
    expect(calls).toBe(1);

    const broken = fakeStorage({ [REVIEW_MOVE_LOG_STORAGE_KEY]: "{broken" });
    expect(createReviewStore({ storage: broken }).hydrate()).toEqual({ entries: [], hydrated: true });
    expect(
      createReviewStore({
        storage: {
          getItem: () => {
            throw new Error("storage blocked");
          },
          setItem: () => undefined,
        },
      }).hydrate(),
    ).toEqual({ entries: [], hydrated: true });
  });

  it("saves changed entries after hydration, skips the same list, and clears local data", () => {
    const storage = fakeStorage();
    const store = createReviewStore({ storage });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.hydrate();
    expect(calls).toBe(1);

    expect(store.setEntries(ENTRIES)).toBe(true);
    expect(calls).toBe(2);
    expect(storage.data.get(REVIEW_MOVE_LOG_STORAGE_KEY)).toBe(serializeReviewMoveLog(ENTRIES));
    expect(store.getEntries()).toEqual(ENTRIES);

    expect(store.setEntries(store.getEntries())).toBe(false);
    expect(calls).toBe(2);

    store.clearLocal();
    expect(store.getEntries()).toEqual([]);
    expect(calls).toBe(3);
    expect(JSON.parse(storage.data.get(REVIEW_MOVE_LOG_STORAGE_KEY) ?? "null").entries).toEqual([]);
  });

  it("follows storage events for its own key and ignores other keys", () => {
    const storage = fakeStorage();
    const store = createReviewStore({ storage });
    store.hydrate();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    expect(store.syncFromStorageEvent("daystack:other", "value")).toBe(false);
    expect(calls).toBe(0);

    expect(
      store.syncFromStorageEvent(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(ENTRIES)),
    ).toBe(true);
    expect(store.getSnapshot().entries).toEqual(ENTRIES);
    expect(calls).toBe(1);

    expect(store.syncFromStorageEvent(REVIEW_MOVE_LOG_STORAGE_KEY, null)).toBe(true);
    expect(store.getSnapshot().entries).toEqual([]);
    expect(calls).toBe(2);
  });

  it("keeps moved data when saving fails and warns once", () => {
    const warn = vi.fn();
    const store = createReviewStore({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota full");
        },
      },
      warn,
    });
    store.hydrate();
    expect(store.setEntries(ENTRIES)).toBe(true);
    expect(store.getEntries()).toEqual(ENTRIES);
    expect(warn).toHaveBeenCalledWith(REVIEW_LOG_SAVE_MESSAGE, expect.any(Error));
  });
});
