// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoPreviewProvider } from "../components/kept-undo-preview-dialog";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider, useToast } from "../components/ui/toast";
import { useKeptActionToast } from "../components/use-kept-action-toast";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryId,
} from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  persistStoredSkippedUndoAllCopies,
} from "../lib/kept-undo-skipped";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
} from "../lib/review-log";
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
    expect(storageSnapshot()).toBe(before);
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
      "No copies are ready to restore. Skipped copies stay skipped.",
    );
    expect(panel.textContent).not.toContain("press Undo all");
    expect(panel.querySelector("[data-kept-undo-batch-skipped]")?.textContent).toContain(
      "Review move log clear",
    );
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  });
});
