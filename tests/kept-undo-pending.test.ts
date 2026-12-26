import { describe, expect, it } from "vitest";
import {
  PENDING_UNDO_ALL_STORAGE_KEY,
  matchStoredPendingUndoAll,
  persistStoredPendingUndoAll,
  readStoredPendingUndoAll,
  toStoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import type { SkippedUndoAllCopy } from "@/lib/kept-undo-skipped";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

const stopped: SkippedUndoAllCopy = {
  id: "reviewLog",
  savedAt: "2026-12-24T03:00:00.000Z",
  fingerprint: "review-fp",
  label: "Review move log clear",
};

const remaining: SkippedUndoAllCopy = {
  id: "deletedItem",
  savedAt: "2026-12-24T02:59:00.000Z",
  fingerprint: "deleted-fp",
  label: "Deleted Pantry item",
};

const skipped: SkippedUndoAllCopy = {
  id: "focusHistory",
  savedAt: "2026-12-24T02:58:00.000Z",
  fingerprint: "focus-fp",
  label: "Focus history clear",
};

describe("pending Continue storage", () => {
  it("round-trips a stopped copy, remaining copies, and skipped copies", () => {
    const storage = new MemoryStorage();
    persistStoredPendingUndoAll(storage, {
      stopped,
      remaining: [remaining],
      skipped: [skipped],
    });
    expect(readStoredPendingUndoAll(storage)).toEqual({
      stopped,
      remaining: [remaining],
      skipped: [skipped],
    });
    expect(storage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toContain('"version":1');

    expect(persistStoredPendingUndoAll(storage, null)).toBe(true);
    expect(storage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(readStoredPendingUndoAll(storage)).toBeNull();
  });

  it("returns false and keeps the earlier saved run when storage refuses a write", () => {
    const backing = new MemoryStorage();
    const failingStorage = {
      getItem: (key: string) => backing.getItem(key),
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
      removeItem: (key: string) => backing.removeItem(key),
    };
    expect(persistStoredPendingUndoAll(backing, { stopped: null, remaining: [remaining], skipped: [] })).toBe(
      true,
    );
    const raw = backing.getItem(PENDING_UNDO_ALL_STORAGE_KEY);
    expect(
      persistStoredPendingUndoAll(failingStorage, { stopped, remaining: [skipped], skipped: [] }),
    ).toBe(false);
    expect(backing.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBe(raw);
    expect(persistStoredPendingUndoAll(null, null)).toBe(true);
  });

  it("accepts a null stopped copy and removes duplicate exact copies", () => {
    const storage = new MemoryStorage();
    const duplicate = { ...remaining, label: "Other label" };
    storage.setItem(
      PENDING_UNDO_ALL_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        stopped: null,
        remaining: [remaining, remaining, duplicate],
        skipped: [skipped, skipped],
      }),
    );
    expect(readStoredPendingUndoAll(storage)).toEqual({
      stopped: null,
      remaining: [remaining],
      skipped: [skipped],
    });
  });

  it("keeps a stopped copy and drops a changed remaining copy on reload", () => {
    const result = matchStoredPendingUndoAll(
      {
        stopped,
        remaining: [remaining, { ...skipped, fingerprint: "old-focus-fp" }],
        skipped: [{ ...skipped, fingerprint: "old-focus-fp" }],
      },
      [stopped, remaining, skipped],
    );
    expect(result).toEqual({ stopped, remaining: [remaining], skipped: [] });
  });

  it("returns null when no remaining copy has the same exact identity", () => {
    const result = matchStoredPendingUndoAll(
      { stopped, remaining: [{ ...remaining, savedAt: "2026-12-24T02:57:00.000Z" }], skipped: [] },
      [stopped, remaining],
    );
    expect(result).toBeNull();
  });

  it("removes a malformed or wrong-version saved run", () => {
    const badValues = [
      "{bad json",
      JSON.stringify({ version: 2, stopped: null, remaining: [], skipped: [] }),
      JSON.stringify({
        version: 1,
        stopped: { ...stopped, fingerprint: "" },
        remaining: [remaining],
        skipped: [],
      }),
      JSON.stringify({
        version: 1,
        stopped: null,
        remaining: [{ ...remaining, id: "unknown" }],
        skipped: [],
      }),
    ];
    for (const raw of badValues) {
      const storage = new MemoryStorage();
      storage.setItem(PENDING_UNDO_ALL_STORAGE_KEY, raw);
      expect(readStoredPendingUndoAll(storage)).toBeNull();
      expect(storage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    }
  });
});

describe("pending Continue storage mapper", () => {
  it("maps null to null and live candidates to exact stored copies", () => {
    expect(toStoredPendingUndoAll(null)).toBeNull();
    const entry = {
      id: remaining.id,
      savedAt: remaining.savedAt,
      fingerprint: remaining.fingerprint,
      label: remaining.label,
    } as never;
    const mapped = toStoredPendingUndoAll({
      stopped,
      remaining: [{ entry, token: "fresh-token" }],
      skipped: [skipped],
    });
    expect(mapped).toEqual({
      stopped,
      remaining: [remaining],
      skipped: [skipped],
    });
    const storage = new MemoryStorage();
    persistStoredPendingUndoAll(storage, mapped);
    expect(readStoredPendingUndoAll(storage)).toEqual(mapped);
  });

  it("copies the skipped list so a later live change does not alter the mapped run", () => {
    const entry = {
      id: remaining.id,
      savedAt: remaining.savedAt,
      fingerprint: remaining.fingerprint,
      label: remaining.label,
    } as never;
    const liveSkipped = [skipped];
    const mapped = toStoredPendingUndoAll({
      stopped: null,
      remaining: [{ entry, token: null }],
      skipped: liveSkipped,
    })!;
    liveSkipped.length = 0;
    expect(mapped.skipped).toEqual([skipped]);
    expect(mapped.stopped).toBeNull();
    expect(mapped.remaining).toEqual([remaining]);
  });
});
