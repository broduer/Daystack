// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CardDuplicateTidy, MergeCardsDialog } from "../components/card-merge";
import {
  findCardDuplicateGroups,
  type CardMergeDuplicateGroup,
  type CardMergePreviewOk,
} from "../lib/card-merge";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const NOW = new Date(2026, 11, 30, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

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
});

function milkFixture(): { group: CardMergeDuplicateGroup; preview: CardMergePreviewOk } {
  const first = makeScenarioItem(NOW, {
    id: "milk",
    title: "Milk",
    quantity: 1,
    unit: "L",
    expiresAt: new Date(NOW.getTime() + 5 * DAY).toISOString(),
  });
  const second = makeScenarioItem(NOW, {
    id: "milk-2",
    title: "Milk",
    quantity: 2,
    unit: "L",
    expiresAt: new Date(NOW.getTime() + 2 * DAY).toISOString(),
    repeatCycle: "weekly",
  });
  const groups = findCardDuplicateGroups([first, second], NOW);
  const group = groups[0];
  if (!group?.preview) throw new Error("missing preview");
  return { group, preview: group.preview };
}

function buttonByLabel(label: string, scope: ParentNode): HTMLButtonElement {
  const button = scope.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  if (!button) throw new Error(`missing button ${label}`);
  return button;
}

describe("card merge preview dialog", () => {
  it("shows the cards and result before anything changes", async () => {
    const { preview } = milkFixture();
    let closed = 0;
    let confirmed = 0;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(
        React.createElement(MergeCardsDialog, {
          preview,
          error: null,
          onClose: () => {
            closed += 1;
          },
          onConfirm: () => {
            confirmed += 1;
          },
        }),
      );
    });

    expect(container.textContent).toContain("Preview card merge");
    expect(container.textContent).toContain("Cards with different types or units are never merged.");
    expect(container.textContent).toContain("Kept card");
    expect(container.textContent).toContain("One card: “Milk”");
    expect(container.textContent).toContain("3 L");
    expect(container.textContent).toContain("Every week (1 folded)");
    expect(container.textContent).toContain("24 hours");
    expect(confirmed).toBe(0);

    await React.act(async () => {
      buttonByLabel("Merge 2 cards", container).click();
    });
    expect(confirmed).toBe(1);
    await React.act(async () => {
      const cancel = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent?.trim() === "Cancel",
      );
      if (!cancel) throw new Error("missing cancel");
      cancel.click();
    });
    expect(closed).toBe(1);
  });

  it("shows a refusal line and does not offer merge for a blocked group", () => {
    const { group } = milkFixture();
    const blocked: CardMergeDuplicateGroup = {
      ...group,
      mergeable: false,
      preview: null,
      reason: "Cards with different units cannot be merged.",
    };
    let picked = 0;
    const html = renderToStaticMarkup(
      React.createElement(CardDuplicateTidy, {
        groups: [blocked],
        onPreview: () => {
          picked += 1;
        },
      }),
    );
    expect(html).toContain("Cards with different units cannot be merged.");
    expect(html).not.toContain("Preview merge for Milk");
    expect(picked).toBe(0);
  });

  it("offers Preview merge only for same-title, same-type, same-unit cards", async () => {
    const { group, preview } = milkFixture();
    let received: CardMergePreviewOk | null = null;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(
        React.createElement(CardDuplicateTidy, {
          groups: [group],
          onPreview: (next) => {
            received = next;
          },
        }),
      );
    });
    expect(container.textContent).toContain("2 cards named “Milk”");
    await React.act(async () => {
      buttonByLabel("Preview merge for Milk", container).click();
    });
    await React.act(async () => {});
    expect(received).toEqual(preview);
  });
});
