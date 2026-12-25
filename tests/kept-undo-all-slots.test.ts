// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { notifyBrowserStorageKey } from "../lib/browser-storage";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider } from "../components/ui/toast";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";
import {
  KEPT_UNDO_RESTORE_STORAGE_KEYS,
  keptUndoRestoreMismatch,
} from "./helpers/kept-undo-restore-assertions";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
} from "../lib/review-log";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

function seedScenario(scenario: KeptUndoScenario): void {
  for (const [key, value] of Object.entries(scenario.storage)) {
    window.localStorage.setItem(key, value);
  }
}

function expectScenarioRestored(scenario: KeptUndoScenario): void {
  const raw = Object.fromEntries(
    KEPT_UNDO_RESTORE_STORAGE_KEYS.map((key) => [key, window.localStorage.getItem(key)]),
  );
  expect(keptUndoRestoreMismatch(raw, scenario.restoreExpectation)).toBeNull();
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

function buttonByText(text: string, scope: ParentNode): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function storageSnapshot(): Record<string, string | null> {
  return Object.fromEntries(
    Array.from({ length: window.localStorage.length }, (_, index) => {
      const key = window.localStorage.key(index);
      return key === null ? ["", null] : [key, window.localStorage.getItem(key)];
    }).sort(([left], [right]) => String(left).localeCompare(String(right))),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop()!;
    await React.act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("kept Undo scenario coverage", () => {
  it("covers every kept Undo storage key", () => {
    expect([...ALL_KEPT_UNDO_KINDS].sort()).toEqual(Object.keys(KEPT_UNDO_KEYS).sort());
  });
});

describe("every kept Undo slot kind in Recovery", () => {
  for (const id of ALL_KEPT_UNDO_KINDS) {
    it(`lists ${id} in Recovery and Undo restores it`, async () => {
      const now = Date.now();
      const scenario = buildKeptUndoScenario(id, new Date(now));
      seedScenario(scenario);

      const container = await mountTree(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            AppProvider,
            null,
            React.createElement(KeptUndoRecoveryCard),
          ),
        ),
      );

      expect(container.textContent).toContain(scenario.recoveryLabel);
      expect(container.textContent).toContain(`Restores ${scenario.recoveryRestores}.`);
      const undo = container.querySelector(
        `button[aria-label="Undo kept copy: ${scenario.recoveryLabel}"]`,
      ) as HTMLButtonElement | null;
      if (!undo) throw new Error(`missing Recovery Undo for ${id}`);
      expect(undo.disabled).toBe(false);

      // Preview shows what Undo will restore and leaves every stored key unchanged.
      const beforePreview = storageSnapshot();
      const previewButton = container.querySelector(
        `button[aria-label="Preview kept Undo: ${scenario.recoveryLabel}"]`,
      ) as HTMLButtonElement | null;
      if (!previewButton) throw new Error(`missing Recovery Preview for ${id}`);
      expect(previewButton.disabled).toBe(false);
      await React.act(async () => {
        previewButton.click();
      });
      const preview = container.querySelector("[data-kept-undo-preview]");
      if (!preview) throw new Error(`missing preview panel for ${id}`);
      expect(preview.textContent).toContain("What will change");
      expect(preview.textContent).toContain("Nothing is written until you press Undo.");
      expect(preview.textContent).toMatch(/\d+ changes?/);
      expect(storageSnapshot()).toEqual(beforePreview);

      await React.act(async () => {
        undo.click();
      });

      expect(window.localStorage.getItem(scenario.copyKey)).toBeNull();
      expect(container.textContent).not.toContain(`Restores ${scenario.recoveryRestores}.`);
      expectScenarioRestored(scenario);
    });
  }
});

describe("Recovery preview refusal", () => {
  it("recomputes an open preview when its copy is replaced", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const container = await mountTree(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(KeptUndoRecoveryCard),
        ),
      ),
    );
    const previewButton = container.querySelector(
      'button[aria-label="Preview kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing preview button");
    await React.act(async () => {
      previewButton.click();
    });
    const preview = container.querySelector("[data-kept-undo-preview]");
    if (!preview) throw new Error("missing preview panel");
    expect(preview.textContent).toContain("Card 1");

    const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    if (!raw) throw new Error("missing review copy");
    const parsed = JSON.parse(raw) as { entries: Array<{ itemTitle: string }> };
    parsed.entries[0]!.itemTitle = "Fresh Move";
    const nextRaw = JSON.stringify(parsed);
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, nextRaw);
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.reviewLog, nextRaw);
    });

    const updated = container.querySelector("[data-kept-undo-preview]");
    if (!updated) throw new Error("missing updated preview panel");
    expect(updated.textContent).toContain("Fresh Move");
    expect(updated.textContent).not.toContain("Card 1");
  });

  it("shows why a copy cannot restore and changes nothing", async () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("reviewLog", now);
    seedScenario(scenario);
    const storedCopy = JSON.parse(scenario.storage[KEPT_UNDO_KEYS.reviewLog]!) as {
      entries: Array<{
        id: string;
        movedAt: string;
        itemId: string;
        itemTitle: string;
        fromDate: string;
        toDate: string;
      }>;
    };
    // The live log has an edited entry with the same id, so the copy cannot restore.
    window.localStorage.setItem(
      REVIEW_MOVE_LOG_STORAGE_KEY,
      serializeReviewMoveLog([{ ...storedCopy.entries[0]!, itemTitle: "Edited Card" }]),
    );
    const container = await mountTree(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(KeptUndoRecoveryCard),
        ),
      ),
    );
    const before = storageSnapshot();
    const previewButton = container.querySelector(
      'button[aria-label="Preview kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!previewButton) throw new Error("missing preview button");
    await React.act(async () => {
      previewButton.click();
    });
    const error = container.querySelector("[data-kept-undo-preview-error]");
    if (!error) throw new Error("missing preview refusal");
    expect(error.textContent).toContain("Cannot preview this copy.");
    expect(error.textContent).toContain("The move log changed while Undo was running. Nothing changed.");
    expect(storageSnapshot()).toEqual(before);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(
      scenario.storage[KEPT_UNDO_KEYS.reviewLog],
    );
  });
});

describe("every kept Undo slot kind as a shared notice", () => {
  for (const id of ALL_KEPT_UNDO_KINDS) {
    it(`shows one ${id} notice with time left and Undo restores it`, async () => {
      const now = Date.now();
      const scenario = buildKeptUndoScenario(id, new Date(now));
      seedScenario(scenario);

      const container = await mountTree(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            AppProvider,
            null,
            React.createElement(KeptUndoNotices),
          ),
        ),
      );

      const notices = Array.from(container.querySelectorAll("[data-kept-undo-notice]"));
      expect(notices).toHaveLength(1);
      const notice = notices[0]!;
      expect(notice.textContent).toContain(scenario.noticeMessage);
      expect(notice.textContent).toContain("23h left");
      expect(notice.querySelector("[data-kept-undo-time-left]")?.textContent).toBe("23h left");
      expect(notice.textContent).not.toContain("Expired");

      await React.act(async () => {
        buttonByText(scenario.noticeAction, notice).click();
      });

      expect(window.localStorage.getItem(scenario.copyKey)).toBeNull();
      expect(container.querySelectorAll("[data-kept-undo-notice]")).toHaveLength(0);
      expectScenarioRestored(scenario);
    });
  }
});

