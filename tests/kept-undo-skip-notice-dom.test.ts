// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeptUndoSkipNotice } from "../components/kept-undo-skip-notice";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  persistStoredSkippedUndoAllCopies,
  type SkippedUndoAllCopy,
} from "../lib/kept-undo-skipped";
import { buildKeptUndoScenario } from "./helpers/kept-undo-scenarios";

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
  document.body.innerHTML = "";
});

function skippedReviewCopy(now: Date): SkippedUndoAllCopy {
  const scenario = buildKeptUndoScenario("reviewLog", now);
  const entry = loadKeptUndoRecoveryEntries(
    {
      getItem: (key) => scenario.storage[key] ?? null,
      removeItem: () => undefined,
    },
    now,
  ).find((candidate) => candidate.id === "reviewLog");
  if (!entry) throw new Error("missing review copy");
  return {
    id: entry.id,
    savedAt: entry.savedAt,
    fingerprint: entry.fingerprint,
    label: entry.label,
  };
}

async function mountNotice(): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await React.act(async () => {
    root!.render(React.createElement(KeptUndoSkipNotice));
  });
  return container;
}

describe("cross-tab skip notice", () => {
  it("announces a skip added in another tab and links to the Recovery card", async () => {
    const now = new Date();
    const copy = skippedReviewCopy(now);
    const container = await mountNotice();
    const live = container.querySelector("[data-kept-undo-skip-live]");
    expect(live?.getAttribute("role")).toBe("status");
    expect(live?.getAttribute("aria-live")).toBe("polite");
    expect(live?.textContent).toBe("");
    expect(container.querySelector("[data-kept-undo-skip-notice]")).toBeNull();

    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [copy]);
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

    expect(live?.textContent).toBe("Another tab skipped Review move log clear.");
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(1);
    const notice = container.querySelector("[data-kept-undo-skip-notice]");
    expect(notice?.getAttribute("role")).toBeNull();
    expect(notice?.textContent).toContain("Another tab skipped Review move log clear.");
    const link = notice?.querySelector("[data-kept-undo-skip-notice-link]");
    expect(link?.textContent).toBe("Open Recovery");
    expect(link?.getAttribute("href")).toBe("/settings#settings-recovery");
  });

  it("announces a skip cleared in another tab", async () => {
    const now = new Date();
    const copy = skippedReviewCopy(now);
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), [copy]);
    const raw = window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    const container = await mountNotice();
    const live = container.querySelector("[data-kept-undo-skip-live]");
    expect(live?.textContent).toBe("");
    expect(container.querySelector("[data-kept-undo-skip-notice]")).toBeNull();

    window.localStorage.removeItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SKIPPED_UNDO_ALL_STORAGE_KEY,
          newValue: null,
          oldValue: raw,
        }),
      );
    });

    expect(live?.textContent).toBe(
      "Another tab cleared the skip for Review move log clear.",
    );
    const notice = container.querySelector("[data-kept-undo-skip-notice]");
    expect(notice?.textContent).toContain(
      "Another tab cleared the skip for Review move log clear.",
    );
    expect(notice?.querySelector("[data-kept-undo-skip-notice-link]")?.getAttribute("href")).toBe(
      "/settings#settings-recovery",
    );
  });
});
