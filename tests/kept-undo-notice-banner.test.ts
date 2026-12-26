// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptUndoNoticeBanner } from "../components/kept-undo-notice-banner";
import { KeptUndoPendingNotice } from "../components/kept-undo-pending-notice";
import { KeptUndoRecoveryNotice } from "../components/kept-undo-recovery-notice";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
} from "../lib/browser-storage";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { persistStoredPendingUndoAll } from "../lib/kept-undo-pending";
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

function seedCopies(now: Date): void {
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
  const review = buildKeptUndoScenario("reviewLog", now);
  for (const [key, value] of Object.entries(deleted.storage)) {
    window.localStorage.setItem(key, value);
  }
  window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, review.storage[review.copyKey]!);
}

describe("shared keep Undo notice banner", () => {
  it("shows the message, link, and dismiss button and calls onDismiss", async () => {
    const onDismiss = vi.fn();
    const container = await mount(
      React.createElement(KeptUndoNoticeBanner, {
        message: "Another tab cleared all Recovery copies.",
        kind: "recovery",
        onDismiss,
      }),
    );
    const live = container.querySelector("[data-kept-undo-recovery-notice-live]")!;
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toBe("Another tab cleared all Recovery copies.");
    const banner = container.querySelector("[data-kept-undo-recovery-notice]")!;
    expect(banner.className).toContain("border-warn/30");
    const link = container.querySelector("[data-kept-undo-recovery-notice-link]")!;
    expect(link.textContent).toBe("Open Recovery");
    expect(link.getAttribute("href")).toBe("/settings#settings-recovery");
    expect(
      container.querySelector('button[aria-label="Dismiss Recovery notice"]'),
    ).not.toBeNull();
    expect(container.querySelector("[data-kept-undo-pending-notice]")).toBeNull();
    await React.act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss Recovery notice"]')!
        .click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps the live region but hides the card when there is no message", async () => {
    const container = await mount(
      React.createElement(KeptUndoNoticeBanner, {
        message: null,
        kind: "pending",
        onDismiss: () => {},
      }),
    );
    expect(container.querySelector("[data-kept-undo-pending-live]")?.textContent).toBe("");
    expect(container.querySelector("[data-kept-undo-pending-notice]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-recovery-notice-live]")).toBeNull();
  });

  it("picks the pending tone, data hooks, and dismiss label from the kind", async () => {
    const onDismiss = vi.fn();
    const container = await mount(
      React.createElement(KeptUndoNoticeBanner, {
        message: "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
        kind: "pending",
        onDismiss,
      }),
    );
    const live = container.querySelector("[data-kept-undo-pending-live]")!;
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toBe(
      "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
    );
    const banner = container.querySelector("[data-kept-undo-pending-notice]")!;
    expect(banner.className).toContain("border-accent/30");
    const link = container.querySelector("[data-kept-undo-pending-notice-link]")!;
    expect(link.textContent).toBe("Open Recovery");
    expect(link.getAttribute("href")).toBe("/settings#settings-recovery");
    expect(
      container.querySelector('button[aria-label="Dismiss Continue notice"]'),
    ).not.toBeNull();
    expect(container.querySelector("[data-kept-undo-recovery-notice]")).toBeNull();
    await React.act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss Continue notice"]')!
        .click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps the Recovery notice message and dismiss behavior", async () => {
    const now = new Date();
    seedCopies(now);
    const container = await mount(React.createElement(KeptUndoRecoveryNotice));
    expect(container.querySelector("[data-kept-undo-recovery-notice]")).toBeNull();

    window.localStorage.removeItem(KEPT_UNDO_KEYS.reviewLog);
    window.localStorage.removeItem(KEPT_UNDO_KEYS.deletedItem);
    await React.act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
      await new Promise((resolve) => window.setTimeout(resolve, 90));
    });
    const notice = container.querySelector("[data-kept-undo-recovery-notice]")!;
    expect(notice.textContent).toContain("Another tab cleared all Recovery copies.");
    expect(
      container.querySelector("[data-kept-undo-recovery-notice-link]")?.textContent,
    ).toBe("Open Recovery");
    await React.act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss Recovery notice"]')!
        .click();
    });
    expect(container.querySelector("[data-kept-undo-recovery-notice]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-recovery-notice-live]")?.textContent).toBe("");
  });

  it("keeps the pending notice message and dismiss behavior", async () => {
    const now = new Date();
    seedCopies(now);
    const entries = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), now);
    const entry = entries.find((candidate) => candidate.id === "deletedItem");
    if (!entry) throw new Error("missing deleted entry");
    persistStoredPendingUndoAll(getBrowserSessionStorage(), {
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
    });
    const container = await mount(React.createElement(KeptUndoPendingNotice));
    const notice = container.querySelector("[data-kept-undo-pending-notice]")!;
    expect(notice.textContent).toContain(
      "Continue is ready for 1 copy: Deleted Pantry item. Open Recovery to finish.",
    );
    expect(container.querySelector("[data-kept-undo-pending-notice-link]")?.textContent).toBe(
      "Open Recovery",
    );
    await React.act(async () => {
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Dismiss Continue notice"]')!
        .click();
    });
    expect(container.querySelector("[data-kept-undo-pending-notice]")).toBeNull();
    expect(container.querySelector("[data-kept-undo-pending-live]")?.textContent).toBe("");
  });
});
