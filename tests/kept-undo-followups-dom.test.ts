// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoPendingNotice } from "../components/kept-undo-pending-notice";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { KeptUndoRecoveryNotice } from "../components/kept-undo-recovery-notice";
import { KeptUndoPreviewProvider } from "../components/kept-undo-preview-dialog";
import { ToastProvider } from "../components/ui/toast";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "../lib/browser-storage";
import { UNDO_ALL_CLAIM_STORAGE_KEY } from "../lib/kept-undo-batch-claim";
import { CLEARED_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-cleared";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  PENDING_UNDO_ALL_CHANGED_EVENT,
  persistStoredPendingUndoAll,
  readStoredPendingUndoAll,
} from "../lib/kept-undo-pending";
import {
  readStoredSkippedUndoAllCopies,
  SKIPPED_UNDO_ALL_STORAGE_KEY,
} from "../lib/kept-undo-skipped";
import { buildKeptUndoScenario } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

beforeAll(() => {
  if (typeof HTMLDialogElement === "undefined") return;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function close(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event("close"));
    },
  });
});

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

function combinedStorage(now: Date): Record<string, string> {
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
  const review = buildKeptUndoScenario("reviewLog", now);
  return {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  };
}

function seedStorage(storage: Record<string, string>): void {
  for (const [key, value] of Object.entries(storage)) {
    window.localStorage.setItem(key, value);
  }
}

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(element);
  });
  return container;
}

function mountCard(): Promise<HTMLDivElement> {
  return mount(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(KeptUndoPreviewProvider, null, React.createElement(KeptUndoRecoveryCard)),
      ),
    ),
  );
}

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function byData<T extends HTMLElement = HTMLElement>(attr: string, scope: ParentNode = document.body): T | null {
  return scope.querySelector<T>(`[${attr}]`);
}

describe("batch preview Skip all and Unskip all", () => {
  it("skips every active copy at once, then puts every copy back in the batch", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const toggle = byData<HTMLButtonElement>("data-kept-undo-batch-preview-toggle", container)!;
    await React.act(async () => {
      toggle.click();
    });
    const panel = byData("data-kept-undo-batch-preview", container)!;
    expect(panel.querySelectorAll("[data-kept-undo-batch-row]")).toHaveLength(2);
    expect(byData("data-kept-undo-batch-skip-all", panel)).not.toBeNull();
    expect(byData("data-kept-undo-batch-unskip-all", panel)).toBeNull();

    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-batch-skip-all", panel)!.click();
    });
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toHaveLength(2);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(panel.querySelectorAll("[data-kept-undo-batch-skipped-badge]")).toHaveLength(2);
    expect(byData("data-kept-undo-batch-skip-all", panel)).toBeNull();
    expect(byData("data-kept-undo-batch-unskip-all", panel)).not.toBeNull();
    expect(panel.textContent).toContain(
      "No copies are ready to restore. Use Unskip to put a copy back in the batch.",
    );
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Undo all",
      ),
    ).toBe(false);
    // Saved copies stay in storage.
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-batch-unskip-all", panel)!.click();
    });
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(panel.querySelectorAll("[data-kept-undo-batch-skipped-badge]")).toHaveLength(0);
    expect(byData("data-kept-undo-batch-unskip-all", panel)).toBeNull();
    expect(byData("data-kept-undo-batch-skip-all", panel)).not.toBeNull();
    expect(panel.textContent).toContain("2 copies in this batch.");
    expect(buttonByText("Undo all", panel)).toBeDefined();
    expect(buttonByText("Undo all", container)).toBeDefined();
  });
});

describe("Undo clear after Clear and Clear all", () => {
  it("puts one cleared row back with its saved skip and clears the safety copy", async () => {
    const now = new Date();
    const storage = combinedStorage(now);
    seedStorage(storage);
    const container = await mountCard();
    const rawReview = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const clear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!clear) throw new Error("missing row Clear button");
    await React.act(async () => {
      clear.click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(1);
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Cleared 1 copy. Undo clear is ready for 5 minutes.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    const undoClear = byData<HTMLButtonElement>("data-kept-undo-undo-clear", container);
    if (!undoClear) throw new Error("missing Undo clear button");
    expect(undoClear.textContent).toContain("Undo clear");

    await React.act(async () => {
      undoClear.click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawReview);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Restored 1 cleared copy.",
    );
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

  it("restores cleared copies after Clear all and keeps a newer copy in place", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const rawReview = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const clearAll = byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!;
    await React.act(async () => {
      clearAll.click();
    });
    const dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear all copies", dialog).click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Cleared 2 active copies.",
    );
    // The same-tab Clear all notice is not called another tab's change.
    expect(byData("data-kept-undo-remote-message", container)).toBeNull();
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

    // A newer copy arrives in one slot before Undo clear runs.
    const replacement = buildKeptUndoScenario(
      "deletedItem",
      new Date(now.getTime() - 5 * 60 * 1000),
    );
    window.localStorage.setItem(KEPT_UNDO_KEYS.deletedItem, replacement.storage[replacement.copyKey]!);
    const replacementRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);

    const undoClear = byData<HTMLButtonElement>("data-kept-undo-undo-clear", container);
    if (!undoClear) throw new Error("missing Undo clear button");
    await React.act(async () => {
      undoClear.click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawReview);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(replacementRaw);
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Restored 1 copy. 1 newer copy stays in place.",
    );
    const rows = container.querySelectorAll("[data-kept-undo-history-row]");
    expect(rows).toHaveLength(2);
    expect(Array.from(rows).map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
      "reviewLog",
      "deletedItem",
    ]);
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

});

describe("Recovery keyboard focus", () => {
  it("moves focus to the next row after a row Clear and to the heading when the last row goes", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const reviewClear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!reviewClear) throw new Error("missing review Clear button");
    reviewClear.focus();
    await React.act(async () => {
      reviewClear.click();
    });
    const nextRow = container.querySelector('[data-kept-undo-history-row="deletedItem"]');
    const nextButton = nextRow?.querySelector("button");
    expect(nextButton).not.toBeNull();
    expect(document.activeElement).toBe(nextButton);

    const deletedClear = container.querySelector(
      'button[aria-label="Clear kept Undo: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!deletedClear) throw new Error("missing deleted Clear button");
    deletedClear.focus();
    await React.act(async () => {
      deletedClear.click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(document.activeElement).toBe(
      container.querySelector("#settings-recovery-title"),
    );
  });

  it("keeps focus on a row when Undo refuses and the row stays", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    // Replace the review copy in storage without a storage event, so Undo refuses.
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = new Date(new Date(parsed.clearedAt).getTime() - 30 * 60 * 1000).toISOString();
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));
    const undo = container.querySelector(
      'button[aria-label="Undo kept copy: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing review Undo button");
    undo.focus();
    await React.act(async () => {
      undo.click();
    });
    expect(
      container.querySelector('[data-kept-undo-history-row="reviewLog"]'),
    ).not.toBeNull();
    expect(document.activeElement).toBe(undo);
  });

  it("returns focus to Clear all after cancel and moves it to the result after confirm", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const clearAll = byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!;
    clearAll.focus();
    await React.act(async () => {
      clearAll.click();
    });
    const dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Cancel", dialog).click();
    });
    expect(document.activeElement).toBe(clearAll);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

    await React.act(async () => {
      clearAll.click();
    });
    const confirmDialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear all copies", confirmDialog).click();
    });
    expect(document.activeElement).toBe(
      container.querySelector("[data-kept-undo-all-message]"),
    );
  });

  it("closes Clear all and moves focus to the heading when another tab clears every copy", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const clearAll = byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!;
    clearAll.focus();
    await React.act(async () => {
      clearAll.click();
    });
    expect(document.querySelector("dialog[open]")).not.toBeNull();

    // Another tab clears every copy while the dialog is open.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(document.activeElement).toBe(
      container.querySelector("#settings-recovery-title"),
    );
  });
});

describe("pending Continue notice outside Settings", () => {
  it("shows the waiting copies, links to Recovery, and updates when the run changes", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const review = buildKeptUndoScenario(
      "reviewLog",
      new Date(now.getTime() - 30 * 60 * 1000),
    );
    seedStorage({
      ...deleted.storage,
      [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
    });
    const active = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), now);
    const deletedEntry = active.find((candidate) => candidate.id === "deletedItem");
    const reviewEntry = active.find((candidate) => candidate.id === "reviewLog");
    if (!deletedEntry || !reviewEntry) throw new Error("missing pending entries");
    const entry = deletedEntry;
    const copy = {
      id: entry.id,
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      label: entry.label,
    };
    const container = await mount(React.createElement(KeptUndoPendingNotice));
    const live = byData("data-kept-undo-pending-live", container)!;
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toBe("");
    expect(byData("data-kept-undo-pending-notice", container)).toBeNull();

    await React.act(async () => {
      persistStoredPendingUndoAll(getBrowserSessionStorage(), {
        stopped: null,
        remaining: [copy],
        skipped: [],
      });
    });
    expect(live.textContent).toBe(
      "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
    );
    const notice = byData("data-kept-undo-pending-notice", container)!;
    expect(notice.getAttribute("role")).toBeNull();
    const link = byData("data-kept-undo-pending-notice-link", notice)!;
    expect(link.textContent).toBe("Open Recovery");
    expect(link.getAttribute("href")).toBe("/settings#settings-recovery");

    await React.act(async () => {
      byData<HTMLButtonElement>('aria-label="Dismiss Continue notice"', notice)!.click();
    });
    expect(byData("data-kept-undo-pending-notice", container)).toBeNull();
    expect(live.textContent).toBe("");

    // A changed run shows a new notice after the old one was dismissed.
    const otherCopy = {
      id: reviewEntry.id,
      savedAt: reviewEntry.savedAt,
      fingerprint: reviewEntry.fingerprint,
      label: reviewEntry.label,
    };
    await React.act(async () => {
      persistStoredPendingUndoAll(getBrowserSessionStorage(), {
        stopped: null,
        remaining: [copy, otherCopy],
        skipped: [],
      });
    });
    expect(byData("data-kept-undo-pending-notice", container)).not.toBeNull();
    expect(live.textContent).toBe(
      "Continue is ready for 2 copies: Deleted Pantry item and Review move log clear. Open Recovery to finish.",
    );
    await React.act(async () => {
      window.dispatchEvent(new Event(PENDING_UNDO_ALL_CHANGED_EVENT));
    });

    // Another tab clears both waiting copies: the notice hides without a reload.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: KEPT_UNDO_KEYS.deletedItem, newValue: null }),
      );
    });
    expect(byData("data-kept-undo-pending-notice", container)).toBeNull();
    expect(live.textContent).toBe("");
    expect(readStoredPendingUndoAll(getBrowserSessionStorage())).not.toBeNull();

    await React.act(async () => {
      persistStoredPendingUndoAll(getBrowserSessionStorage(), null);
    });
    expect(readStoredPendingUndoAll(getBrowserSessionStorage())).toBeNull();
    expect(byData("data-kept-undo-pending-notice", container)).toBeNull();
    expect(live.textContent).toBe("");
  });
});

describe("another-tab Recovery notice", () => {
  it("shows one plain message in the card when another tab removes every copy", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);

    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    expect(byData("data-kept-undo-remote-message", container)?.textContent).toBe(
      "Another tab cleared all Recovery copies.",
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    // The result area keeps its own state and the remote words stay separate.
    expect(container.querySelector("[data-kept-undo-all-message]")).toBeNull();
  });

  it("shows a plain notice outside Settings, links to Recovery, and ignores this tab", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mount(React.createElement(KeptUndoRecoveryNotice));
    const live = byData("data-kept-undo-recovery-notice-live", container)!;
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toBe("");
    expect(byData("data-kept-undo-recovery-notice", container)).toBeNull();

    // A same-tab storage notice does not claim another tab changed copies.
    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.reviewLog, null);
    });
    expect(byData("data-kept-undo-recovery-notice", container)).toBeNull();
    expect(live.textContent).toBe("");

    // Another tab replaces the remaining copy.
    const replacement = buildKeptUndoScenario(
      "deletedItem",
      new Date(now.getTime() - 5 * 60 * 1000),
    );
    const replacementRaw = replacement.storage[replacement.copyKey]!;
    window.localStorage.setItem(KEPT_UNDO_KEYS.deletedItem, replacementRaw);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: KEPT_UNDO_KEYS.deletedItem,
          newValue: replacementRaw,
        }),
      );
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    expect(live.textContent).toBe("Another tab replaced Deleted Pantry item.");
    const notice = byData("data-kept-undo-recovery-notice", container)!;
    expect(notice.getAttribute("role")).toBeNull();
    expect(notice.textContent).toContain("Another tab replaced Deleted Pantry item.");
    const link = byData("data-kept-undo-recovery-notice-link", notice)!;
    expect(link.textContent).toBe("Open Recovery");
    expect(link.getAttribute("href")).toBe("/settings#settings-recovery");

    await React.act(async () => {
      byData<HTMLButtonElement>('aria-label="Dismiss Recovery notice"', notice)!.click();
    });
    expect(byData("data-kept-undo-recovery-notice", container)).toBeNull();
    expect(live.textContent).toBe("");
  });
});

describe("cross-tab batch lock", () => {
  it("blocks Undo all with one plain message while another tab holds the batch claim", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    window.localStorage.setItem(
      UNDO_ALL_CLAIM_STORAGE_KEY,
      JSON.stringify({ version: 1, owner: "other-tab", expiresAt: Date.now() + 5000 }),
    );
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Another tab is running a batch. Wait a moment and try again.",
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(JSON.parse(window.localStorage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)!).owner).toBe(
      "other-tab",
    );

    // Once the other tab releases the claim, Undo all runs.
    window.localStorage.removeItem(UNDO_ALL_CLAIM_STORAGE_KEY);
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "2 kept copies undone.",
    );
    expect(window.localStorage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)).toBeNull();
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
  });

  async function showDroppedBatchRow(container: HTMLDivElement, now: Date) {
    // Change the Review copy so Undo all drops it before writing and keeps
    // the dropped row on screen.
    const reviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!reviewRaw) throw new Error("missing review copy");
    const review = JSON.parse(reviewRaw) as { clearedAt: string };
    review.clearedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(review));
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    const dropped = byData("data-kept-undo-batch-dropped", container);
    expect(dropped?.textContent).toContain("Review move log clear");
  }

  async function holdOtherTabClaim() {
    window.localStorage.setItem(
      UNDO_ALL_CLAIM_STORAGE_KEY,
      JSON.stringify({ version: 1, owner: "other-tab", expiresAt: Date.now() + 5000 }),
    );
  }

  it("clears dropped batch rows when Undo all is blocked by another tab's claim", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    await showDroppedBatchRow(container, now);
    await holdOtherTabClaim();

    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Another tab is running a batch. Wait a moment and try again.",
    );
    expect(byData("data-kept-undo-batch-dropped", container)).toBeNull();
    expect(
      JSON.parse(window.localStorage.getItem(UNDO_ALL_CLAIM_STORAGE_KEY)!).owner,
    ).toBe("other-tab");
  });

  it("keeps dropped batch rows when Clear all is blocked by another tab's claim", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    await showDroppedBatchRow(container, now);
    const reviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const rowsBefore = container.querySelectorAll("[data-kept-undo-history-row]").length;
    await holdOtherTabClaim();

    const clearAll = byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!;
    await React.act(async () => {
      clearAll.click();
    });
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) throw new Error("missing Clear all dialog");
    await React.act(async () => {
      buttonByText("Clear all copies", dialog).click();
    });
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Another tab is running a batch. Wait a moment and try again.",
    );
    expect(byData("data-kept-undo-batch-dropped", container)?.textContent).toContain(
      "Review move log clear",
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(rowsBefore);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
    expect(document.activeElement).toBe(
      container.querySelector("[data-kept-undo-all-message]"),
    );
  });
});
