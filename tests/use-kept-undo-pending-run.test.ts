// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useKeptUndoPendingRun,
  type KeptUndoPendingRun,
} from "../components/use-kept-undo-pending-run";
import { getBrowserSessionStorage } from "../lib/browser-storage";
import type { KeptUndoRecoveryEntry } from "../lib/kept-undo-catalog";
import {
  persistStoredPendingUndoAll,
  type StoredPendingUndoAll,
} from "../lib/kept-undo-pending";
import { skippedUndoAllCopyKey } from "../lib/kept-undo-skipped";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function entry(
  id: KeptUndoRecoveryEntry["id"],
  savedAt: string,
  label: string,
): KeptUndoRecoveryEntry {
  return { id, savedAt, fingerprint: `${id}-fp`, label } as unknown as KeptUndoRecoveryEntry;
}

const reviewEntry = entry("reviewLog", "2026-12-24T03:00:00.000Z", "Review move log clear");
const deletedEntry = entry("deletedItem", "2026-12-24T02:00:00.000Z", "Deleted Pantry item");

function storedCopy(source: KeptUndoRecoveryEntry) {
  return {
    id: source.id,
    savedAt: source.savedAt,
    fingerprint: source.fingerprint,
    label: source.label,
  };
}

const tokenFor = (id: KeptUndoRecoveryEntry["id"]): string | null => `token-${id}`;

function mountPending(initialEntries: KeptUndoRecoveryEntry[]) {
  const latest: { current: KeptUndoPendingRun | null } = { current: null };
  const onRunDropped = vi.fn();
  let setEntries: React.Dispatch<React.SetStateAction<KeptUndoRecoveryEntry[]>> = () => {};

  function Harness() {
    const [entries, updateEntries] = React.useState(initialEntries);
    setEntries = updateEntries;
    const entriesRef = React.useRef(entries);
    entriesRef.current = entries;
    const state = useKeptUndoPendingRun({
      appReady: true,
      entries,
      entriesRef,
      skippedKeys: new Set<string>(),
      tokenFor,
      onRunDropped,
    });
    latest.current = state;
    return React.createElement(
      "p",
      null,
      `${state.pendingMessage ?? ""}|${state.pendingUndoAll?.remaining.length ?? 0}`,
    );
  }

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  React.act(() => {
    root.render(React.createElement(Harness));
  });
  return {
    latest,
    container,
    onRunDropped,
    setEntries: (next: KeptUndoRecoveryEntry[]) => {
      React.act(() => {
        setEntries(next);
      });
    },
  };
}

describe("useKeptUndoPendingRun ownership", () => {
  it("owns the restored message from reload and clears it when no copy can continue", async () => {
    const stored: StoredPendingUndoAll = {
      stopped: null,
      remaining: [storedCopy(reviewEntry)],
      skipped: [storedCopy(deletedEntry)],
    };
    persistStoredPendingUndoAll(getBrowserSessionStorage(), stored);
    const { latest, container, onRunDropped, setEntries } = mountPending([
      reviewEntry,
      deletedEntry,
    ]);

    expect(latest.current?.pendingUndoAll?.remaining).toEqual([
      { entry: reviewEntry, token: "token-reviewLog" },
    ]);
    expect(latest.current?.restoredPendingRun).toBe(true);
    expect(latest.current?.pendingHeldCopies).toEqual([storedCopy(deletedEntry)]);
    expect(latest.current?.canContinue).toBe(true);
    expect(latest.current?.pendingDropped).toEqual([]);
    expect(latest.current?.pendingMessage).toBe(
      "Continue is ready for 1 copy: Review move log clear. Skipped Deleted Pantry item.",
    );
    expect(container.textContent).toBe(
      "Continue is ready for 1 copy: Review move log clear. Skipped Deleted Pantry item.|1",
    );

    // The waiting copy vanishes, so the run ends and its message goes away.
    await React.act(async () => {
      setEntries([]);
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    expect(latest.current?.pendingMessage).toBeNull();
    expect(latest.current?.restoredPendingRun).toBe(false);
    expect(onRunDropped).toHaveBeenCalledTimes(1);
    expect(container.textContent).toBe("|0");
  });

  it("can clear its own message while the pending run stays open", async () => {
    const stored: StoredPendingUndoAll = {
      stopped: null,
      remaining: [storedCopy(reviewEntry)],
      skipped: [],
    };
    persistStoredPendingUndoAll(getBrowserSessionStorage(), stored);
    const { latest } = mountPending([reviewEntry]);
    expect(latest.current?.pendingMessage).toContain("Continue is ready for 1 copy");

    await React.act(async () => {
      latest.current?.clearPendingMessage();
    });
    expect(latest.current?.pendingMessage).toBeNull();
    expect(latest.current?.pendingUndoAll?.remaining).toHaveLength(1);
  });

  it("owns the skip rules for a pending run", async () => {
    const { latest } = mountPending([reviewEntry, deletedEntry]);

    // Skipping the last usable copy holds every copy the run kept and ends it.
    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(deletedEntry),
        [{ entry: reviewEntry, token: "token-reviewLog" }],
        [],
      );
    });
    expect(latest.current?.pendingHeldCopies).toEqual([storedCopy(deletedEntry)]);
    let saved: readonly ReturnType<typeof storedCopy>[] = [];
    await React.act(async () => {
      saved = latest.current!.skipPendingCopy([storedCopy(reviewEntry)]);
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    expect(saved.map(skippedUndoAllCopyKey)).toEqual([
      skippedUndoAllCopyKey(storedCopy(reviewEntry)),
      skippedUndoAllCopyKey(storedCopy(deletedEntry)),
    ]);

    // Skip all holds the pending copies even when the stored list was empty.
    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(deletedEntry),
        [{ entry: reviewEntry, token: "token-reviewLog" }],
        [],
      );
    });
    await React.act(async () => {
      saved = latest.current!.skipAllPending([]);
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    expect(saved.map(skippedUndoAllCopyKey)).toEqual([
      skippedUndoAllCopyKey(storedCopy(deletedEntry)),
    ]);

    // Unskip all restarts only an open run.
    await React.act(async () => {
      saved = [storedCopy(reviewEntry)];
      expect(latest.current?.unskipAllPending([reviewEntry, deletedEntry])).toBe(false);
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(reviewEntry),
        [{ entry: reviewEntry, token: "token-reviewLog" }],
        [],
      );
    });
    await React.act(async () => {
      expect(latest.current?.unskipAllPending([reviewEntry, deletedEntry])).toBe(true);
    });
    expect(latest.current?.pendingUndoAll).toEqual({
      stopped: null,
      remaining: [
        { entry: reviewEntry, token: "token-reviewLog" },
        { entry: deletedEntry, token: "token-deletedItem" },
      ],
      skipped: [],
    });
  });

  it("owns stop, remove, return, and end updates", async () => {
    const { latest } = mountPending([reviewEntry, deletedEntry]);
    expect(latest.current?.pendingUndoAll).toBeNull();

    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(deletedEntry),
        [{ entry: reviewEntry, token: "token-reviewLog" }],
        [],
      );
    });
    expect(latest.current?.pendingCandidates).toHaveLength(1);

    await React.act(async () => {
      latest.current?.returnPendingCopy(
        deletedEntry,
        skippedUndoAllCopyKey(storedCopy(deletedEntry)),
        [reviewEntry, deletedEntry],
      );
    });
    expect(latest.current?.pendingUndoAll?.stopped).toBeNull();
    expect(latest.current?.pendingUndoAll?.remaining).toEqual([
      { entry: reviewEntry, token: "token-reviewLog" },
      { entry: deletedEntry, token: "token-deletedItem" },
    ]);

    // Unskip all refreshes both tokens and clears the stopped copy.
    await React.act(async () => {
      latest.current?.unskipAllPending([reviewEntry, deletedEntry]);
    });
    expect(latest.current?.pendingUndoAll).toEqual({
      stopped: null,
      remaining: [
        { entry: reviewEntry, token: "token-reviewLog" },
        { entry: deletedEntry, token: "token-deletedItem" },
      ],
      skipped: [],
    });

    await React.act(async () => {
      latest.current?.removePendingCopy("reviewLog");
    });
    expect(latest.current?.pendingUndoAll?.remaining).toEqual([
      { entry: deletedEntry, token: "token-deletedItem" },
    ]);

    await React.act(async () => {
      latest.current?.removePendingCopy("deletedItem");
    });
    expect(latest.current?.pendingUndoAll).toBeNull();

    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(reviewEntry),
        [{ entry: reviewEntry, token: "token-reviewLog" }],
        [],
      );
    });
    await React.act(async () => {
      latest.current?.endPendingRun();
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    expect(latest.current?.pendingCandidates).toEqual([]);
    expect(latest.current?.canContinue).toBe(false);
  });

  it("clears the restored flag when the last waiting copy is undone", async () => {
    const stored: StoredPendingUndoAll = {
      stopped: null,
      remaining: [storedCopy(reviewEntry)],
      skipped: [],
    };
    persistStoredPendingUndoAll(getBrowserSessionStorage(), stored);
    const { latest } = mountPending([reviewEntry]);
    expect(latest.current?.restoredPendingRun).toBe(true);
    await React.act(async () => {
      latest.current?.removePendingCopy("reviewLog");
    });
    expect(latest.current?.pendingUndoAll).toBeNull();
    expect(latest.current?.restoredPendingRun).toBe(false);
  });

  it("builds the Continue skip plan without exposing pending internals", async () => {
    const { latest } = mountPending([reviewEntry, deletedEntry]);
    await React.act(async () => {
      latest.current?.stopPendingAt(
        storedCopy(reviewEntry),
        [{ entry: deletedEntry, token: "token-deletedItem" }],
        [],
      );
    });
    const plan = latest.current!.continueSkipPlan([storedCopy(deletedEntry)]);
    expect(plan.stoppedCopy).toEqual(storedCopy(reviewEntry));
    expect(plan.savedSkips.map(skippedUndoAllCopyKey)).toEqual([
      skippedUndoAllCopyKey(storedCopy(deletedEntry)),
      skippedUndoAllCopyKey(storedCopy(reviewEntry)),
    ]);
    expect(plan.batchSkipped.map(skippedUndoAllCopyKey)).toEqual(
      plan.savedSkips.map(skippedUndoAllCopyKey),
    );
  });
});
