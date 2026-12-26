import { describe, expect, it } from "vitest";
import {
  batchBusyMessage,
  describeRemoteKeptUndoChange,
  nextKeptUndoExpiryDelay,
  pendingContinueRestoredMessage,
  type BatchCopyIdentity,
} from "@/lib/kept-undo-batch";
import {
  UNDO_ALL_CLAIM_STORAGE_KEY,
  UNDO_ALL_CLAIM_TTL_MS,
  acquireUndoAllClaim,
  readUndoAllClaim,
  releaseUndoAllClaim,
} from "@/lib/kept-undo-batch-claim";
import {
  CLEARED_UNDO_ALL_STORAGE_KEY,
  CLEARED_UNDO_ALL_TTL_MS,
  captureClearedUndoSnapshot,
  persistClearedUndoSnapshot,
  readClearedUndoSnapshot,
  restoreClearedUndoResultMessage,
  restoreClearedUndoSnapshot,
} from "@/lib/kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  pendingContinueNoticeMessage,
  type StoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import {
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

const reviewCopy: SkippedUndoAllCopy = {
  id: "reviewLog",
  savedAt: "2026-12-24T03:00:00.000Z",
  fingerprint: "review-fp",
  label: "Review move log clear",
};

const deletedCopy: SkippedUndoAllCopy = {
  id: "deletedItem",
  savedAt: "2026-12-24T02:00:00.000Z",
  fingerprint: "deleted-fp",
  label: "Deleted Pantry item",
};

describe("cross-tab batch claim", () => {
  it("lets one tab hold the claim and blocks another tab until it ends", () => {
    const storage = new MemoryStorage();
    const now = 1_000_000;
    expect(acquireUndoAllClaim(storage, "tab-a", now)).toEqual({ acquired: true });
    expect(readUndoAllClaim(storage, now)).toEqual({
      owner: "tab-a",
      expiresAt: now + UNDO_ALL_CLAIM_TTL_MS,
    });
    expect(acquireUndoAllClaim(storage, "tab-b", now + 1000)).toEqual({
      acquired: false,
      expiresAt: now + UNDO_ALL_CLAIM_TTL_MS,
    });
    // The blocked tab did not take the claim from the owner.
    expect(readUndoAllClaim(storage, now + 1000)?.owner).toBe("tab-a");
    // The same owner can take the claim again.
    expect(acquireUndoAllClaim(storage, "tab-a", now + 1000)).toEqual({ acquired: true });

    releaseUndoAllClaim(storage, "tab-b");
    expect(readUndoAllClaim(storage, now + 1000)?.owner).toBe("tab-a");
    releaseUndoAllClaim(storage, "tab-a");
    expect(storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();
    expect(acquireUndoAllClaim(storage, "tab-b", now + 1000)).toEqual({ acquired: true });
  });

  it("lets a claim expire and removes a malformed claim", () => {
    const storage = new MemoryStorage();
    const now = 1_000_000;
    acquireUndoAllClaim(storage, "tab-a", now, 100);
    expect(readUndoAllClaim(storage, now + 100)).toBeNull();
    expect(storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();

    storage.setItem(UNDO_ALL_CLAIM_STORAGE_KEY, "{bad json");
    expect(readUndoAllClaim(storage, now)).toBeNull();
    expect(storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();
    expect(acquireUndoAllClaim(null, "tab-a", now)).toEqual({ acquired: true });
    expect(batchBusyMessage()).toBe("Another tab is running a batch. Wait a moment and try again.");
  });
});

function identity(copy: SkippedUndoAllCopy): BatchCopyIdentity {
  return { id: copy.id, savedAt: copy.savedAt, fingerprint: copy.fingerprint, label: copy.label };
}

describe("another-tab Recovery messages", () => {
  it("names removed, replaced, and all-cleared copies in plain words", () => {
    expect(describeRemoteKeptUndoChange([], [identity(reviewCopy)])).toBeNull();
    expect(describeRemoteKeptUndoChange([identity(reviewCopy)], [identity(reviewCopy)])).toBeNull();
    expect(describeRemoteKeptUndoChange([identity(reviewCopy)], [])).toBe(
      "Another tab cleared the Recovery copy.",
    );
    expect(describeRemoteKeptUndoChange([identity(reviewCopy), identity(deletedCopy)], [])).toBe(
      "Another tab cleared all Recovery copies.",
    );
    expect(
      describeRemoteKeptUndoChange(
        [identity(reviewCopy), identity(deletedCopy)],
        [identity(deletedCopy)],
      ),
    ).toBe("Another tab removed Review move log clear.");
    expect(
      describeRemoteKeptUndoChange(
        [identity(reviewCopy)],
        [{ ...identity(reviewCopy), fingerprint: "new-fp" }],
      ),
    ).toBe("Another tab replaced Review move log clear.");
    expect(
      describeRemoteKeptUndoChange(
        [identity(reviewCopy), identity(deletedCopy)],
        [{ ...identity(deletedCopy), fingerprint: "new-fp" }],
      ),
    ).toBe(
      "Another tab changed Recovery copies: removed Review move log clear, replaced Deleted Pantry item.",
    );
  });

  it("returns the next expiry timer delay and null with no copies", () => {
    expect(nextKeptUndoExpiryDelay([], 1000)).toBeNull();
    expect(nextKeptUndoExpiryDelay([{ expiresAt: 2000 }, { expiresAt: 5000 }], 1000)).toBe(1025);
    expect(nextKeptUndoExpiryDelay([{ expiresAt: 500 }], 1000)).toBe(0);
  });
});

describe("pending Continue notice", () => {
  it("names the saved copies and returns null with no saved run", () => {
    expect(pendingContinueNoticeMessage(null)).toBeNull();
    const pending: StoredPendingUndoAll = {
      stopped: null,
      remaining: [deletedCopy],
      skipped: [],
    };
    expect(pendingContinueNoticeMessage(pending)).toBe(
      "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
    );
    expect(
      pendingContinueNoticeMessage({
        stopped: deletedCopy,
        remaining: [reviewCopy, deletedCopy],
        skipped: [],
      }),
    ).toBe(
      "Continue is ready for 2 copies: Review move log clear and Deleted Pantry item. Open Recovery to finish.",
    );
    expect(pendingContinueRestoredMessage([{ entry: { label: "Review move log clear" } as never }], ["Deleted Pantry item"])).toBe(
      "Continue is ready for 1 copy: Review move log clear. Skipped Deleted Pantry item.",
    );
  });
});

describe("reversible Clear all safety copy", () => {
  it("captures cleared copies and skips, then puts them back into empty slots", () => {
    const storage = new MemoryStorage();
    const now = 1_000_000;
    storage.setItem(KEPT_UNDO_KEYS.reviewLog, '{"review":1}');
    storage.setItem(KEPT_UNDO_KEYS.deletedItem, '{"deleted":1}');
    persistStoredSkippedUndoAllCopies(storage, [reviewCopy]);
    const snapshot = captureClearedUndoSnapshot(storage, "all", now);
    expect(snapshot.copies).toHaveLength(2);
    expect(snapshot.skipped).toEqual([reviewCopy]);
    persistClearedUndoSnapshot(storage, snapshot);

    storage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    storage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    persistStoredSkippedUndoAllCopies(storage, []);
    storage.removeItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    // A newer copy in the deleted slot must stay in place.
    storage.setItem(KEPT_UNDO_KEYS.deletedItem, '{"deleted":2}');

    const read = readClearedUndoSnapshot(storage, now + 1000);
    expect(read).toEqual(snapshot);
    const result = restoreClearedUndoSnapshot(storage, read!);
    expect(result.restoredKeys).toEqual([KEPT_UNDO_KEYS.reviewLog]);
    expect(result.keptKeys).toEqual([KEPT_UNDO_KEYS.deletedItem]);
    expect(result.skipped).toEqual([reviewCopy]);
    expect(result.skippedChanged).toBe(true);
    expect(storage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe('{"review":1}');
    expect(storage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe('{"deleted":2}');
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([reviewCopy]);
  });

  it("captures one copy with its skip only", () => {
    const storage = new MemoryStorage();
    storage.setItem(KEPT_UNDO_KEYS.reviewLog, '{"review":1}');
    storage.setItem(KEPT_UNDO_KEYS.deletedItem, '{"deleted":1}');
    persistStoredSkippedUndoAllCopies(storage, [reviewCopy, deletedCopy]);
    const snapshot = captureClearedUndoSnapshot(storage, "one", 1000, KEPT_UNDO_KEYS.reviewLog);
    expect(snapshot.kind).toBe("one");
    expect(snapshot.copies).toEqual([
      { key: KEPT_UNDO_KEYS.reviewLog, raw: '{"review":1}' },
    ]);
    expect(snapshot.skipped).toEqual([reviewCopy]);
  });

  it("expires a saved safety copy after five minutes and removes malformed values", () => {
    const storage = new MemoryStorage();
    const now = 5_000_000;
    const snapshot = captureClearedUndoSnapshot(storage, "all", now);
    persistClearedUndoSnapshot(storage, snapshot);
    expect(readClearedUndoSnapshot(storage, now + CLEARED_UNDO_ALL_TTL_MS - 1)).not.toBeNull();
    expect(readClearedUndoSnapshot(storage, now + CLEARED_UNDO_ALL_TTL_MS)).toBeNull();
    expect(storage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();

    for (const raw of [
      "{bad json",
      JSON.stringify({ version: 2, kind: "all", clearedAt: now, copies: [], skipped: [] }),
      JSON.stringify({
        version: 1,
        kind: "all",
        clearedAt: now,
        copies: [{ key: "unknown", raw: "{}" }],
        skipped: [],
      }),
      JSON.stringify({
        version: 1,
        kind: "all",
        clearedAt: now,
        copies: [],
        skipped: [{ ...reviewCopy, fingerprint: "" }],
      }),
    ]) {
      storage.setItem(CLEARED_UNDO_ALL_STORAGE_KEY, raw);
      expect(readClearedUndoSnapshot(storage, now + 1)).toBeNull();
      expect(storage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    }
    persistClearedUndoSnapshot(storage, snapshot);
    persistClearedUndoSnapshot(storage, null);
    expect(storage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(restoreClearedUndoSnapshot(null, snapshot).keptKeys).toEqual([]);
  });

  it("uses plain words for the Undo clear result", () => {
    expect(restoreClearedUndoResultMessage(1, 0)).toBe("Restored 1 cleared copy.");
    expect(restoreClearedUndoResultMessage(2, 0)).toBe("Restored 2 cleared copies.");
    expect(restoreClearedUndoResultMessage(1, 1)).toBe(
      "Restored 1 copy. 1 newer copy stays in place.",
    );
    expect(restoreClearedUndoResultMessage(2, 2)).toBe(
      "Restored 2 copies. 2 newer copies stay in place.",
    );
    expect(restoreClearedUndoResultMessage(0, 1)).toBe(
      "No cleared copies are back. 1 newer copy stays in place.",
    );
    expect(restoreClearedUndoResultMessage(0, 0)).toBe("No cleared copies are left to restore.");
  });
});
