// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider } from "../components/ui/toast";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  type KeptUndoKind,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";
import {
  KEPT_UNDO_RESTORE_STORAGE_KEYS,
  keptUndoRestoreMismatch,
} from "./helpers/kept-undo-restore-assertions";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

function seedScenario(scenario: KeptUndoScenario): void {
  for (const [key, value] of Object.entries(scenario.storage)) {
    window.localStorage.setItem(key, value);
  }
}

function expectScenarioRestored(id: KeptUndoKind, now: number): void {
  const raw = Object.fromEntries(
    KEPT_UNDO_RESTORE_STORAGE_KEYS.map((key) => [key, window.localStorage.getItem(key)]),
  );
  expect(keptUndoRestoreMismatch(id, raw, now)).toBeNull();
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

      await React.act(async () => {
        undo.click();
      });

      expect(window.localStorage.getItem(scenario.copyKey)).toBeNull();
      expect(container.textContent).not.toContain(`Restores ${scenario.recoveryRestores}.`);
      expectScenarioRestored(id, now);
    });
  }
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
      expectScenarioRestored(id, now);
    });
  }
});

