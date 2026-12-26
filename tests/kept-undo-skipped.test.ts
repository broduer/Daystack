import { describe, expect, it } from "vitest";
import {
  addSkippedUndoAllCopy,
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  reconcileSkippedUndoAllCopies,
  removeSkippedUndoAllCopy,
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  toggleSkippedUndoAllCopy,
  type SkippedUndoAllCopy,
} from "../lib/kept-undo-skipped";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

const FIRST: SkippedUndoAllCopy = {
  id: "reviewLog",
  savedAt: "2026-12-25T10:00:00.000Z",
  fingerprint: "12:abc123",
  label: "Review move log clear",
};

const SECOND: SkippedUndoAllCopy = {
  id: "deletedItem",
  savedAt: "2026-12-25T09:00:00.000Z",
  fingerprint: "18:def456",
  label: "Deleted Pantry item",
};

describe("skipped Undo-all copy storage", () => {
  it("saves skipped copies across a reload and removes the key when empty", () => {
    const storage = memoryStorage();
    persistStoredSkippedUndoAllCopies(storage, [FIRST]);
    expect(storage.map.has(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(true);
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([FIRST]);
    expect(persistStoredSkippedUndoAllCopies(storage, [])).toBe(true);
    expect(storage.map.has(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(false);
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([]);
  });

  it("returns false and keeps the earlier skip list when storage refuses a write", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    };
    map.set(SKIPPED_UNDO_ALL_STORAGE_KEY, JSON.stringify({ version: 1, skipped: [FIRST] }));
    const raw = map.get(SKIPPED_UNDO_ALL_STORAGE_KEY);
    expect(persistStoredSkippedUndoAllCopies(storage, [SECOND])).toBe(false);
    expect(map.get(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(raw);
    expect(persistStoredSkippedUndoAllCopies(storage, [])).toBe(true);
    expect(persistStoredSkippedUndoAllCopies(null, [FIRST])).toBe(true);
  });

  it("clears a malformed saved list and ignores duplicate copies", () => {
    const storage = memoryStorage();
    storage.setItem(SKIPPED_UNDO_ALL_STORAGE_KEY, "{bad");
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([]);
    expect(storage.map.has(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(false);

    storage.setItem(
      SKIPPED_UNDO_ALL_STORAGE_KEY,
      JSON.stringify({ version: 1, skipped: [FIRST, FIRST, SECOND] }),
    );
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([FIRST, SECOND]);
  });

  it("keeps a skip only while the exact copy is still active", () => {
    expect(
      reconcileSkippedUndoAllCopies([FIRST, SECOND], [
        { id: "reviewLog", savedAt: FIRST.savedAt, fingerprint: FIRST.fingerprint },
        { id: "deletedItem", savedAt: SECOND.savedAt, fingerprint: SECOND.fingerprint },
      ]),
    ).toEqual([FIRST, SECOND]);
    // Replaced copy in the same slot: made time differs, so the old skip clears.
    expect(
      reconcileSkippedUndoAllCopies([FIRST], [
        {
          id: "reviewLog",
          savedAt: "2026-12-25T11:00:00.000Z",
          fingerprint: FIRST.fingerprint,
        },
      ]),
    ).toEqual([]);
    // Replaced content at the same made time also clears the old skip.
    expect(
      reconcileSkippedUndoAllCopies([FIRST], [
        { id: "reviewLog", savedAt: FIRST.savedAt, fingerprint: "12:changed" },
      ]),
    ).toEqual([]);
    // Cleared copy: the slot has no active entry, so the skip clears.
    expect(reconcileSkippedUndoAllCopies([FIRST, SECOND], [])).toEqual([]);
  });

  it("adds a skipped copy once even when Continue skips it again", () => {
    expect(addSkippedUndoAllCopy([FIRST], FIRST)).toEqual([FIRST]);
    expect(addSkippedUndoAllCopy([FIRST], SECOND)).toEqual([FIRST, SECOND]);
  });

  it("toggles a skip only for the exact copy identity", () => {
    expect(toggleSkippedUndoAllCopy([], FIRST)).toEqual([FIRST]);
    expect(toggleSkippedUndoAllCopy([FIRST, SECOND], FIRST)).toEqual([SECOND]);

    const sameSlotNewTime = { ...FIRST, savedAt: "2026-12-25T11:00:00.000Z" };
    expect(toggleSkippedUndoAllCopy([FIRST], sameSlotNewTime)).toEqual([
      FIRST,
      sameSlotNewTime,
    ]);

    const sameSlotNewContent = { ...SECOND, fingerprint: "18:changed" };
    expect(removeSkippedUndoAllCopy([FIRST, SECOND], sameSlotNewContent)).toEqual([
      FIRST,
      SECOND,
    ]);
    expect(removeSkippedUndoAllCopy([FIRST, SECOND], SECOND)).toEqual([FIRST]);
  });
});
