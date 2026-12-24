// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider } from "../components/ui/toast";
import { parseFocusLog } from "../lib/focus-log";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  type KeptUndoKind,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";
import {
  pantrySectionStorageKey,
  parsePantrySection,
} from "../lib/pantry-store";
import { parseReminderHistory } from "../lib/reminder-history";
import { parseReviewMoveLog } from "../lib/review-log";
import { STORAGE_KEY } from "../lib/storage";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import type { Item } from "../lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 24 * 60 * 60 * 1000;
const roots: Root[] = [];

function seedScenario(scenario: KeptUndoScenario): void {
  for (const [key, value] of Object.entries(scenario.storage)) {
    window.localStorage.setItem(key, value);
  }
}

function storedItems(): Item[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as { items?: Item[] };
  return parsed.items ?? [];
}

function expectScenarioRestored(id: KeptUndoKind, now: number): void {
  const sections = {
    itemHistory: parsePantrySection(
      "itemHistory",
      window.localStorage.getItem(pantrySectionStorageKey("itemHistory")),
    ),
    restockState: parsePantrySection(
      "restockState",
      window.localStorage.getItem(pantrySectionStorageKey("restockState")),
    ),
    shoppingState: parsePantrySection(
      "shoppingState",
      window.localStorage.getItem(pantrySectionStorageKey("shoppingState")),
    ),
  };
  const items = storedItems();
  switch (id) {
    case "deletedItem":
      expect(items.map((item) => item.id)).toContain("milk");
      break;
    case "restock":
      expect(sections.restockState.purchases).toHaveLength(0);
      break;
    case "shoppingRow":
      expect(sections.shoppingState.rows.milk).toBeUndefined();
      break;
    case "cardEdit":
      expect(items.find((item) => item.id === "milk")?.title).toBe("Milk");
      break;
    case "repeat":
      expect(Boolean(items.find((item) => item.id === "milk")?.repeatPaused)).toBe(false);
      expect(items.find((item) => item.id === "milk")?.repeatCycle).toBe("weekly");
      break;
    case "cardComplete":
      expect(items.find((item) => item.id === "milk")?.status).toBe("open");
      break;
    case "cardSplit":
      expect(items.map((item) => item.id)).toEqual(["milk"]);
      expect(items[0]?.effortMins).toBe(5);
      break;
    case "pantryAdd":
      expect(items.find((item) => item.id === "milk")?.quantity).toBe(1);
      break;
    case "bulkCards":
      expect(items.find((item) => item.id === "milk")?.status).toBe("open");
      expect(items.find((item) => item.id === "eggs")?.status).toBe("open");
      break;
    case "reviewBulkMove": {
      const oldDue = new Date(now - 2 * DAY).toISOString();
      expect(items.find((item) => item.id === "milk")?.dueAt).toBe(oldDue);
      expect(items.find((item) => item.id === "eggs")?.dueAt).toBe(oldDue);
      break;
    }
    case "reviewLog": {
      const entries = parseReviewMoveLog(
        window.localStorage.getItem("daystack:review-log:v1"),
      );
      expect(entries.map((entry) => entry.id)).toEqual(["move-1"]);
      break;
    }
    case "reminderHistory": {
      const entries = parseReminderHistory(
        window.localStorage.getItem("daystack:reminder-history:v1"),
      );
      expect(entries).toHaveLength(2);
      break;
    }
    case "focusHistory": {
      const entries = parseFocusLog(window.localStorage.getItem("daystack:focus-log:v1"));
      expect(entries.map((entry) => entry.id).sort()).toEqual(["f-1", "f-2"]);
      break;
    }
    case "restore":
      expect(items.map((item) => item.id)).toEqual(["restored-card"]);
      break;
    case "shoppingTrip":
      expect(items.find((item) => item.id === "pasta")?.quantity).toBe(0);
      break;
  }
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

