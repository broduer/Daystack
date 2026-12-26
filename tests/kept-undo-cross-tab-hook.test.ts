// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useKeptUndoCrossTab } from "../components/use-kept-undo-cross-tab";
import {
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "../lib/browser-storage";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
} from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { buildKeptUndoScenario } from "./helpers/kept-undo-scenarios";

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

function seedStorage(): { reviewRaw: string } {
  const now = new Date();
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
  const review = buildKeptUndoScenario("reviewLog", now);
  const reviewRaw = review.storage[review.copyKey]!;
  for (const [key, value] of Object.entries(deleted.storage)) {
    window.localStorage.setItem(key, value);
  }
  window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, reviewRaw);
  return { reviewRaw };
}

interface HarnessView {
  remoteMessage: string | null;
  entries: KeptUndoRecoveryEntry[];
  copyAdded: number;
  remoteMessageShown: number;
  clearRemoteNotice: () => void;
  refresh: () => void;
}

function mountCrossTab(): { view: HarnessView; container: HTMLDivElement } {
  const view: HarnessView = {
    remoteMessage: null,
    entries: [],
    copyAdded: 0,
    remoteMessageShown: 0,
    clearRemoteNotice: () => {},
    refresh: () => {},
  };

  function Harness() {
    const entriesRef = React.useRef<KeptUndoRecoveryEntry[]>([]);
    const [, bump] = React.useState(0);
    const refresh = React.useCallback(() => {
      const next = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), new Date());
      entriesRef.current = next;
      view.entries = next;
      bump((count) => count + 1);
    }, []);
    const state = useKeptUndoCrossTab({
      entriesRef,
      refresh,
      isDeferred: () => false,
      onCopyAdded: () => {
        view.copyAdded += 1;
      },
      onRemoteMessage: () => {
        view.remoteMessageShown += 1;
      },
    });
    view.remoteMessage = state.remoteMessage;
    view.clearRemoteNotice = state.clearRemoteNotice;
    view.refresh = refresh;
    return React.createElement("p", null, state.remoteMessage ?? "");
  }

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  React.act(() => {
    root.render(React.createElement(Harness));
  });
  return { view, container };
}

describe("useKeptUndoCrossTab", () => {
  it("cancels a pending remote burst when this tab adds a copy", async () => {
    const { reviewRaw } = seedStorage();
    const { view } = mountCrossTab();
    await React.act(async () => {
      view.refresh();
    });
    expect(view.entries).toHaveLength(2);

    // Another tab clears all copies; the remote burst is still waiting.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });
    expect(view.entries).toHaveLength(0);

    // This tab adds a copy before the burst settles.
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, reviewRaw);
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.reviewLog, reviewRaw);
    });
    expect(view.copyAdded).toBe(1);
    expect(view.remoteMessage).toBeNull();

    await React.act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    // The stale burst would have named the copy this tab did not touch.
    expect(view.remoteMessage).toBeNull();
    expect(view.remoteMessageShown).toBe(0);
  });

  it("cancels a pending remote burst when this tab removes a copy", async () => {
    seedStorage();
    const { view } = mountCrossTab();
    await React.act(async () => {
      view.refresh();
    });

    // Another tab removes one copy; the remote burst is still waiting.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: KEPT_UNDO_KEYS.reviewLog, newValue: null }),
      );
    });

    // This tab removes the other copy before the burst settles.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.deletedItem, null);
    });
    expect(view.entries).toHaveLength(0);
    expect(view.copyAdded).toBe(0);

    await React.act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    expect(view.remoteMessage).toBeNull();
    expect(view.remoteMessageShown).toBe(0);
  });

  it("cancels a pending remote burst when the notice is cleared", async () => {
    seedStorage();
    const { view } = mountCrossTab();
    await React.act(async () => {
      view.refresh();
    });

    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: KEPT_UNDO_KEYS.reviewLog, newValue: null }),
      );
    });
    await React.act(async () => {
      view.clearRemoteNotice();
    });
    await React.act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    expect(view.remoteMessage).toBeNull();
    expect(view.remoteMessageShown).toBe(0);
  });
});
