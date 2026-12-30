// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SafetyReplaceDialog } from "../components/safety-replace-dialog";
import { useShellDialogs } from "../components/use-shell-dialogs";
import type { ToastOptions } from "../lib/toast-state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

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

describe("safety replace dialog wording", () => {
  it("asks before replacing an older copy and says it lasts 24 hours", () => {
    const savedAt = new Date(2026, 11, 30, 8, 0, 0).toISOString();
    const demo = renderToStaticMarkup(
      React.createElement(SafetyReplaceDialog, {
        open: true,
        kind: "demo",
        savedAt,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(demo).toContain("Replace older safety copy?");
    expect(demo).toContain("still kept");
    expect(demo).toContain("Loading demo now replaces it with a new copy that lasts 24 hours.");
    expect(demo).toContain("Replace and load demo");
    expect(demo).toContain("Keep older copy");

    const reset = renderToStaticMarkup(
      React.createElement(SafetyReplaceDialog, {
        open: true,
        kind: "reset",
        savedAt,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(reset).toContain("Clearing everything now replaces it with a new copy that lasts 24 hours.");
    expect(reset).toContain("Replace and clear");
  });
});

describe("shell dialogs ask before replacing an active safety copy", () => {
  it("opens the replace dialog for clear and demo, then calls with replaceSafety", async () => {
    const calls = {
      demo: [] as Array<{ replaceSafety?: boolean } | undefined>,
      reset: [] as Array<{ replaceSafety?: boolean } | undefined>,
      toasts: [] as ToastOptions[],
    };
    const captured = { api: null as ReturnType<typeof useShellDialogs> | null };
    const savedAt = new Date(2026, 11, 30, 8, 0, 0).toISOString();

    function Probe() {
      const api = useShellDialogs({
        hydrated: true,
        hasData: true,
        pathname: "/",
        push: () => undefined,
        loadDemo: (options) => {
          calls.demo.push(options);
          return 5;
        },
        resetAll: (options) => {
          calls.reset.push(options);
        },
        toast: (entry) => {
          calls.toasts.push(entry);
          return calls.toasts.length;
        },
        safetyUndo: { savedAt, kind: "reset" },
      });
      captured.api = api;
      return React.createElement("p", null, `${api.replaceSafetyDialogOpen}:${api.replaceSafetyAction}`);
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await React.act(async () => {
      root.render(React.createElement(Probe));
    });
    expect(container.textContent).toBe("false:null");

    await React.act(async () => {
      captured.api!.confirmClear();
    });
    expect(calls.reset).toEqual([]);
    expect(container.textContent).toBe("true:clear");

    await React.act(async () => {
      captured.api!.confirmReplaceSafety();
    });
    expect(calls.reset).toEqual([{ replaceSafety: true }]);
    expect(container.textContent).toBe("false:null");
    expect(calls.toasts.at(-1)?.description).toContain("A safety copy is kept for 24 hours");

    await React.act(async () => {
      captured.api!.loadDemoNow();
    });
    expect(calls.demo).toEqual([]);
    expect(container.textContent).toBe("true:demo");

    await React.act(async () => {
      captured.api!.confirmReplaceSafety();
    });
    expect(calls.demo).toEqual([{ replaceSafety: true }]);
    expect(container.textContent).toBe("false:null");
    expect(calls.toasts.at(-1)?.description).toContain(
      "A safety copy of your previous data is kept for 24 hours.",
    );
  });
});
