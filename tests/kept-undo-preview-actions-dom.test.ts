// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoPreviewProvider } from "../components/kept-undo-preview-dialog";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider, useToast } from "../components/ui/toast";
import { useKeptActionToast } from "../components/use-kept-action-toast";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import {
  formatKeptUndoMadeAt,
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryId,
} from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
} from "../lib/kept-undo-skipped";
import { PENDING_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-pending";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
} from "../lib/review-log";
import { parsePersisted, STORAGE_KEY } from "../lib/storage";
import {
  buildKeptUndoScenario,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";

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

function seedScenario(scenario: KeptUndoScenario): void {
  for (const [key, value] of Object.entries(scenario.storage)) {
    window.localStorage.setItem(key, value);
  }
}

function combinedBatchStorage(now: Date): Record<string, string> {
  const deleted = buildKeptUndoScenario("deletedItem", now);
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

function storedItemIds(now: Date): string[] {
  const persisted = parsePersisted(window.localStorage.getItem(STORAGE_KEY), now);
  return persisted?.items.map((item) => item.id) ?? [];
}

function storageSnapshot(): string {
  return JSON.stringify(
    Object.fromEntries(
      Array.from({ length: window.localStorage.length }, (_, index) => {
        const key = window.localStorage.key(index);
        return key === null ? ["", null] : [key, window.localStorage.getItem(key)];
      }).sort(([left], [right]) => String(left).localeCompare(String(right))),
    ),
  );
}

function editorScenario(now: Date): KeptUndoScenario {
  const scenario = buildKeptUndoScenario("reviewLog", now);
  const stored = JSON.parse(scenario.storage[KEPT_UNDO_KEYS.reviewLog]!) as {
    entries: Array<{
      id: string;
      movedAt: string;
      itemId: string;
      itemTitle: string;
      fromDate: string;
      toDate: string;
    }>;
  };
  scenario.storage[REVIEW_MOVE_LOG_STORAGE_KEY] = serializeReviewMoveLog([
    { ...stored.entries[0]!, itemTitle: "Edited Card" },
  ]);
  return scenario;
}

async function mountTree(element: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(element);
  });
  return container;
}

async function unmountTree(container: HTMLDivElement): Promise<void> {
  const root = roots.pop();
  if (!root) throw new Error("Missing mounted tree");
  await React.act(async () => {
    root.unmount();
  });
  container.remove();
}

async function mountPendingReviewCard(now: Date): Promise<{
  container: HTMLDivElement;
  review: KeptUndoScenario;
  deleted: KeptUndoScenario;
}> {
  const review = buildKeptUndoScenario("reviewLog", now);
  const deleted = buildKeptUndoScenario(
    "deletedItem",
    new Date(now.getTime() - 60 * 60 * 1000),
  );
  seedStorage({
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  });
  const container = await mountTree(
    withProviders(React.createElement(KeptUndoRecoveryCard)),
  );
  const originalGetItem = Storage.prototype.getItem;
  let reviewReadCount = 0;
  const getItemSpy = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(function (this: Storage, key: string) {
      if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
        reviewReadCount += 1;
        if (reviewReadCount === 2) throw new Error("Storage blocked");
      }
      return originalGetItem.call(this, key);
    });
  try {
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
  } finally {
    getItemSpy.mockRestore();
  }
  return { container, review, deleted };
}

function withProviders(children: React.ReactNode): React.ReactElement {
  return React.createElement(
    ToastProvider,
    null,
    React.createElement(
      AppProvider,
      null,
      React.createElement(KeptUndoPreviewProvider, null, children),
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

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector("dialog[open]");
  if (!dialog) throw new Error("Missing open preview dialog");
  return dialog as HTMLDialogElement;
}

function KeptToastProbe({ id }: { id: KeptUndoRecoveryId }) {
  const { toast } = useToast();
  const { undoAction, previewAction } = useKeptActionToast();
  return React.createElement(
    "button",
    {
      type: "button",
      onClick: () =>
        toast({
          title: "Kept copy made",
          description: "Stored for 24 hours.",
          preview: previewAction(id),
          action: undoAction(
            () => false,
            {
              success: { title: "Undone", description: "Back as it was." },
              failure: { title: "Could not undo", description: "Nothing changed." },
            },
          ),
        }),
    },
    "Show kept toast",
  );
}

describe("shared kept notice Preview", () => {
  it("opens the read-only preview panel without changing data", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoNotices)),
    );
    const notice = container.querySelector("[data-kept-undo-notice]");
    if (!notice) throw new Error("missing shared notice");
    const previewButton = notice.querySelector(
      "[data-kept-undo-notice-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing notice Preview button");
    expect(previewButton.textContent).toBe("Preview");
    expect(buttonByText(scenario.noticeAction, notice)).toBeDefined();
    const before = storageSnapshot();
    previewButton.focus();

    await React.act(async () => {
      previewButton.click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("Preview kept Undo");
    expect(dialog.textContent).toContain("What will change");
    expect(dialog.textContent).toContain("Review move log");
    expect(dialog.textContent).toContain("Added (1)");
    expect(dialog.textContent).toContain("Card 1");
    expect(dialog.textContent).toContain("2026-12-20 → 2026-12-23");
    expect(dialog.textContent).toContain("Undo stays on the notice or toast.");
    expect(dialog.textContent).toContain(
      "Close this panel, then press Undo on the notice or toast to restore this copy.",
    );
    expect(dialog.textContent).not.toContain("Nothing is written until you press Undo.");
    expect(storageSnapshot()).toBe(before);

    await React.act(async () => {
      const close = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
      close.click();
    });
    expect(document.querySelector("[data-kept-undo-dialog-preview]")).toBeNull();
    expect(document.activeElement).toBe(previewButton);
    expect(storageSnapshot()).toBe(before);

    previewButton.focus();
    await React.act(async () => {
      previewButton.click();
    });
    const reopened = openDialog();
    await React.act(async () => {
      reopened.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(document.querySelector("[data-kept-undo-dialog-preview]")).toBeNull();
    expect(document.activeElement).toBe(previewButton);
    expect(storageSnapshot()).toBe(before);
  });

  it("shows why a notice copy cannot restore and changes nothing", async () => {
    const now = new Date();
    const scenario = editorScenario(now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoNotices)),
    );
    const notice = container.querySelector("[data-kept-undo-notice]");
    if (!notice) throw new Error("missing shared notice");
    const previewButton = notice.querySelector(
      "[data-kept-undo-notice-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing notice Preview button");
    const before = storageSnapshot();

    await React.act(async () => {
      previewButton.click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("Preview unavailable");
    expect(dialog.textContent).toContain("Cannot preview this copy.");
    expect(dialog.textContent).toContain(
      "The move log changed while Undo was running. Nothing changed.",
    );
    expect(storageSnapshot()).toBe(before);
  });
});

describe("kept toast Preview", () => {
  it("adds Preview beside Undo and opens the shared preview panel", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("deletedItem", now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(React.createElement(KeptToastProbe, { id: "deletedItem" })),
    );
    const before = storageSnapshot();

    await React.act(async () => {
      buttonByText("Show kept toast", container).click();
    });
    const toast = Array.from(document.querySelectorAll('[role="status"]')).find((node) =>
      node.textContent?.includes("Kept copy made"),
    );
    if (!toast) throw new Error("missing kept toast");
    const previewButton = toast.querySelector(
      "[data-kept-undo-toast-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing toast Preview button");
    expect(previewButton.textContent).toBe("Preview");
    expect(buttonByText("Undo", toast)).toBeDefined();
    previewButton.focus();

    await React.act(async () => {
      previewButton.click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("What will change");
    expect(dialog.textContent).toContain("Cards");
    expect(dialog.textContent).toContain("Added (1)");
    expect(dialog.textContent).toContain("Milk");
    expect(dialog.textContent).toContain("Food · open");
    expect(storageSnapshot()).toBe(before);

    await React.act(async () => {
      const close = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
      close.click();
    });
    expect(document.activeElement).toBe(previewButton);
    expect(document.querySelector("[data-kept-undo-toast-preview]")).not.toBeNull();
    expect(storageSnapshot()).toBe(before);
  });

  it("falls back to main content when the toast closes while the preview is open", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("deletedItem", now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(
        React.createElement(
          React.Fragment,
          null,
          React.createElement("main", { id: "main-content", tabIndex: -1 }),
          React.createElement(KeptToastProbe, { id: "deletedItem" }),
        ),
      ),
    );
    const main = container.querySelector("#main-content") as HTMLElement;

    await React.act(async () => {
      buttonByText("Show kept toast", container).click();
    });
    const toast = Array.from(document.querySelectorAll('[role="status"]')).find((node) =>
      node.textContent?.includes("Kept copy made"),
    );
    if (!toast) throw new Error("missing kept toast");
    const previewButton = toast.querySelector(
      "[data-kept-undo-toast-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing toast Preview button");
    previewButton.focus();
    await React.act(async () => {
      previewButton.click();
    });
    const dialog = openDialog();

    const dismiss = toast.querySelector(
      'button[aria-label="Dismiss notification"]',
    ) as HTMLButtonElement | null;
    if (!dismiss) throw new Error("missing toast dismiss button");
    await React.act(async () => {
      dismiss.click();
    });
    expect(document.querySelector("[data-kept-undo-toast-preview]")).toBeNull();

    await React.act(async () => {
      const close = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
      close.click();
    });
    expect(document.activeElement).toBe(main);
  });

  it("shows why a toast copy cannot restore and changes nothing", async () => {
    const now = new Date();
    const scenario = editorScenario(now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(React.createElement(KeptToastProbe, { id: "reviewLog" })),
    );
    const before = storageSnapshot();

    await React.act(async () => {
      buttonByText("Show kept toast", container).click();
    });
    const previewButton = document.querySelector(
      "[data-kept-undo-toast-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing toast Preview button");

    await React.act(async () => {
      previewButton.click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("Preview unavailable");
    expect(dialog.textContent).toContain("Cannot preview this copy.");
    expect(dialog.textContent).toContain(
      "The move log changed while Undo was running. Nothing changed.",
    );
    expect(storageSnapshot()).toBe(before);
  });
});

describe("Recovery batch Preview", () => {
  it("shows one combined preview for a full batch and changes nothing", async () => {
    const now = new Date();
    seedStorage(combinedBatchStorage(now));
    const before = storageSnapshot();
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    expect(toggle.textContent).toBe("Preview batch");

    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(panel.textContent).toContain("What will change");
    expect(panel.textContent).toContain("2 changes");
    expect(panel.textContent).toContain("Cards");
    expect(panel.textContent).toContain("Milk");
    expect(panel.textContent).toContain("Review move log");
    expect(panel.textContent).toContain("Card 1");
    expect(panel.textContent).not.toContain("Skipped copies:");
    const actions = panel.querySelector("[data-kept-undo-batch-actions]");
    expect(actions).not.toBeNull();
    expect(buttonByText("Undo all", panel)).toBeDefined();
    expect(
      Array.from(container.querySelectorAll("button")).filter(
        (button) => button.textContent?.trim() === "Undo all",
      ),
    ).toHaveLength(1);
    expect(storageSnapshot()).toBe(before);
  });

  it("shows the copies it will drop before writing and matches the panel action", async () => {
    const now = new Date();
    seedStorage(combinedBatchStorage(now));
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const changedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = changedAt;
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));
    const beforeOpen = storageSnapshot();

    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(panel.textContent).toContain("Cards");
    expect(panel.textContent).toContain("Milk");
    expect(panel.textContent).not.toContain("Card 1");
    const willDrop = panel.querySelector("[data-kept-undo-batch-will-drop]");
    expect(willDrop?.textContent).toContain("Will drop before writing");
    expect(willDrop?.textContent).toContain("Review move log clear");
    expect(willDrop?.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(storageSnapshot()).toBe(beforeOpen);

    await React.act(async () => {
      buttonByText("Undo all", panel).click();
    });
    const dropped = container.querySelector("[data-kept-undo-batch-dropped]");
    expect(dropped?.textContent).toContain("Review move log clear");
    expect(dropped?.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(container.querySelector("[data-kept-undo-batch-will-drop]")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    const storedReview = JSON.parse(
      window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog) ?? "{}",
    ) as { clearedAt?: string };
    expect(storedReview.clearedAt).toBe(changedAt);
    expect(storedItemIds(now)).toContain("milk");
  });

  it("undoes ready copies inside the panel and drops a copy that changed while open", async () => {
    const now = new Date();
    seedStorage(combinedBatchStorage(now));
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(buttonByText("Undo all", panel)).toBeDefined();

    // Replace the review copy in storage without a storage event while the panel is open.
    const changedClearedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = changedClearedAt;
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));

    await React.act(async () => {
      buttonByText("Undo all", panel).click();
    });
    const dropped = container.querySelector("[data-kept-undo-batch-dropped]");
    expect(dropped?.textContent).toContain("Review move log clear");
    expect(dropped?.textContent).toContain("A newer change replaced this copy. Nothing changed.");
    const live = container.querySelector("[data-kept-undo-batch-live]");
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.textContent).toContain("1 kept copy undone.");
    expect(live?.textContent).toContain(
      "Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    const storedReview = JSON.parse(
      window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog) ?? "{}",
    ) as { clearedAt?: string };
    expect(storedReview.clearedAt).toBe(changedClearedAt);
    expect(storedItemIds(now)).toContain("milk");
  });

  it("writes nothing and announces the plain reason when every copy changes while open", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const undoAll = buttonByText("Undo all", panel);

    const changedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = changedAt;
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));
    const changedSnapshot = storageSnapshot();

    await React.act(async () => {
      undoAll.click();
    });
    const message = "No copies restored. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.";
    expect(container.querySelector("[data-kept-undo-batch-dropped]")?.textContent).toContain(
      "Review move log clear",
    );
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(message);
    const live = container.querySelector("[data-kept-undo-batch-live]");
    expect(live?.textContent).toBe(message);
    expect(storageSnapshot()).toBe(changedSnapshot);
    expect(storedItemIds(now)).toEqual([]);
    expect(
      container.querySelector('[data-kept-undo-history-row="reviewLog"] [data-kept-undo-made]')
        ?.textContent,
    ).toBe(formatKeptUndoMadeAt(changedAt));
  });

  it("drops an expired copy with a plain reason and restores the ready copy", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;
    vi.setSystemTime(base);
    try {
      const deleted = buildKeptUndoScenario("deletedItem", new Date(base - 2 * hour));
      const review = buildKeptUndoScenario(
        "reviewLog",
        new Date(base + 1000 - day + hour),
      );
      seedStorage({
        ...deleted.storage,
        [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
      });
      const container = await mountTree(
        withProviders(React.createElement(KeptUndoRecoveryCard)),
      );
      expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
      const toggle = container.querySelector(
        "[data-kept-undo-batch-preview-toggle]",
      ) as HTMLButtonElement | null;
      if (!toggle) throw new Error("missing Preview batch button");
      await React.act(async () => {
        toggle.click();
      });
      const panel = container.querySelector("[data-kept-undo-batch-preview]");
      if (!panel) throw new Error("missing batch preview panel");
      const undoAll = buttonByText("Undo all", panel);

      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        undoAll.click();
      });
      const dropped = container.querySelector("[data-kept-undo-batch-dropped]");
      expect(dropped?.textContent).toContain("Review move log clear");
      expect(dropped?.textContent).toContain(
        "The 24-hour Undo copy has expired. Nothing changed.",
      );
      const live = container.querySelector("[data-kept-undo-batch-live]");
      expect(live?.textContent).toContain("1 kept copy undone.");
      expect(live?.textContent).toContain(
        "Dropped Review move log clear: The 24-hour Undo copy has expired. Nothing changed.",
      );
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
      expect(storedItemIds(new Date(base))).toContain("milk");
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces when a skipped copy is cleared from Recovery", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const entries = loadKeptUndoRecoveryEntries(
      {
        getItem: (key) => scenario.storage[key] ?? null,
        removeItem: () => undefined,
      },
      now,
    );
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review entry");
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ]);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const skipLive = container.querySelector("[data-kept-undo-recovery-skip-live]");
    expect(skipLive?.getAttribute("role")).toBe("status");
    expect(skipLive?.getAttribute("aria-live")).toBe("polite");
    expect(skipLive?.textContent).toBe("");
    const clear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!clear) throw new Error("missing Clear button");

    await React.act(async () => {
      clear.click();
    });
    expect(skipLive?.textContent).toBe("Skip cleared for Review move log clear.");
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
  });

  it("names skipped copies and leaves them out of the batch preview", async () => {
    const now = new Date();
    const storage = combinedBatchStorage(now);
    seedStorage(storage);
    const entries = loadKeptUndoRecoveryEntries(
      {
        getItem: (key) => storage[key] ?? null,
        removeItem: () => undefined,
      },
      now,
    );
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review entry");
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ]);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const reviewRow = container.querySelector('[data-kept-undo-history-row="reviewLog"]');
    expect(reviewRow?.querySelector("[data-kept-undo-skipped-badge]")?.textContent).toBe(
      "Skipped",
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(panel.querySelector("[data-kept-undo-batch-skipped]")?.textContent).toContain(
      "Review move log clear",
    );
    expect(panel.textContent).toContain("1 change");
    expect(panel.textContent).toContain("Cards");
    expect(panel.textContent).toContain("Milk");
    expect(panel.textContent).not.toContain("Card 1");
    expect(panel.querySelector('[aria-label="Review move log preview"]')).toBeNull();
    expect(buttonByText("Undo all", container)).toBeDefined();
  });

  it("shows an empty batch when every active copy is skipped", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const entries = loadKeptUndoRecoveryEntries(
      {
        getItem: (key) => scenario.storage[key] ?? null,
        removeItem: () => undefined,
      },
      now,
    );
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review entry");
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ]);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Undo all",
      ),
    ).toBe(false);
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(panel.textContent).toContain("0 changes");
    expect(panel.textContent).toContain("No copies to restore in this batch.");
    expect(panel.textContent).toContain(
      "No copies are ready to restore. Use Unskip to put a copy back in the batch.",
    );
    expect(panel.textContent).not.toContain("press Undo all");
    expect(panel.querySelector("[data-kept-undo-batch-skipped]")?.textContent).toContain(
      "Review move log clear",
    );
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    if (!reviewRow) throw new Error("missing review batch row");
    const unskip = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!unskip) throw new Error("missing row unskip button");
    expect(unskip.textContent).toBe("Unskip");
    expect(unskip.getAttribute("aria-label")).toBe(
      "Unskip copy in batch: Review move log clear",
    );
    await React.act(async () => {
      unskip.click();
    });
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")).toBeNull();
    expect(panel.textContent).toContain("1 change");
    expect(panel.textContent).toContain("Card 1");
    expect(buttonByText("Undo all", container)).toBeDefined();
    expect(buttonByText("Undo all", panel)).toBeDefined();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  });

  it("undoes one copy from a batch row and previews a row on its own", async () => {
    const now = new Date();
    seedStorage(combinedBatchStorage(now));
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const deletedRow = panel.querySelector('[data-kept-undo-batch-row="deletedItem"]');
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    if (!deletedRow || !reviewRow) throw new Error("missing batch row");
    expect(deletedRow.querySelector("[data-kept-undo-batch-row-undo]")).not.toBeNull();
    expect(reviewRow.querySelector("[data-kept-undo-batch-row-undo]")).not.toBeNull();

    const previewButton = reviewRow.querySelector(
      "[data-kept-undo-batch-row-preview]",
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing row preview button");
    await React.act(async () => {
      previewButton.click();
    });
    const rowPreview = reviewRow.querySelector("[data-kept-undo-batch-row-preview-panel]");
    expect(rowPreview?.textContent).toContain("What will change");
    expect(rowPreview?.textContent).toContain("Card 1");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();

    const undoDeleted = deletedRow.querySelector(
      "[data-kept-undo-batch-row-undo]",
    ) as HTMLButtonElement | null;
    if (!undoDeleted) throw new Error("missing row undo button");
    expect(undoDeleted.getAttribute("aria-label")).toBe(
      "Undo copy in batch: Deleted Pantry item",
    );
    await React.act(async () => {
      undoDeleted.click();
    });
    expect(storedItemIds(now)).toContain("milk");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    const historyRows = container.querySelectorAll("[data-kept-undo-history-row]");
    expect(historyRows).toHaveLength(1);
    expect(historyRows[0]?.getAttribute("data-kept-undo-history-row")).toBe("reviewLog");
    const toast = document.querySelector('[data-toast-announce="true"]');
    expect(toast?.getAttribute("role")).toBe("status");
    expect(container.querySelector("[data-kept-undo-batch-live]")?.textContent).toBe("");
  });

  it("shows a skipped batch row with its own buttons and lets that row undo on its own", async () => {
    const now = new Date();
    const storage = combinedBatchStorage(now);
    seedStorage(storage);
    const entries = loadKeptUndoRecoveryEntries(
      {
        getItem: (key) => storage[key] ?? null,
        removeItem: () => undefined,
      },
      now,
    );
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review entry");
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ]);
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    const deletedRow = panel.querySelector('[data-kept-undo-batch-row="deletedItem"]');
    if (!reviewRow || !deletedRow) throw new Error("missing batch row");
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent,
    ).toBe("Skipped");
    expect(deletedRow.querySelector("[data-kept-undo-batch-skipped-badge]")).toBeNull();
    expect(reviewRow.querySelector("[data-kept-undo-batch-row-preview]")).not.toBeNull();
    const undoReview = reviewRow.querySelector(
      "[data-kept-undo-batch-row-undo]",
    ) as HTMLButtonElement | null;
    if (!undoReview) throw new Error("missing skipped row undo button");

    await React.act(async () => {
      undoReview.click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(storedItemIds(now)).toEqual([]);
    const historyRows = container.querySelectorAll("[data-kept-undo-history-row]");
    expect(historyRows).toHaveLength(1);
    expect(historyRows[0]?.getAttribute("data-kept-undo-history-row")).toBe("deletedItem");
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);
    expect(document.querySelector('[data-toast-announce="true"]')?.getAttribute("role")).toBe(
      "status",
    );
  });

  it("shows why a batch row copy expired while the panel was open and changes nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;
    vi.setSystemTime(base);
    try {
      const deleted = buildKeptUndoScenario("deletedItem", new Date(base - 2 * hour));
      const review = buildKeptUndoScenario(
        "reviewLog",
        new Date(base + 1000 - day + hour),
      );
      seedStorage({
        ...deleted.storage,
        [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
      });
      const container = await mountTree(
        withProviders(React.createElement(KeptUndoRecoveryCard)),
      );
      expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
      const toggle = container.querySelector(
        "[data-kept-undo-batch-preview-toggle]",
      ) as HTMLButtonElement | null;
      if (!toggle) throw new Error("missing Preview batch button");
      await React.act(async () => {
        toggle.click();
      });
      const panel = container.querySelector("[data-kept-undo-batch-preview]");
      if (!panel) throw new Error("missing batch preview panel");
      const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
      if (!reviewRow) throw new Error("missing review batch row");
      const undoReview = reviewRow.querySelector(
        "[data-kept-undo-batch-row-undo]",
      ) as HTMLButtonElement | null;
      if (!undoReview) throw new Error("missing review row undo button");

      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        undoReview.click();
      });
      expect(document.body.textContent).toContain(
        "The 24-hour Undo copy has expired. Nothing changed.",
      );
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
      expect(storedItemIds(new Date(base))).toEqual([]);
      const historyRows = container.querySelectorAll("[data-kept-undo-history-row]");
      expect(historyRows).toHaveLength(1);
      expect(historyRows[0]?.getAttribute("data-kept-undo-history-row")).toBe("deletedItem");
      expect(panel.querySelectorAll("[data-kept-undo-batch-row]")).toHaveLength(1);
      expect(panel.querySelector('[data-kept-undo-batch-row="reviewLog"]')).toBeNull();
      expect(document.querySelector('[data-toast-announce="true"]')?.getAttribute("role")).toBe(
        "status",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces a batch result from one live region and keeps the toast silent", async () => {
    const now = new Date();
    seedStorage(combinedBatchStorage(now));
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const changedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { clearedAt: string };
    parsed.clearedAt = changedAt;
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    await React.act(async () => {
      buttonByText("Undo all", panel).click();
    });
    const message =
      "1 kept copy undone. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.";
    const live = container.querySelector("[data-kept-undo-batch-live]");
    expect(live?.textContent).toBe(message);
    const announcers = Array.from(document.querySelectorAll('[role="status"]')).filter(
      (element) => element.textContent?.includes("1 kept copy undone."),
    );
    expect(announcers).toHaveLength(1);
    expect(announcers[0]).toBe(live);
    const silentToast = document.querySelector('[data-toast-announce="false"]');
    expect(silentToast?.getAttribute("role")).toBeNull();
    expect(silentToast?.closest("[aria-live]")).toBeNull();
    expect(silentToast?.textContent).toContain("Kept copies undone");
    expect(silentToast?.textContent).toContain(message);
    expect(document.querySelectorAll('[data-toast-announce="true"]')).toHaveLength(0);
  });

  it("shows the pending Continue batch count and badge by copy identity inside the panel", async () => {
    const now = new Date();
    const hour = 60 * 60 * 1000;
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 2 * hour));
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - hour));
    seedStorage({
      ...deleted.storage,
      [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
    });
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const rows = container.querySelectorAll("[data-kept-undo-history-row]");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute("data-kept-undo-history-row")).toBe("reviewLog");

    const originalGetItem = Storage.prototype.getItem;
    let reviewReadCount = 0;
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
          reviewReadCount += 1;
          if (reviewReadCount === 2) throw new Error("Storage blocked");
        }
        return originalGetItem.call(this, key);
      });
    try {
      await React.act(async () => {
        buttonByText("Undo all", container).click();
      });
    } finally {
      getItemSpy.mockRestore();
    }
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    expect(panel.textContent).toContain("Active copies");
    expect(panel.textContent).toContain("2 copies");
    expect(panel.textContent).toContain("1 copy in this batch.");
    expect(panel.textContent).not.toContain("Card 1");
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    const deletedRow = panel.querySelector('[data-kept-undo-batch-row="deletedItem"]');
    if (!reviewRow || !deletedRow) throw new Error("missing batch row");
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent,
    ).toBe("Skipped");
    expect(deletedRow.querySelector("[data-kept-undo-batch-skipped-badge]")).toBeNull();
    expect(panel.querySelector("[data-kept-undo-preview-continue]")).not.toBeNull();

    const undoDeleted = deletedRow.querySelector(
      "[data-kept-undo-batch-row-undo]",
    ) as HTMLButtonElement | null;
    if (!undoDeleted) throw new Error("missing deleted row undo button");
    await React.act(async () => {
      undoDeleted.click();
    });
    expect(storedItemIds(now)).toContain("milk");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    const historyRows = container.querySelectorAll("[data-kept-undo-history-row]");
    expect(historyRows).toHaveLength(1);
    expect(historyRows[0]?.getAttribute("data-kept-undo-history-row")).toBe("reviewLog");
    expect(panel.querySelectorAll("[data-kept-undo-batch-row]")).toHaveLength(1);
    const reviewEntry = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), now).find(
      (entry) => entry.id === "reviewLog",
    );
    if (!reviewEntry) throw new Error("missing persisted review entry");
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: reviewEntry.id,
        savedAt: reviewEntry.savedAt,
        fingerprint: reviewEntry.fingerprint,
        label: reviewEntry.label,
      },
    ]);
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent,
    ).toBe("Skipped");
    const reviewUnskip = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!reviewUnskip) throw new Error("missing review row unskip button");
    expect(reviewUnskip.textContent).toBe("Unskip");

    await React.act(async () => {
      reviewUnskip.click();
    });
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]"),
    ).toBeNull();
    expect(panel.textContent).toContain("1 change");
    expect(panel.textContent).toContain("Card 1");
    expect(buttonByText("Undo all", panel)).toBeDefined();
  });

  it("skips and unskips one batch row by exact copy identity without clearing it", async () => {
    const now = new Date();
    const storage = combinedBatchStorage(now);
    seedStorage(storage);
    const entries = loadKeptUndoRecoveryEntries(
      {
        getItem: (key) => storage[key] ?? null,
        removeItem: () => undefined,
      },
      now,
    );
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review entry");
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    const deletedRow = panel.querySelector('[data-kept-undo-batch-row="deletedItem"]');
    if (!reviewRow || !deletedRow) throw new Error("missing batch row");
    const reviewSkip = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!reviewSkip) throw new Error("missing row skip button");
    expect(reviewSkip.textContent).toBe("Skip");
    expect(reviewSkip.getAttribute("aria-label")).toBe(
      "Skip copy in batch: Review move log clear",
    );
    const rawReview = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const rawDeleted = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    if (!rawReview || !rawDeleted) throw new Error("missing stored copies");

    await React.act(async () => {
      reviewSkip.click();
    });
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([
      {
        id: review.id,
        savedAt: review.savedAt,
        fingerprint: review.fingerprint,
        label: review.label,
      },
    ]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawReview);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(rawDeleted);
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent).toBe(
      "Skipped",
    );
    const reviewUnskip = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!reviewUnskip) throw new Error("missing row unskip button");
    expect(reviewUnskip.textContent).toBe("Unskip");
    expect(reviewUnskip.getAttribute("aria-label")).toBe(
      "Unskip copy in batch: Review move log clear",
    );
    expect(
      deletedRow
        .querySelector("[data-kept-undo-batch-row-skip]")
        ?.getAttribute("aria-label"),
    ).toBe("Skip copy in batch: Deleted Pantry item");
    expect(panel.textContent).toContain("1 copy in this batch.");
    expect(panel.textContent).toContain("1 change");
    expect(panel.textContent).not.toContain("Card 1");
    expect(panel.querySelector("[data-kept-undo-batch-skipped]")?.textContent).toContain(
      "Review move log clear",
    );
    expect(container.querySelector("[data-kept-undo-recovery-skip-live]")?.textContent).toBe(
      "Skipped copies: Review move log clear.",
    );
    expect(storedItemIds(now)).toEqual([]);

    await React.act(async () => {
      reviewUnskip.click();
    });
    expect(readStoredSkippedUndoAllCopies(getBrowserUndoStorage())).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")).toBeNull();
    const reviewSkipAgain = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!reviewSkipAgain) throw new Error("missing row skip button after unskip");
    expect(reviewSkipAgain.textContent).toBe("Skip");
    expect(reviewSkipAgain.getAttribute("aria-label")).toBe(
      "Skip copy in batch: Review move log clear",
    );
    expect(panel.textContent).toContain("2 copies in this batch.");
    expect(panel.textContent).toContain("2 changes");
    expect(panel.textContent).toContain("Card 1");
    expect(container.querySelector("[data-kept-undo-recovery-skip-live]")?.textContent).toBe(
      "Skip cleared for Review move log clear.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawReview);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(rawDeleted);
    expect(storedItemIds(now)).toEqual([]);
  });

  it("brings an unskipped stopped row back into a pending Continue batch", async () => {
    const now = new Date();
    const hour = 60 * 60 * 1000;
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 2 * hour));
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - hour));
    seedStorage({
      ...deleted.storage,
      [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
    });
    const container = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const originalGetItem = Storage.prototype.getItem;
    let reviewReadCount = 0;
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
          reviewReadCount += 1;
          if (reviewReadCount === 2) throw new Error("Storage blocked");
        }
        return originalGetItem.call(this, key);
      });
    try {
      await React.act(async () => {
        buttonByText("Undo all", container).click();
      });
    } finally {
      getItemSpy.mockRestore();
    }
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
    );
    const toggle = container.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    await React.act(async () => {
      toggle.click();
    });
    const panel = container.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    if (!reviewRow) throw new Error("missing review batch row");
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent).toBe(
      "Skipped",
    );
    expect(panel.textContent).toContain("1 copy in this batch.");
    expect(panel.querySelector("[data-kept-undo-preview-continue]")).not.toBeNull();
    const unskip = reviewRow.querySelector(
      "[data-kept-undo-batch-row-skip]",
    ) as HTMLButtonElement | null;
    if (!unskip) throw new Error("missing row unskip button");
    expect(unskip.textContent).toBe("Unskip");
    await React.act(async () => {
      unskip.click();
    });
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")).toBeNull();
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-row-skip]")?.getAttribute("aria-label"),
    ).toBe("Skip copy in batch: Review move log clear");
    expect(panel.textContent).toContain("2 copies in this batch.");
    expect(panel.textContent).toContain("2 changes");
    expect(panel.textContent).toContain("Card 1");
    const continueButton = panel.querySelector(
      "[data-kept-undo-preview-continue]",
    ) as HTMLButtonElement | null;
    if (!continueButton) throw new Error("missing Continue button");

    await React.act(async () => {
      continueButton.click();
    });
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "2 kept copies undone.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(storedItemIds(now)).toContain("milk");
    expect(window.localStorage.getItem(REVIEW_MOVE_LOG_STORAGE_KEY)).toContain("move-1");
  });

  it("keeps a stopped Continue run and names remaining copies after a Settings reload", async () => {
    const now = new Date();
    const hour = 60 * 60 * 1000;
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 2 * hour));
    const review = buildKeptUndoScenario("reviewLog", new Date(now.getTime() - hour));
    seedStorage({
      ...deleted.storage,
      [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
    });
    const first = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    const originalReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const originalGetItem = Storage.prototype.getItem;
    let reviewReadCount = 0;
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(function (this: Storage, key: string) {
        if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
          reviewReadCount += 1;
          if (reviewReadCount === 2) throw new Error("Storage blocked");
        }
        return originalGetItem.call(this, key);
      });
    try {
      await React.act(async () => {
        buttonByText("Undo all", first).click();
      });
    } finally {
      getItemSpy.mockRestore();
    }
    expect(first.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
    );
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();

    // Mount a new Settings card with the same saved data, as a reload does.
    await unmountTree(first);
    const reloaded = await mountTree(
      withProviders(React.createElement(KeptUndoRecoveryCard)),
    );
    expect(
      reloaded.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe("Continue is ready for 1 copy: Deleted Pantry item. Skipped Review move log clear.");
    expect(reloaded.querySelector("[data-kept-undo-batch-live]")?.textContent).toBe(
      "Continue is ready for 1 copy: Deleted Pantry item. Skipped Review move log clear.",
    );
    expect(buttonByText("Continue", reloaded)).toBeDefined();
    expect(reloaded.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();

    // A restored pending run opens the batch preview straight away and puts
    // focus on the first row's Preview button.
    const toggle = reloaded.querySelector(
      "[data-kept-undo-batch-preview-toggle]",
    ) as HTMLButtonElement | null;
    if (!toggle) throw new Error("missing Preview batch button");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const panel = reloaded.querySelector("[data-kept-undo-batch-preview]");
    if (!panel) throw new Error("missing batch preview panel");
    const firstRowPreview = panel.querySelector(
      '[data-kept-undo-batch-row="reviewLog"] [data-kept-undo-batch-row-preview]',
    );
    expect(firstRowPreview).not.toBeNull();
    expect(document.activeElement).toBe(firstRowPreview);
    expect(panel.textContent).toContain("1 copy in this batch.");
    const reviewRow = panel.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    if (!reviewRow) throw new Error("missing review batch row");
    expect(
      reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")?.textContent,
    ).toBe("Skipped");
    expect(panel.querySelector("[data-kept-undo-preview-continue]")).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(originalReviewRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

    const continueButton = panel.querySelector(
      "[data-kept-undo-preview-continue]",
    ) as HTMLButtonElement | null;
    if (!continueButton) throw new Error("missing Continue button");
    await React.act(async () => {
      continueButton.click();
    });
    expect(reloaded.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Skipped Review move log clear. 1 kept copy undone.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(originalReviewRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(storedItemIds(now)).toContain("milk");
    expect(window.localStorage.getItem(REVIEW_MOVE_LOG_STORAGE_KEY)).not.toContain("move-1");
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

  it("asks before Clear all active copies and keeps every copy on cancel, close, border click, and Escape", async () => {
    const now = new Date();
    const { container, review, deleted } = await mountPendingReviewCard(now);
    const reviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const deletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const skippedRaw = window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    const pendingRaw = window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY);
    expect(reviewRaw).toBe(review.storage[review.copyKey]);
    expect(deletedRaw).toBe(deleted.storage[deleted.copyKey]);
    expect(skippedRaw).not.toBeNull();
    expect(pendingRaw).not.toBeNull();
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toContain(
      "Stopped at Review move log clear",
    );

    const clearAll = container.querySelector(
      "[data-kept-undo-clear-all]",
    ) as HTMLButtonElement | null;
    if (!clearAll) throw new Error("missing Clear all active copies button");
    expect(clearAll.textContent?.trim()).toBe("Clear all");
    expect(clearAll.getAttribute("aria-label")).toBe("Clear all active copies");
    await React.act(async () => {
      clearAll.click();
    });
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) throw new Error("missing Clear all confirm dialog");
    expect(dialog.querySelector("h2")?.textContent).toBe("Clear all active copies?");
    expect(dialog.textContent).toContain(
      "This removes 2 active copies from this device, including 1 skipped copy. Any pending Continue run also ends. Your cards, logs, and other data stay as they are. You can press Undo clear for 5 minutes.",
    );
    const expectAllCopiesIntact = () => {
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(reviewRaw);
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(deletedRaw);
      expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBe(skippedRaw);
      expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBe(pendingRaw);
      expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
      expect(buttonByText("Continue", container)).toBeDefined();
      expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toContain(
        "Stopped at Review move log clear",
      );
    };

    await React.act(async () => {
      buttonByText("Cancel", dialog).click();
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expectAllCopiesIntact();

    await React.act(async () => {
      clearAll.click();
    });
    const closeButton = document.querySelector(
      'dialog[open] button[aria-label="Close dialog"]',
    ) as HTMLButtonElement | null;
    if (!closeButton) throw new Error("missing dialog close button");
    await React.act(async () => {
      closeButton.click();
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expectAllCopiesIntact();

    await React.act(async () => {
      clearAll.click();
    });
    const cancelEventDialog = document.querySelector("dialog[open]");
    if (!cancelEventDialog) throw new Error("missing Clear all dialog for Escape");
    await React.act(async () => {
      cancelEventDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expectAllCopiesIntact();

    await React.act(async () => {
      clearAll.click();
    });
    const backdropDialog = document.querySelector("dialog[open]");
    if (!backdropDialog) throw new Error("missing Clear all dialog for border click");
    await React.act(async () => {
      backdropDialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expectAllCopiesIntact();
  });

  it("clears active and skipped copies and a pending run after Clear all confirm", async () => {
    const now = new Date();
    const { container } = await mountPendingReviewCard(now);
    const dataBefore = window.localStorage.getItem(STORAGE_KEY);
    const reviewLogBefore = window.localStorage.getItem(REVIEW_MOVE_LOG_STORAGE_KEY);
    const clearAll = container.querySelector(
      "[data-kept-undo-clear-all]",
    ) as HTMLButtonElement | null;
    if (!clearAll) throw new Error("missing Clear all active copies button");
    await React.act(async () => {
      clearAll.click();
    });
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) throw new Error("missing Clear all confirm dialog");
    await React.act(async () => {
      buttonByText("Clear all copies", dialog).click();
    });

    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(
      readStoredSkippedUndoAllCopies(getBrowserUndoStorage()),
    ).toEqual([]);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(container.textContent).toContain("No kept Undo copies are active.");
    expect(container.querySelector("[data-kept-undo-batch-preview-toggle]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-clear-all]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-preview-continue]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
      "Cleared 2 active copies, including 1 skipped copy.",
    );
    expect(container.querySelector("[data-kept-undo-batch-live]")?.textContent).toBe(
      "Cleared 2 active copies, including 1 skipped copy.",
    );
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(dataBefore);
    expect(window.localStorage.getItem(REVIEW_MOVE_LOG_STORAGE_KEY)).toBe(reviewLogBefore);
    expect(storedItemIds(now)).not.toContain("milk");
  });
});
