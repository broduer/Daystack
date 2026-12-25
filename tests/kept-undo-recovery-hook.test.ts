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
import { getBrowserUndoStorage } from "../lib/browser-storage";
import { buildKeptUndoScenario, makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

beforeEach(() => {
  window.localStorage.clear();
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
});
