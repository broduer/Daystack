import { describe, expect, it } from "vitest";
import {
  UNDO_ALL_CLAIM_STORAGE_KEY,
  UNDO_ALL_CLAIM_TTL_MS,
  readUndoAllClaim,
  runWithUndoAllClaim,
} from "@/lib/kept-undo-batch-claim";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
} from "@/lib/kept-undo-catalog";
import {
  applyRowFocus,
  nextRowFocusTarget,
  resolveRowFocusTarget,
} from "@/lib/kept-undo-focus";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  persistStoredPendingUndoAll,
  readStoredPendingContinueNotice,
  type StoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import {
  noteRemoteBurstEvent,
  remoteBurstOutcome,
  startRemoteBurst,
} from "@/lib/kept-undo-remote";
import { buildKeptUndoScenario } from "./helpers/kept-undo-scenarios";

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

describe("one claim flow for batch actions", () => {
  it("runs the work inside the claim and releases it after", () => {
    const storage = new MemoryStorage();
    const now = 1_000_000;
    const outcome = runWithUndoAllClaim(storage, "tab-a", now, () => {
      expect(readUndoAllClaim(storage, now)?.owner).toBe("tab-a");
      return "cleared";
    });
    expect(outcome).toEqual({ ran: true, value: "cleared" });
    expect(storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();
  });

  it("releases the claim when the work throws", () => {
    const storage = new MemoryStorage();
    expect(() =>
      runWithUndoAllClaim(storage, "tab-a", 5_000, () => {
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(storage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();
  });

  it("does not run the work while another tab holds the claim", () => {
    const storage = new MemoryStorage();
    const now = 1_000_000;
    expect(runWithUndoAllClaim(storage, "tab-a", now, () => "first").ran).toBe(true);
    const held = runWithUndoAllClaim(storage, "tab-holder", now, () => "held");
    expect(held).toEqual({ ran: true, value: "held" });
    storage.setItem(
      UNDO_ALL_CLAIM_STORAGE_KEY,
      JSON.stringify({ version: 1, owner: "tab-other", expiresAt: now + UNDO_ALL_CLAIM_TTL_MS }),
    );
    let ran = false;
    const blocked = runWithUndoAllClaim(storage, "tab-a", now + 10, () => {
      ran = true;
      return "nope";
    });
    expect(blocked).toEqual({ ran: false, expiresAt: now + UNDO_ALL_CLAIM_TTL_MS });
    expect(ran).toBe(false);
    expect(readUndoAllClaim(storage, now + 10)?.owner).toBe("tab-other");
  });
});

describe("remote burst tracker", () => {
  const first = { id: "reviewLog" as const, savedAt: "t1", fingerprint: "f1", label: "A" };
  const second = { id: "deletedItem" as const, savedAt: "t2", fingerprint: "f2", label: "B" };

  it("collapses Clear all in another tab into one message", () => {
    let burst = startRemoteBurst([first, second], false);
    burst = noteRemoteBurstEvent(burst, false);
    expect(remoteBurstOutcome(burst, [])).toEqual({
      message: "Another tab cleared all Recovery copies.",
      clearResults: false,
    });
  });

  it("clears the last result when another tab adds a copy", () => {
    let burst = startRemoteBurst([first], false);
    burst = noteRemoteBurstEvent(burst, true);
    expect(remoteBurstOutcome(burst, [first, second])).toEqual({
      message: null,
      clearResults: true,
    });
  });

  it("keeps a removal message when a burst removes one copy", () => {
    const burst = startRemoteBurst([first, second], false);
    expect(remoteBurstOutcome(burst, [first])).toEqual({
      message: "Another tab removed B.",
      clearResults: false,
    });
    expect(remoteBurstOutcome(startRemoteBurst([first], false), [])).toEqual({
      message: "Another tab cleared the Recovery copy.",
      clearResults: false,
    });
  });
});

describe("row focus moves", () => {
  const entries = [{ id: "reviewLog" as const }, { id: "deletedItem" as const }];

  it("picks the next row, else the row above, else the heading", () => {
    expect(nextRowFocusTarget(entries, "reviewLog")).toEqual({
      removedId: "reviewLog",
      nextId: "deletedItem",
    });
    expect(nextRowFocusTarget(entries, "deletedItem")).toEqual({
      removedId: "deletedItem",
      nextId: "reviewLog",
    });
    expect(nextRowFocusTarget([entries[0]!], "reviewLog")).toEqual({
      removedId: "reviewLog",
      nextId: "section",
    });
    expect(nextRowFocusTarget(entries, "shoppingTrip")).toBeNull();
  });

  it("stays put when the row is still present", () => {
    const pending = nextRowFocusTarget(entries, "reviewLog")!;
    expect(resolveRowFocusTarget(pending, entries)).toBeNull();
    expect(resolveRowFocusTarget(pending, [entries[1]!])).toBe("deletedItem");
  });

  it("focuses the next row button, else the Recovery heading", () => {
    const focused: string[] = [];
    const button = { focus: () => focused.push("button") };
    const heading = { focus: () => focused.push("heading") };
    const section = {
      querySelector: (selector: string) =>
        selector === '[data-kept-undo-history-row="deletedItem"]' ? { querySelector: () => button } : null,
    } as unknown as HTMLElement;
    applyRowFocus("deletedItem", section, heading as unknown as HTMLElement);
    expect(focused).toEqual(["button"]);
    applyRowFocus("section", section, heading as unknown as HTMLElement);
    expect(focused).toEqual(["button", "heading"]);
    applyRowFocus("reviewLog", section, heading as unknown as HTMLElement);
    expect(focused).toEqual(["button", "heading", "heading"]);
  });
});

describe("pending Continue notice read", () => {
  const now = new Date("2026-12-24T04:00:00.000Z");

  function seedStorage(): { undo: MemoryStorage; entries: KeptUndoRecoveryEntry[] } {
    const scenario = buildKeptUndoScenario("reviewLog", now);
    const undo = new MemoryStorage();
    undo.setItem(KEPT_UNDO_KEYS.reviewLog, scenario.storage[scenario.copyKey]!);
    return { undo, entries: loadKeptUndoRecoveryEntries(undo, now) };
  }

  function pendingFor(entry: KeptUndoRecoveryEntry): StoredPendingUndoAll {
    return {
      stopped: null,
      remaining: [
        {
          id: entry.id,
          savedAt: entry.savedAt,
          fingerprint: entry.fingerprint,
          label: entry.label,
        },
      ],
      skipped: [],
    };
  }

  it("shows the saved run in the same tab while its copies are active", () => {
    const { undo, entries } = seedStorage();
    const session = new MemoryStorage();
    expect(readStoredPendingContinueNotice(session, undo, now)).toBeNull();
    persistStoredPendingUndoAll(session, pendingFor(entries[0]!));
    expect(readStoredPendingContinueNotice(session, undo, now)).toBe(
      `Continue is ready for 1 copy: ${entries[0]!.label}. Open Recovery to finish.`,
    );
  });

  it("hides the notice when another tab cleared the waiting copies", () => {
    const { undo, entries } = seedStorage();
    const session = new MemoryStorage();
    persistStoredPendingUndoAll(session, pendingFor(entries[0]!));
    undo.removeItem(KEPT_UNDO_KEYS.reviewLog);
    expect(readStoredPendingContinueNotice(session, undo, now)).toBeNull();
  });

  it("hides the notice when there is no saved run", () => {
    const { undo } = seedStorage();
    expect(readStoredPendingContinueNotice(new MemoryStorage(), undo, now)).toBeNull();
    expect(readStoredPendingContinueNotice(null, undo, now)).toBeNull();
  });
});
