// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "../components/ui/modal";
import { Button } from "../components/ui/button";
import { ToastProvider, useToast } from "../components/ui/toast";
import { useKeptClearUndoApi } from "../components/use-kept-clear-undos";
import { useKeptUndoSlots } from "../components/use-kept-undo-slots";
import { KeptUndoNotice } from "../components/kept-undo-notice";
import {
  REVIEW_CLEAR_UNDO_STORAGE_KEY,
  createReviewClearUndoRecord,
  reviewClearUndoStore,
} from "../lib/review-clear-undo";
import type { ReviewMoveLogEntry } from "../lib/review-log";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
let root: Root | null = null;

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
  if (root) {
    const active = root;
    root = null;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
});

async function mount(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await React.act(async () => {
    root!.render(element);
  });
  return container;
}

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function statusTexts(): string[] {
  return Array.from(document.body.querySelectorAll('[role="status"]')).map(
    (node) => node.textContent ?? "",
  );
}

function moveEntry(): ReviewMoveLogEntry {
  return {
    id: "move-1",
    movedAt: new Date().toISOString(),
    itemId: "card-1",
    itemTitle: "Card 1",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

function ReviewHookProbe({ onApply }: { onApply: (count: number) => void }) {
  const [entries, setEntries] = React.useState<ReviewMoveLogEntry[]>([]);
  const options = {
    getReviewEntries: () => entries,
    setReviewEntries: (next: ReviewMoveLogEntry[]) => {
      setEntries(next);
      if (next.length > 0) onApply(next.length);
    },
    getReminderEntries: () => [],
    setReminderEntries: () => undefined,
    getFocusEntries: () => [],
    setFocusEntries: () => undefined,
  };
  const slots = useKeptUndoSlots({ clearAccess: options });
  const api = useKeptClearUndoApi(slots, options);
  return React.createElement(
    "div",
    null,
    React.createElement("span", { id: "count" }, api.reviewLogUndo ? String(api.reviewLogUndo.count) : "0"),
    React.createElement(
      "button",
      { type: "button", onClick: () => slots.undoWithReason("reviewLog") },
      "Undo",
    ),
  );
}

describe("kept Undo hook across a reload and past 24 hours", () => {
  it("loads an active saved copy on mount, undoes it once, and clears storage", async () => {
    const applied: number[] = [];
    const record = createReviewClearUndoRecord([moveEntry()], new Date(Date.now() - HOUR));
    window.localStorage.setItem(REVIEW_CLEAR_UNDO_STORAGE_KEY, reviewClearUndoStore.serialize(record));

    const container = await mount(React.createElement(ReviewHookProbe, { onApply: (n) => applied.push(n) }));
    expect(container.querySelector("#count")?.textContent).toBe("1");

    await React.act(async () => {
      buttonByText("Undo", container).click();
    });
    expect(applied).toEqual([1]);
    expect(container.querySelector("#count")?.textContent).toBe("0");
    expect(window.localStorage.getItem(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBeNull();
  });

  it("does not load an expired copy and removes it on load", async () => {
    const applied: number[] = [];
    const expired = createReviewClearUndoRecord(
      [moveEntry()],
      new Date(Date.now() - 25 * HOUR),
    );
    window.localStorage.setItem(REVIEW_CLEAR_UNDO_STORAGE_KEY, reviewClearUndoStore.serialize(expired));

    const container = await mount(React.createElement(ReviewHookProbe, { onApply: (n) => applied.push(n) }));
    expect(container.querySelector("#count")?.textContent).toBe("0");
    expect(window.localStorage.getItem(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBeNull();
    await React.act(async () => {
      buttonByText("Undo", container).click();
    });
    expect(applied).toEqual([]);
  });
});

function DialogHarness() {
  const [open, setOpen] = React.useState(false);
  const [confirmed, setConfirmed] = React.useState(0);
  return React.createElement(
    "div",
    null,
    React.createElement("button", { type: "button", onClick: () => setOpen(true) }, "Open dialog"),
    React.createElement("span", { id: "confirmed" }, String(confirmed)),
    React.createElement(Modal, {
      open,
      onClose: () => setOpen(false),
      title: "Delete item?",
      description: "This asks first.",
      footer: React.createElement(
        React.Fragment,
        null,
        React.createElement(Button, { variant: "ghost", onClick: () => setOpen(false) }, "Cancel"),
        React.createElement(
          Button,
          {
            variant: "danger",
            onClick: () => {
              setConfirmed((value) => value + 1);
              setOpen(false);
            },
          },
          "Delete item",
        ),
      ),
    }),
  );
}

describe("kept Undo notice", () => {
  it("calls Undo without passing the click event as a token", async () => {
    const calls: Array<string | undefined> = [];
    const container = await mount(
      React.createElement(KeptUndoNotice, {
        message: "Deleted “Milk” is kept for Undo for 24 hours.",
        actionLabel: "Undo delete",
        onUndo: (token?: string) => {
          calls.push(token);
        },
      }),
    );
    await React.act(async () => {
      buttonByText("Undo delete", container).click();
    });
    expect(calls).toEqual([undefined]);
  });
});

describe("dialog DOM transitions", () => {
  it("opens, cancels, closes, and confirms through real button clicks", async () => {
    const container = await mount(React.createElement(DialogHarness));
    const dialog = () => container.querySelector("dialog") as HTMLDialogElement & { open: boolean };

    expect(dialog().open).toBe(false);
    await React.act(async () => {
      buttonByText("Open dialog", container).click();
    });
    expect(dialog().open).toBe(true);
    expect(container.textContent).toContain("Delete item?");

    await React.act(async () => {
      buttonByText("Cancel", container).click();
    });
    expect(dialog().open).toBe(false);

    await React.act(async () => {
      buttonByText("Open dialog", container).click();
    });
    await React.act(async () => {
      const close = container.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
      close.click();
    });
    expect(dialog().open).toBe(false);

    await React.act(async () => {
      buttonByText("Open dialog", container).click();
    });
    await React.act(async () => {
      const cancelEvent = new Event("cancel", { cancelable: true });
      dialog().dispatchEvent(cancelEvent);
    });
    expect(dialog().open).toBe(false);

    await React.act(async () => {
      buttonByText("Open dialog", container).click();
    });
    await React.act(async () => {
      buttonByText("Delete item", container).click();
    });
    expect(container.querySelector("#confirmed")?.textContent).toBe("1");
    expect(dialog().open).toBe(false);
  });
});

function ToastProbe({ calls }: { calls: { action: number } }) {
  const { toast } = useToast();
  return React.createElement(
    "div",
    null,
    React.createElement(
      "button",
      {
        type: "button",
        onClick: () =>
          toast({
            title: "Action toast",
            action: {
              label: "Undo",
              onClick: () => {
                calls.action += 1;
              },
            },
          }),
      },
      "Show action toast",
    ),
    React.createElement(
      "button",
      { type: "button", onClick: () => toast({ title: "Plain toast" }) },
      "Show plain toast",
    ),
  );
}

describe("toast DOM transitions", () => {
  it("adds a toast, runs its action, dismisses it, and removes it", async () => {
    const calls = { action: 0 };
    const container = await mount(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ToastProbe, { calls }),
      ),
    );

    await React.act(async () => {
      buttonByText("Show action toast", container).click();
    });
    expect(statusTexts().some((text) => text.includes("Action toast"))).toBe(true);

    await React.act(async () => {
      buttonByText("Undo").click();
    });
    expect(calls.action).toBe(1);
    expect(statusTexts().some((text) => text.includes("Action toast"))).toBe(false);

    await React.act(async () => {
      buttonByText("Show plain toast", container).click();
    });
    expect(statusTexts().some((text) => text.includes("Plain toast"))).toBe(true);

    await React.act(async () => {
      const dismiss = document.body.querySelector(
        'button[aria-label="Dismiss notification"]',
      ) as HTMLButtonElement;
      dismiss.click();
    });
    expect(statusTexts().some((text) => text.includes("Plain toast"))).toBe(false);
  });

  it("auto-dismisses a plain toast after its timer", async () => {
    const calls = { action: 0 };
    try {
      vi.useFakeTimers();
      const container = await mount(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(ToastProbe, { calls }),
        ),
      );
      await React.act(async () => {
        buttonByText("Show plain toast", container).click();
      });
      expect(statusTexts().some((text) => text.includes("Plain toast"))).toBe(true);
      await React.act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect(statusTexts().some((text) => text.includes("Plain toast"))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
