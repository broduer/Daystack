import { describe, expect, it } from "vitest";
import { CLEARED_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  clearOldCopiesDialogDescription,
  clearedOldCopiesMessage,
  clearOldKeptUndoCopies,
  formatStorageSize,
  measureOldKeptUndoCopies,
  oldCopiesButtonText,
} from "../lib/kept-undo-old-copies";
import { PENDING_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-pending";
import { SKIPPED_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-skipped";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    storage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    },
  };
}

const bytes = (key: string, raw: string) => (key.length + raw.length) * 2;

describe("old kept Undo copy storage cleanup", () => {
  it("counts active copies, a safety copy, and the skip list, then clears only kept Undo data", () => {
    const reviewRaw = '{"review":1}';
    const deletedRaw = '{"deleted":1}';
    const clearedRaw = JSON.stringify({
      version: 1,
      kind: "one",
      clearedAt: 1000,
      copies: [{ key: KEPT_UNDO_KEYS.cardEdit, raw: '{"card":1}' }],
      skipped: [],
    });
    const skippedRaw = JSON.stringify({ version: 1, skipped: [] });
    const sessionData = new Map([[PENDING_UNDO_ALL_STORAGE_KEY, '{"version":1}']]);
    const session = {
      getItem: (key: string) => sessionData.get(key) ?? null,
      setItem: (key: string, value: string) => {
        sessionData.set(key, value);
      },
      removeItem: (key: string) => {
        sessionData.delete(key);
      },
    };
    const { storage } = memoryStorage({
      [KEPT_UNDO_KEYS.reviewLog]: reviewRaw,
      [KEPT_UNDO_KEYS.deletedItem]: deletedRaw,
      [CLEARED_UNDO_ALL_STORAGE_KEY]: clearedRaw,
      [SKIPPED_UNDO_ALL_STORAGE_KEY]: skippedRaw,
      "daystack:items": "keep me",
    });

    const summary = measureOldKeptUndoCopies(storage);
    expect(summary).toEqual({
      copies: 3,
      bytes:
        bytes(KEPT_UNDO_KEYS.reviewLog, reviewRaw) +
        bytes(KEPT_UNDO_KEYS.deletedItem, deletedRaw) +
        bytes(CLEARED_UNDO_ALL_STORAGE_KEY, clearedRaw) +
        bytes(SKIPPED_UNDO_ALL_STORAGE_KEY, skippedRaw),
    });

    expect(clearOldKeptUndoCopies(storage, session)).toEqual(summary);
    expect(storage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(storage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(storage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(storage.getItem("daystack:items")).toBe("keep me");
    expect(session.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(measureOldKeptUndoCopies(storage)).toEqual({ copies: 0, bytes: 0 });
  });

  it("counts a safety-copy slot only once when the same slot also has an active copy", () => {
    const reviewRaw = '{"review":1}';
    const clearedRaw = JSON.stringify({
      version: 1,
      kind: "all",
      clearedAt: 1000,
      copies: [
        { key: KEPT_UNDO_KEYS.reviewLog, raw: '{"oldReview":1}' },
        { key: KEPT_UNDO_KEYS.deletedItem, raw: '{"oldDeleted":1}' },
      ],
      skipped: [],
    });
    const { storage } = memoryStorage({
      [KEPT_UNDO_KEYS.reviewLog]: reviewRaw,
      [CLEARED_UNDO_ALL_STORAGE_KEY]: clearedRaw,
    });
    expect(measureOldKeptUndoCopies(storage)).toEqual({
      copies: 2,
      bytes:
        bytes(KEPT_UNDO_KEYS.reviewLog, reviewRaw) +
        bytes(CLEARED_UNDO_ALL_STORAGE_KEY, clearedRaw),
    });
  });

  it("formats the shortcut label, confirm text, and result message with count and size", () => {
    expect(formatStorageSize(0)).toBe("0 B");
    expect(formatStorageSize(512)).toBe("512 B");
    expect(formatStorageSize(2560)).toBe("2.5 KB");
    expect(formatStorageSize(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(oldCopiesButtonText({ copies: 2, bytes: 2560 })).toBe(
      "Clear old copies (2 copies, 2.5 KB)",
    );
    expect(oldCopiesButtonText({ copies: 1, bytes: 512 })).toBe(
      "Clear old copies (1 copy, 512 B)",
    );
    expect(clearOldCopiesDialogDescription({ copies: 2, bytes: 2560 })).toBe(
      "This removes 2 old kept copies and frees about 2.5 KB from browser storage. You cannot undo this clear.",
    );
    expect(clearOldCopiesDialogDescription({ copies: 1, bytes: 512 })).toBe(
      "This removes 1 old kept copy and frees about 512 B from browser storage. You cannot undo this clear.",
    );
    expect(clearedOldCopiesMessage({ copies: 2, bytes: 2560 })).toBe(
      "Cleared 2 old copies and freed 2.5 KB.",
    );
    expect(clearedOldCopiesMessage({ copies: 1, bytes: 512 })).toBe(
      "Cleared 1 old copy and freed 512 B.",
    );
  });

  it("clears old copies when new writes fail and handles missing storage", () => {
    const { data } = memoryStorage();
    const reviewRaw = '{"review":1}';
    const skippedRaw = JSON.stringify({ version: 1, skipped: [] });
    data.set(KEPT_UNDO_KEYS.reviewLog, reviewRaw);
    data.set(SKIPPED_UNDO_ALL_STORAGE_KEY, skippedRaw);
    const failingWrites = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    const sessionData = new Map([[PENDING_UNDO_ALL_STORAGE_KEY, '{"version":1}']]);
    const summary = clearOldKeptUndoCopies(failingWrites, {
      removeItem: (key: string) => {
        sessionData.delete(key);
      },
    });
    expect(summary).toEqual({
      copies: 1,
      bytes: bytes(KEPT_UNDO_KEYS.reviewLog, reviewRaw) + bytes(SKIPPED_UNDO_ALL_STORAGE_KEY, skippedRaw),
    });
    expect(data.size).toBe(0);
    expect(sessionData.size).toBe(0);
    expect(measureOldKeptUndoCopies(null)).toEqual({ copies: 0, bytes: 0 });
    expect(clearOldKeptUndoCopies(null)).toEqual({ copies: 0, bytes: 0 });
  });

  it("reports only the copies it actually removed when a key refuses to go", () => {
    const { data } = memoryStorage();
    const reviewRaw = '{"review":1}';
    data.set(KEPT_UNDO_KEYS.reviewLog, reviewRaw);
    const blocked = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: () => {
        throw new Error("Storage blocked");
      },
    };
    expect(clearOldKeptUndoCopies(blocked)).toEqual({ copies: 0, bytes: 0 });
    expect(data.get(KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
  });
});
