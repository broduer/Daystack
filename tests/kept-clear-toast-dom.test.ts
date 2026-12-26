// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ReviewMoveLog } from "../components/review-move-log";
import { ToastProvider } from "../components/ui/toast";
import { clearKeptUndoOutcomeToast } from "../lib/kept-undo-catalog";
import type { KeptUndoFailureReason, KeptUndoOutcome } from "../lib/kept-undo";
import type { ReviewMoveLogEntry } from "../lib/review-log";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

const ENTRY: ReviewMoveLogEntry = {
  id: "move-1",
  movedAt: new Date(Date.now() - 60_000).toISOString(),
  itemId: "card-1",
  itemTitle: "Card 1",
  fromDate: "2026-12-20",
  toDate: "2026-12-23",
};

async function clickClearToastUndo(outcome: KeptUndoOutcome): Promise<void> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  let keptToken: string | null = null;
  await React.act(async () => {
    root!.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ReviewMoveLog, {
          entries: [ENTRY],
          onClear: (confirmed) => {
            if (confirmed) keptToken = "kept-clear-token";
          },
          onUndoClear: () => outcome,
          getUndoToken: () => keptToken,
        }),
      ),
    );
  });
  await React.act(async () => {
    buttonByText("Clear move log", container).click();
  });
  await React.act(async () => {
    buttonByText("Clear log", document.body).click();
  });
  await React.act(async () => {
    buttonByText("Undo", document.body).click();
  });
}

const REASONS: readonly KeptUndoFailureReason[] = [
  "expired",
  "replaced",
  "changed",
  "missing",
  "unavailable",
];

describe("Review move log toast Undo refusal text", () => {
  for (const reason of REASONS) {
    it(`says why when the toast Undo is refused for ${reason}`, async () => {
      const outcome: KeptUndoOutcome = { undone: false, reason };
      await clickClearToastUndo(outcome);
      const expected = clearKeptUndoOutcomeToast("reviewLog", 1, outcome);
      expect(document.body.textContent).toContain(expected.title);
      expect(document.body.textContent).toContain(expected.description);
    });
  }

  it("still shows success wording when the toast Undo restores the log", async () => {
    await clickClearToastUndo({ undone: true });
    expect(document.body.textContent).toContain("Move log restored");
    expect(document.body.textContent).toContain(
      "The cleared moves are back. Newer moves stay too.",
    );
  });
});
