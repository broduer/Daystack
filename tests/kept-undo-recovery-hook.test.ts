// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useKeptUndoRecovery,
  type KeptUndoRecoveryApp,
} from "../components/use-kept-undo-recovery";
import type { KeptUndoAllCommand, KeptUndoAllResult } from "../lib/kept-undo";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import {
  cardEditUndoStore,
  createCardEditUndoRecord,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { getBrowserSessionStorage, getBrowserUndoStorage } from "../lib/browser-storage";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  skippedUndoAllCopyKey,
} from "../lib/kept-undo-skipped";
import {
  PENDING_UNDO_ALL_STORAGE_KEY,
  readStoredPendingUndoAll,
} from "../lib/kept-undo-pending";
import { buildKeptUndoScenario, makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  if (root) {
    const active = root;
    root = null;
    await React.act(async () => {
      active.unmount();
    });
  }
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("useKeptUndoRecovery orchestration", () => {
  it("refreshes Recovery exactly once after an Undo all batch, even with storage events in the batch", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("deletedItem", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }

    const loadEntries = vi.fn(
      (
        storage: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
        at: Date,
      ) => loadKeptUndoRecoveryEntries(storage, at),
    );
    let loadsDuringBatch = -1;
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => (id === "deletedItem" ? "copy-token" : null),
      undoAllKeptCopies: vi.fn((commands) => {
        window.dispatchEvent(
          new StorageEvent("storage", { key: KEPT_UNDO_KEYS.deletedItem, newValue: null }),
        );
        loadsDuringBatch = loadEntries.mock.calls.length;
        return { undone: commands.length, total: commands.length };
      }),
    };

    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null, loadEntries });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run batch",
      );
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(loadEntries).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual(["deletedItem"]);
    loadEntries.mockClear();

    const button = container.querySelector("button");
    if (!button) throw new Error("missing batch button");
    await React.act(async () => {
      button.click();
    });

    expect(app.undoAllKeptCopies).toHaveBeenCalledTimes(1);
    // The storage event during the batch did not refresh Recovery.
    expect(loadsDuringBatch).toBe(0);
    // One final refresh after the batch finished.
    expect(loadEntries).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.undoAllMessage).toBe("1 kept copy undone.");
  });

  it("refreshes Recovery exactly once after a Continue batch, even with storage events in the batch", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("deletedItem", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const before = makeScenarioItem(now, { id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    const cardEditSavedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(cardEditSavedAt),
      ),
    );

    const loadEntries = vi.fn(
      (
        target: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
        at: Date,
      ) => loadKeptUndoRecoveryEntries(target, at),
    );
    const loadsDuringBatch: number[] = [];
    let batch = 0;
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
          window.dispatchEvent(
            new StorageEvent("storage", { key: KEPT_UNDO_KEYS.deletedItem, newValue: null }),
          );
          loadsDuringBatch.push(loadEntries.mock.calls.length);
          batch += 1;
          if (batch === 1) {
            return {
              undone: 0,
              total: commands.length,
              stopped: {
                id: "cardEdit",
                savedAt: cardEditSavedAt,
                outcome: { undone: false, reason: "replaced" },
              },
            };
          }
          return { undone: commands.length, total: commands.length };
        },
      ),
    };

    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null, loadEntries });
      latestRef.current = recovery;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleUndoAll },
          "Run undo all",
        ),
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleContinue },
          "Run continue",
        ),
      );
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(loadEntries).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "cardEdit",
      "deletedItem",
    ]);
    loadEntries.mockClear();

    const buttons = Array.from(container.querySelectorAll("button"));
    const undoAllButton = buttons.find((button) => button.textContent === "Run undo all");
    const continueButton = buttons.find((button) => button.textContent === "Run continue");
    if (!undoAllButton || !continueButton) throw new Error("missing hook buttons");
    await React.act(async () => {
      undoAllButton.click();
    });
    expect(loadsDuringBatch).toEqual([0]);
    expect(loadEntries).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.canContinue).toBe(true);

    loadEntries.mockClear();
    await React.act(async () => {
      continueButton.click();
    });
    expect(loadsDuringBatch).toEqual([0, 0]);
    expect(loadEntries).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.undoAllMessage).toBe("Skipped Card edit. 1 kept copy undone.");
  });

  it("announces dropped copies and writes nothing when Continue has no ready copies", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("deletedItem", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const before = makeScenarioItem(now, { id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    const cardEditSavedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(cardEditSavedAt),
      ),
    );
    const loadEntries = vi.fn(
      (
        target: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
        at: Date,
      ) => loadKeptUndoRecoveryEntries(target, at),
    );
    const undoAllKeptCopies = vi.fn(
      (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => ({
        undone: 0,
        total: commands.length,
        stopped: {
          id: "cardEdit",
          savedAt: cardEditSavedAt,
          outcome: { undone: false, reason: "replaced" },
        },
      }),
    );
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies,
    };
    let preflightCalls = 0;
    const preflightBatch = (
      entries: Parameters<NonNullable<Parameters<typeof useKeptUndoRecovery>[0]["preflightBatch"]>>[0],
    ) => {
      preflightCalls += 1;
      if (preflightCalls === 1) {
        return {
          ready: entries.map((entry) => ({
            id: entry.id,
            savedAt: entry.savedAt,
            fingerprint: entry.fingerprint,
          })),
          dropped: [],
        };
      }
      return {
        ready: [],
        dropped: [
          {
            label: "Deleted Pantry item",
            description: "The 24-hour Undo copy has expired. Nothing changed.",
          },
        ],
      };
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({
        app,
        toastContext: null,
        preflightBatch,
        loadEntries,
      });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run undo all",
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "cardEdit",
      "deletedItem",
    ]);
    const undoAllButton = container.querySelector("button");
    if (!undoAllButton) throw new Error("missing undo all button");
    await React.act(async () => {
      undoAllButton.click();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(undoAllKeptCopies).toHaveBeenCalledTimes(1);
    loadEntries.mockClear();

    await React.act(async () => {
      latestRef.current?.handleContinue();
    });
    expect(preflightCalls).toBe(2);
    expect(undoAllKeptCopies).toHaveBeenCalledTimes(1);
    expect(latestRef.current?.undoAllMessage).toBe(
      "No copies restored. Dropped Deleted Pantry item: The 24-hour Undo copy has expired. Nothing changed.",
    );
    expect(latestRef.current?.canContinue).toBe(false);
    expect(loadEntries).toHaveBeenCalledTimes(1);
  });

  it("reads a skip added in another tab and names it in the batch", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: () => "copy-token",
      undoAllKeptCopies: () => ({ undone: 0, total: 0 }),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    const entry = latestRef.current?.entries[0];
    if (!entry) throw new Error("missing review copy");
    expect(latestRef.current?.eligibleEntries).toHaveLength(1);

    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [
      {
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      },
    ]);
    const raw = window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SKIPPED_UNDO_ALL_STORAGE_KEY,
          newValue: raw,
          oldValue: null,
        }),
      );
    });

    expect(latestRef.current?.entries).toHaveLength(1);
    expect(latestRef.current?.eligibleEntries).toHaveLength(0);
    expect(latestRef.current?.batchEntries).toHaveLength(0);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Review move log clear"]);
    expect(latestRef.current?.skippedCopyKeys.has(skippedUndoAllCopyKey(entry))).toBe(true);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(raw);
  });

  it("reads a skip cleared in another tab and puts the copy back in the batch", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const storage = getBrowserUndoStorage();
    const entry = loadKeptUndoRecoveryEntries(storage, now).find(
      (candidate) => candidate.id === "reviewLog",
    );
    if (!entry) throw new Error("missing review copy");
    persistStoredSkippedUndoAllCopies(storage, [
      {
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      },
    ]);
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: () => "copy-token",
      undoAllKeptCopies: () => ({ undone: 0, total: 0 }),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.eligibleEntries).toHaveLength(0);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Review move log clear"]);

    await React.act(async () => {
      window.localStorage.removeItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SKIPPED_UNDO_ALL_STORAGE_KEY,
          newValue: null,
          oldValue: "skipped",
        }),
      );
    });

    expect(latestRef.current?.entries).toHaveLength(1);
    expect(latestRef.current?.eligibleEntries).toHaveLength(1);
    expect(latestRef.current?.batchEntries).toHaveLength(1);
    expect(latestRef.current?.batchSkippedLabels).toEqual([]);
    expect(latestRef.current?.skippedCopyKeys.size).toBe(0);
  });

  it("names a remaining copy that changed before Continue in the preview", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - 30 * 60 * 1000));
    for (const scenario of [deleted, review]) {
      for (const [key, value] of Object.entries(scenario.storage)) {
        window.localStorage.setItem(key, value);
      }
    }
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const before = makeScenarioItem(now, {
      id: "b",
      title: "Card B",
      nextAction: "Old next step.",
    });
    const after = { ...before, nextAction: "New next step." };
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now.getTime() - 2 * 60 * 60 * 1000),
      ),
    );
    const deletedEntry = loadKeptUndoRecoveryEntries(storage, now).find(
      (entry) => entry.id === "deletedItem",
    );
    if (!deletedEntry) throw new Error("missing deleted copy");
    let cardEditToken = "old-card-token";
    const commandsSeen: string[][] = [];
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) =>
        id === "cardEdit" ? cardEditToken : `${id}-token`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
        commandsSeen.push(commands.map((command) => command.id));
        if (commandsSeen.length === 1) {
          return {
            undone: 0,
            total: commands.length,
            stopped: {
              id: deletedEntry.id,
              savedAt: deletedEntry.savedAt,
              outcome: { undone: false, reason: "replaced" },
            },
          };
        }
        return { undone: commands.length, total: commands.length };
      },
      ),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null });
      latestRef.current = recovery;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleUndoAll },
          "Run undo all",
        ),
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleContinue },
          "Run continue",
        ),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "reviewLog",
      "cardEdit",
    ]);
    const buttons = Array.from(container.querySelectorAll("button"));
    const undoAllButton = buttons.find((button) => button.textContent === "Run undo all");
    const continueButton = buttons.find((button) => button.textContent === "Run continue");
    if (!undoAllButton || !continueButton) throw new Error("missing hook buttons");

    await React.act(async () => {
      undoAllButton.click();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "cardEdit",
    ]);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Deleted Pantry item"]);

    await React.act(async () => {
      cardEditToken = "new-card-token";
      window.dispatchEvent(
        new StorageEvent("storage", { key: KEPT_UNDO_KEYS.deletedItem, newValue: null }),
      );
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["reviewLog"]);
    expect(latestRef.current?.batchSkippedLabels).toEqual([
      "Deleted Pantry item",
      "Card edit",
    ]);

    await React.act(async () => {
      continueButton.click();
    });
    expect(commandsSeen[1]).toEqual(["reviewLog"]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "Skipped Deleted Pantry item. 1 kept copy undone.",
    );
  });

  it("header Undo all preflight drops one copy and still restores the ready copy", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const commandsSeen: KeptUndoAllCommand[][] = [];
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn((commands: readonly KeptUndoAllCommand[]) => {
        commandsSeen.push([...commands]);
        return { undone: commands.length, total: commands.length };
      }),
    };
    const toast = vi.fn();
    const preflightBatch = vi.fn((entries: readonly { id: string; savedAt: string; fingerprint: string; label: string }[]) => ({
      ready: entries
        .filter((entry) => entry.id === "deletedItem")
        .map((entry) => ({
          id: entry.id,
          savedAt: entry.savedAt,
          fingerprint: entry.fingerprint,
        })),
      dropped: entries
        .filter((entry) => entry.id === "reviewLog")
        .map((entry) => ({
          label: entry.label,
          description: "A newer change replaced this copy. Nothing changed.",
        })),
    }));
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({
        app,
        toastContext: { toast },
        preflightBatch: preflightBatch as NonNullable<
          Parameters<typeof useKeptUndoRecovery>[0]["preflightBatch"]
        >,
      });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run undo all",
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "reviewLog",
    ]);
    const button = container.querySelector("button");
    if (!button) throw new Error("missing undo all button");
    await React.act(async () => {
      button.click();
    });
    expect(preflightBatch).toHaveBeenCalledTimes(1);
    expect(commandsSeen).toEqual([
      [{ id: "deletedItem", savedAt: latestRef.current?.entries[0]?.savedAt, token: "deletedItem-token" }],
    ]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "1 kept copy undone. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
    );
    expect(latestRef.current?.batchDropped).toEqual([
      {
        label: "Review move log clear",
        description: "A newer change replaced this copy. Nothing changed.",
      },
    ]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]?.[0]).toMatchObject({
      title: "Kept copies undone",
      announce: false,
    });
  });

  it("header Undo all with every copy dropped writes nothing and announces the reasons", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const undoAllKeptCopies = vi.fn(() => ({ undone: 0, total: 0 }));
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: () => "copy-token",
      undoAllKeptCopies,
    };
    const toast = vi.fn();
    const preflightBatch = vi.fn(() => ({
      ready: [],
      dropped: [
        {
          label: "Review move log clear",
          description: "The 24-hour Undo copy has expired. Nothing changed.",
        },
      ],
    }));
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({
        app,
        toastContext: { toast },
        preflightBatch: preflightBatch as NonNullable<
          Parameters<typeof useKeptUndoRecovery>[0]["preflightBatch"]
        >,
      });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run undo all",
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries).toHaveLength(1);
    const button = container.querySelector("button");
    if (!button) throw new Error("missing undo all button");
    await React.act(async () => {
      button.click();
    });
    expect(preflightBatch).toHaveBeenCalledTimes(1);
    expect(undoAllKeptCopies).not.toHaveBeenCalled();
    expect(latestRef.current?.undoAllMessage).toBe(
      "No copies restored. Dropped Review move log clear: The 24-hour Undo copy has expired. Nothing changed.",
    );
    expect(latestRef.current?.batchDropped).toEqual([
      {
        label: "Review move log clear",
        description: "The 24-hour Undo copy has expired. Nothing changed.",
      },
    ]);
    expect(latestRef.current?.canContinue).toBe(false);
    expect(latestRef.current?.entries).toHaveLength(1);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]?.[0]).toMatchObject({
      title: "No copies restored",
      announce: false,
    });
  });

  it("rebuilds a stopped Continue run and its remaining copies after a reload with fresh tokens", async () => {
    const now = new Date();
    const review = buildKeptUndoScenario("reviewLog", now);
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const loadEntries = (
      target: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
      at: Date,
    ) => loadKeptUndoRecoveryEntries(target, at);
    const reviewEntry = loadEntries(storage, now).find((entry) => entry.id === "reviewLog");
    if (!reviewEntry) throw new Error("missing review copy");

    let pageLoad = 0;
    const commandsSeen: KeptUndoAllCommand[][] = [];
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token-${pageLoad}`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
          commandsSeen.push(commands.map((command) => ({ ...command })));
          if (commandsSeen.length === 1) {
            return {
              undone: 0,
              total: commands.length,
              stopped: {
                id: reviewEntry.id,
                savedAt: reviewEntry.savedAt,
                outcome: { undone: false, reason: "replaced" },
              },
            };
          }
          return { undone: commands.length, total: commands.length };
        },
      ),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null, loadEntries });
      latestRef.current = recovery;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleUndoAll },
          "Run undo all",
        ),
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleContinue },
          "Run continue",
        ),
      );
    }

    const firstContainer = document.createElement("div");
    document.body.appendChild(firstContainer);
    root = createRoot(firstContainer);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    const firstButtons = Array.from(firstContainer.querySelectorAll("button"));
    const undoAllButton = firstButtons.find((button) => button.textContent === "Run undo all");
    if (!undoAllButton) throw new Error("missing undo all button");
    await React.act(async () => {
      undoAllButton.click();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["deletedItem"]);
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(
      readStoredPendingUndoAll(getBrowserSessionStorage())?.remaining.map((copy) => copy.id),
    ).toEqual(["deletedItem"]);

    const firstRoot = root;
    root = null;
    await React.act(async () => {
      firstRoot.unmount();
    });
    firstContainer.remove();
    pageLoad = 1;

    const secondContainer = document.createElement("div");
    document.body.appendChild(secondContainer);
    root = createRoot(secondContainer);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["deletedItem"]);
    expect(latestRef.current?.batchSkippedLabels).toEqual(
      expect.arrayContaining(["Review move log clear"]),
    );
    expect(latestRef.current?.undoAllMessage).toBe(
      "Continue is ready for 1 copy: Deleted Pantry item. Skipped Review move log clear.",
    );
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

    const continueButton = Array.from(secondContainer.querySelectorAll("button")).find(
      (button) => button.textContent === "Run continue",
    );
    if (!continueButton) throw new Error("missing continue button");
    await React.act(async () => {
      continueButton.click();
    });
    expect(commandsSeen[1]).toEqual([
      { id: "deletedItem", savedAt: expect.any(String), token: "deletedItem-token-1" },
    ]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "Skipped Review move log clear. 1 kept copy undone.",
    );
    expect(latestRef.current?.canContinue).toBe(false);
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

  it("drops a changed remaining copy on reload and clears the run when none remain", async () => {
    const now = new Date();
    const review = buildKeptUndoScenario("reviewLog", now);
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
    const focus = buildKeptUndoScenario("focusHistory", new Date(now.getTime() - 60 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    window.localStorage.setItem(focus.copyKey, focus.storage[focus.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const loadEntries = (
      target: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
      at: Date,
    ) => loadKeptUndoRecoveryEntries(target, at);
    const reviewEntry = loadEntries(storage, now).find((entry) => entry.id === "reviewLog");
    if (!reviewEntry) throw new Error("missing review copy");
    let pageLoad = 0;
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token-${pageLoad}`,
      undoAllKeptCopies: vi.fn((commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
        if (commands.some((command) => command.id === "reviewLog")) {
          return {
            undone: 0,
            total: commands.length,
            stopped: {
              id: reviewEntry.id,
              savedAt: reviewEntry.savedAt,
              outcome: { undone: false, reason: "replaced" },
            },
          };
        }
        return { undone: commands.length, total: commands.length };
      }),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null, loadEntries });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run undo all",
      );
    }
    async function mountPage(load: number): Promise<HTMLDivElement> {
      pageLoad = load;
      const container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      await React.act(async () => {
        root!.render(React.createElement(Harness));
      });
      return container;
    }
    async function unmountPage(container: HTMLDivElement): Promise<void> {
      const active = root;
      root = null;
      await React.act(async () => {
        active!.unmount();
      });
      container.remove();
    }

    const first = await mountPage(0);
    const undoAll = Array.from(first.querySelectorAll("button")).find(
      (button) => button.textContent === "Run undo all",
    );
    if (!undoAll) throw new Error("missing undo all button");
    await React.act(async () => {
      undoAll.click();
    });
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "focusHistory",
    ]);
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    await unmountPage(first);

    // Replace Deleted with a newer copy while the tab is closed. Only Focus is
    // the same exact copy, so the saved run keeps Focus and drops Deleted.
    const replacement = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 5 * 60 * 1000));
    window.localStorage.setItem(replacement.copyKey, replacement.storage[replacement.copyKey]!);
    const second = await mountPage(1);
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["focusHistory"]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "Continue is ready for 1 copy: Focus history clear. Skipped Review move log clear.",
    );
    expect(
      readStoredPendingUndoAll(getBrowserSessionStorage())?.remaining.map((copy) => copy.id),
    ).toEqual(["focusHistory"]);
    await unmountPage(second);

    // Remove the last remaining copy before the next reload. The saved run is
    // cleared, so no old Continue command can come back.
    window.localStorage.removeItem(focus.copyKey);
    await mountPage(2);
    expect(latestRef.current?.canContinue).toBe(false);
    expect(latestRef.current?.undoAllMessage).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(readStoredPendingUndoAll(getBrowserSessionStorage())).toBeNull();
  });

  it("clears a pending run when its last usable copy changes while the hook stays open", async () => {
    const now = new Date();
    const review = buildKeptUndoScenario("reviewLog", now);
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const reviewEntry = loadKeptUndoRecoveryEntries(storage, now).find(
      (entry) => entry.id === "reviewLog",
    );
    if (!reviewEntry) throw new Error("missing review copy");
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn((commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => ({
        undone: 0,
        total: commands.length,
        stopped: {
          id: reviewEntry.id,
          savedAt: reviewEntry.savedAt,
          outcome: { undone: false, reason: "replaced" },
        },
      })),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({ app, toastContext: null });
      latestRef.current = recovery;
      return React.createElement(
        "button",
        { type: "button", onClick: recovery.handleUndoAll },
        "Run undo all",
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    const undoAll = container.querySelector("button");
    if (!undoAll) throw new Error("missing undo all button");
    await React.act(async () => {
      undoAll.click();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.undoAllMessage).toContain("Stopped at Review move log clear");
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: KEPT_UNDO_KEYS.deletedItem, newValue: null }),
      );
    });
    expect(latestRef.current?.canContinue).toBe(false);
    // The stale stopped result goes away with the pending run.
    expect(latestRef.current?.undoAllMessage).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

  it("Continue preflight drops one remaining copy and still restores the other", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const before = makeScenarioItem(now, { id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now.getTime() - 2 * 60 * 60 * 1000),
      ),
    );
    const deletedEntry = loadKeptUndoRecoveryEntries(storage, now).find(
      (entry) => entry.id === "deletedItem",
    );
    if (!deletedEntry) throw new Error("missing deleted copy");
    const commandsSeen: string[][] = [];
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
        commandsSeen.push(commands.map((command) => command.id));
        if (commandsSeen.length === 1) {
          return {
            undone: 0,
            total: commands.length,
            stopped: {
              id: deletedEntry.id,
              savedAt: deletedEntry.savedAt,
              outcome: { undone: false, reason: "replaced" },
            },
          };
        }
        return { undone: commands.length, total: commands.length };
      },
      ),
    };
    let preflightCalls = 0;
    const preflightBatch = vi.fn(
      (list: readonly { id: string; savedAt: string; fingerprint: string; label: string }[]) => {
        preflightCalls += 1;
        if (preflightCalls === 1) {
          return {
            ready: list.map((entry) => ({
              id: entry.id,
              savedAt: entry.savedAt,
              fingerprint: entry.fingerprint,
            })),
            dropped: [],
          };
        }
        return {
          ready: list
            .filter((entry) => entry.id === "cardEdit")
            .map((entry) => ({
              id: entry.id,
              savedAt: entry.savedAt,
              fingerprint: entry.fingerprint,
            })),
          dropped: list
            .filter((entry) => entry.id === "reviewLog")
            .map((entry) => ({
              label: entry.label,
              description: "The 24-hour Undo copy has expired. Nothing changed.",
            })),
        };
      },
    );
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      const recovery = useKeptUndoRecovery({
        app,
        toastContext: null,
        preflightBatch: preflightBatch as NonNullable<
          Parameters<typeof useKeptUndoRecovery>[0]["preflightBatch"]
        >,
      });
      latestRef.current = recovery;
      return React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleUndoAll },
          "Run undo all",
        ),
        React.createElement(
          "button",
          { type: "button", onClick: recovery.handleContinue },
          "Run continue",
        ),
      );
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "reviewLog",
      "cardEdit",
    ]);
    const buttons = Array.from(container.querySelectorAll("button"));
    const undoAllButton = buttons.find((button) => button.textContent === "Run undo all");
    const continueButton = buttons.find((button) => button.textContent === "Run continue");
    if (!undoAllButton || !continueButton) throw new Error("missing hook buttons");
    await React.act(async () => {
      undoAllButton.click();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "cardEdit",
    ]);
    await React.act(async () => {
      continueButton.click();
    });
    expect(preflightCalls).toBe(2);
    expect(commandsSeen[1]).toEqual(["cardEdit"]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "Skipped Deleted Pantry item. 1 kept copy undone. Dropped Review move log clear: The 24-hour Undo copy has expired. Nothing changed.",
    );
    expect(latestRef.current?.batchDropped).toEqual([
      {
        label: "Review move log clear",
        description: "The 24-hour Undo copy has expired. Nothing changed.",
      },
    ]);
    expect(latestRef.current?.canContinue).toBe(false);
  });

  it("one row undo during a pending Continue keeps the other remaining copies", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const before = makeScenarioItem(now, { id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now.getTime() - 2 * 60 * 60 * 1000),
      ),
    );
    const deletedEntry = loadKeptUndoRecoveryEntries(storage, now).find(
      (entry) => entry.id === "deletedItem",
    );
    if (!deletedEntry) throw new Error("missing deleted copy");
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn((commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => ({
        undone: 0,
        total: commands.length,
        stopped: {
          id: deletedEntry.id,
          savedAt: deletedEntry.savedAt,
          outcome: { undone: false, reason: "replaced" },
        },
      })),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "reviewLog",
      "cardEdit",
    ]);
    await React.act(async () => {
      latestRef.current?.handleUndoAll();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "cardEdit",
    ]);

    await React.act(async () => {
      latestRef.current?.handleUndoDone("reviewLog");
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["cardEdit"]);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Deleted Pantry item"]);

    await React.act(async () => {
      latestRef.current?.handleUndoDone("cardEdit");
    });
    expect(latestRef.current?.canContinue).toBe(false);
  });

  it("keys Continue-mode skipped badges by copy identity, not label", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - 30 * 60 * 1000));
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const deletedEntry = loadKeptUndoRecoveryEntries(storage, now).find(
      (entry) => entry.id === "deletedItem",
    );
    if (!deletedEntry) throw new Error("missing deleted copy");
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn((commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => ({
        undone: 0,
        total: commands.length,
        stopped: {
          id: deletedEntry.id,
          savedAt: deletedEntry.savedAt,
          outcome: { undone: false, reason: "replaced" },
        },
      })),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    await React.act(async () => {
      latestRef.current?.handleUndoAll();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    const stopped = latestRef.current?.entries.find((entry) => entry.id === "deletedItem");
    if (!stopped) throw new Error("missing stopped entry");
    expect(latestRef.current?.batchSkippedCopyKeys.has(skippedUndoAllCopyKey(stopped))).toBe(true);

    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    if (!raw) throw new Error("missing stored deleted copy");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    parsed.savedAt = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
    const replacementRaw = JSON.stringify(parsed);
    window.localStorage.setItem(KEPT_UNDO_KEYS.deletedItem, replacementRaw);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: KEPT_UNDO_KEYS.deletedItem,
          newValue: replacementRaw,
        }),
      );
    });
    const replacement = latestRef.current?.entries.find((entry) => entry.id === "deletedItem");
    if (!replacement) throw new Error("missing replacement entry");
    expect(replacement.savedAt).not.toBe(stopped.savedAt);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Deleted Pantry item"]);
    expect(
      latestRef.current?.batchSkippedCopyKeys.has(skippedUndoAllCopyKey(replacement)),
    ).toBe(false);
  });

  it("skips one batch copy by exact identity and unskips it without clearing it", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: () => "copy-token",
      undoAllKeptCopies: () => ({ undone: 0, total: 0 }),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    const entry = latestRef.current?.entries[0];
    if (!entry) throw new Error("missing review copy");
    const rawBefore = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!rawBefore) throw new Error("missing stored review copy");

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("reviewLog");
    });
    expect(latestRef.current?.entries).toHaveLength(1);
    expect(latestRef.current?.eligibleEntries).toHaveLength(0);
    expect(latestRef.current?.batchEntries).toHaveLength(0);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Review move log clear"]);
    expect(latestRef.current?.skippedCopyKeys.has(skippedUndoAllCopyKey(entry))).toBe(true);
    expect(latestRef.current?.batchSkippedCopyKeys.has(skippedUndoAllCopyKey(entry))).toBe(true);
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      },
    ]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawBefore);

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("reviewLog");
    });
    expect(latestRef.current?.entries).toHaveLength(1);
    expect(latestRef.current?.eligibleEntries).toHaveLength(1);
    expect(latestRef.current?.batchEntries).toHaveLength(1);
    expect(latestRef.current?.batchSkippedLabels).toEqual([]);
    expect(latestRef.current?.skippedCopyKeys.size).toBe(0);
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawBefore);
  });

  it("brings an unskipped stopped copy back into a pending Continue batch", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario(
      "deletedItem",
      new Date(now.getTime() - 30 * 60 * 1000),
    );
    const review = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    const commandsSeen: string[][] = [];
    let reviewSavedAt = "";
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
          commandsSeen.push(commands.map((command) => command.id));
          if (commandsSeen.length === 1) {
            return {
              undone: 0,
              total: commands.length,
              stopped: {
                id: "reviewLog",
                savedAt: reviewSavedAt,
                outcome: { undone: false, reason: "replaced" },
              },
            };
          }
          return { undone: commands.length, total: commands.length };
        },
      ),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "deletedItem",
    ]);
    reviewSavedAt =
      latestRef.current?.entries.find((entry) => entry.id === "reviewLog")?.savedAt ?? "";
    expect(reviewSavedAt).not.toBe("");

    await React.act(async () => {
      latestRef.current?.handleUndoAll();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "deletedItem",
    ]);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Review move log clear"]);
    const reviewEntry = latestRef.current?.entries.find((entry) => entry.id === "reviewLog");
    if (!reviewEntry) throw new Error("missing review entry");
    expect(latestRef.current?.batchSkippedCopyKeys.has(skippedUndoAllCopyKey(reviewEntry))).toBe(
      true,
    );
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: reviewEntry.id,
        savedAt: reviewEntry.savedAt,
        fingerprint: reviewEntry.fingerprint,
        label: reviewEntry.label,
      },
    ]);

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("reviewLog");
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "deletedItem",
    ]);
    expect(latestRef.current?.batchSkippedLabels).toEqual([]);
    expect(latestRef.current?.batchSkippedCopyKeys.size).toBe(0);
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);

    await React.act(async () => {
      latestRef.current?.handleContinue();
    });
    expect(commandsSeen[1]).toEqual(["reviewLog", "deletedItem"]);
    expect(latestRef.current?.undoAllMessage).toBe("2 kept copies undone.");
    expect(latestRef.current?.canContinue).toBe(false);
  });

  it("saves every held copy and ends Continue when the last pending copy is skipped", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario(
      "deletedItem",
      new Date(now.getTime() - 30 * 60 * 1000),
    );
    const review = buildKeptUndoScenario("reviewLog", now);
    for (const [key, value] of Object.entries(deleted.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(review.copyKey, review.storage[review.copyKey]!);
    let reviewSavedAt = "";
    const undoAllKeptCopies = vi.fn(
      (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => ({
        undone: 0,
        total: commands.length,
        stopped: {
          id: "reviewLog",
          savedAt: reviewSavedAt,
          outcome: { undone: false, reason: "replaced" },
        },
      }),
    );
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies,
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    const reviewEntry = latestRef.current?.entries.find((entry) => entry.id === "reviewLog");
    const deletedEntry = latestRef.current?.entries.find((entry) => entry.id === "deletedItem");
    if (!reviewEntry || !deletedEntry) throw new Error("missing pending copies");
    reviewSavedAt = reviewEntry.savedAt;

    await React.act(async () => {
      latestRef.current?.handleUndoAll();
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "deletedItem",
    ]);

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("deletedItem");
    });
    expect(latestRef.current?.canContinue).toBe(false);
    expect(latestRef.current?.eligibleEntries).toHaveLength(0);
    expect(latestRef.current?.batchEntries).toHaveLength(0);
    expect(latestRef.current?.batchSkippedLabels).toEqual([
      "Deleted Pantry item",
      "Review move log clear",
    ]);
    expect(latestRef.current?.entries).toHaveLength(2);
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: deletedEntry.id,
        savedAt: deletedEntry.savedAt,
        fingerprint: deletedEntry.fingerprint,
        label: deletedEntry.label,
      },
      {
        id: reviewEntry.id,
        savedAt: reviewEntry.savedAt,
        fingerprint: reviewEntry.fingerprint,
        label: reviewEntry.label,
      },
    ]);
    expect(undoAllKeptCopies).toHaveBeenCalledTimes(1);

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("reviewLog");
    });
    expect(latestRef.current?.eligibleEntries.map((entry) => entry.id)).toEqual(["reviewLog"]);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["reviewLog"]);
    expect(latestRef.current?.batchSkippedLabels).toEqual(["Deleted Pantry item"]);
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: deletedEntry.id,
        savedAt: deletedEntry.savedAt,
        fingerprint: deletedEntry.fingerprint,
        label: deletedEntry.label,
      },
    ]);
  });

  it("names a row skipped during Continue in the result after Continue runs", async () => {
    const now = new Date();
    const review = buildKeptUndoScenario("reviewLog", now);
    const deleted = buildKeptUndoScenario(
      "deletedItem",
      new Date(now.getTime() - 30 * 60 * 1000),
    );
    const focus = buildKeptUndoScenario(
      "focusHistory",
      new Date(now.getTime() - 2 * 60 * 60 * 1000),
    );
    for (const [key, value] of Object.entries(review.storage)) {
      window.localStorage.setItem(key, value);
    }
    window.localStorage.setItem(deleted.copyKey, deleted.storage[deleted.copyKey]!);
    window.localStorage.setItem(focus.copyKey, focus.storage[focus.copyKey]!);
    const commandsSeen: string[][] = [];
    let reviewSavedAt = "";
    const app: KeptUndoRecoveryApp = {
      getKeptUndoCopyToken: (id) => `${id}-token`,
      undoAllKeptCopies: vi.fn(
        (commands: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
          commandsSeen.push(commands.map((command) => command.id));
          if (commandsSeen.length === 1) {
            return {
              undone: 0,
              total: commands.length,
              stopped: {
                id: "reviewLog",
                savedAt: reviewSavedAt,
                outcome: { undone: false, reason: "replaced" },
              },
            };
          }
          return { undone: commands.length, total: commands.length };
        },
      ),
    };
    const latestRef: { current: ReturnType<typeof useKeptUndoRecovery> | null } = {
      current: null,
    };
    function Harness() {
      latestRef.current = useKeptUndoRecovery({ app, toastContext: null });
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(React.createElement(Harness));
    });
    expect(latestRef.current?.entries.map((entry) => entry.id)).toEqual([
      "reviewLog",
      "deletedItem",
      "focusHistory",
    ]);
    reviewSavedAt =
      latestRef.current?.entries.find((entry) => entry.id === "reviewLog")?.savedAt ?? "";

    await React.act(async () => {
      latestRef.current?.handleUndoAll();
    });
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual([
      "deletedItem",
      "focusHistory",
    ]);

    await React.act(async () => {
      latestRef.current?.handleToggleSkip("deletedItem");
    });
    expect(latestRef.current?.canContinue).toBe(true);
    expect(latestRef.current?.batchEntries.map((entry) => entry.id)).toEqual(["focusHistory"]);
    expect(latestRef.current?.batchSkippedLabels).toEqual([
      "Deleted Pantry item",
      "Review move log clear",
    ]);

    await React.act(async () => {
      latestRef.current?.handleContinue();
    });
    expect(commandsSeen[1]).toEqual(["focusHistory"]);
    expect(latestRef.current?.undoAllMessage).toBe(
      "Skipped Deleted Pantry item and Review move log clear. 1 kept copy undone.",
    );
    expect(latestRef.current?.canContinue).toBe(false);
  });
});
