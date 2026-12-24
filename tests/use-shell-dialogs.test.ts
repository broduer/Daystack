import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  demoClickIntent,
  shellDialogReducer,
  useShellDialogs,
} from "../components/use-shell-dialogs";
import type { ToastOptions } from "../lib/toast-state";

interface HookOptions {
  hydrated: boolean;
  hasData: boolean;
  pathname: string;
  push: (href: string) => void;
  loadDemo: () => number;
  resetAll: () => void;
  toast: (entry: ToastOptions) => number;
}

function renderHook(options: HookOptions) {
  const captured = { api: null as ReturnType<typeof useShellDialogs> | null };
  function Probe() {
    const api = useShellDialogs(options);
    captured.api = api;
    return React.createElement(
      "p",
      null,
      `${api.demoDialogOpen}:${api.clearDialogOpen}:${typeof api.handleDemoClick}:${typeof api.loadDemoNow}:${typeof api.openClearDialog}:${typeof api.confirmClear}:${typeof api.closeDialog}`,
    );
  }
  const html = renderToStaticMarkup(React.createElement(Probe));
  const api = captured.api;
  if (!api) throw new Error("hook did not render");
  return { api, html };
}

describe("shell dialog state helpers", () => {
  it("opens one dialog at a time and closes it", () => {
    const start = { open: null };
    const demo = shellDialogReducer(start, { type: "open", dialog: "demo" });
    expect(demo).toEqual({ open: "demo" });
    expect(shellDialogReducer(demo, { type: "open", dialog: "demo" })).toBe(demo);
    expect(shellDialogReducer(demo, { type: "open", dialog: "clear" })).toEqual({ open: "clear" });
    const closed = shellDialogReducer(demo, { type: "close" });
    expect(closed).toEqual({ open: null });
    expect(shellDialogReducer(closed, { type: "close" })).toBe(closed);
  });

  it("chooses whether a Demo click ignores, asks, or loads", () => {
    expect(demoClickIntent(false, false)).toBe("ignore");
    expect(demoClickIntent(false, true)).toBe("ignore");
    expect(demoClickIntent(true, false)).toBe("load");
    expect(demoClickIntent(true, true)).toBe("confirm");
  });
});

describe("useShellDialogs hook", () => {
  it("wires demo load, clear confirmation, toasts, and navigation", () => {
    const calls = {
      loadDemo: 0,
      resetAll: 0,
      pushes: [] as string[],
      toasts: [] as ToastOptions[],
    };
    const options: HookOptions = {
      hydrated: true,
      hasData: false,
      pathname: "/week",
      push: (href) => calls.pushes.push(href),
      loadDemo: () => {
        calls.loadDemo += 1;
        return 11;
      },
      resetAll: () => {
        calls.resetAll += 1;
      },
      toast: (entry) => {
        calls.toasts.push(entry);
        return calls.toasts.length;
      },
    };

    const { api, html } = renderHook(options);
    expect(html).toContain("false:false:function:function:function:function:function");

    api.handleDemoClick();
    expect(calls.loadDemo).toBe(1);
    expect(calls.toasts).toHaveLength(1);
    expect(calls.toasts[0]).toMatchObject({ title: "Demo mode loaded", tone: "success" });
    expect(calls.toasts[0].description).toContain("11 cards are ready");
    expect(calls.pushes).toEqual(["/"]);

    api.confirmClear();
    expect(calls.resetAll).toBe(1);
    expect(calls.toasts).toHaveLength(2);
    expect(calls.toasts[1]).toMatchObject({ title: "Local data cleared" });
    expect(calls.pushes).toEqual(["/", "/"]);

    const onHome = renderHook({ ...options, pathname: "/" });
    onHome.api.loadDemoNow();
    expect(calls.pushes).toEqual(["/", "/"]);
  });

  it("does nothing before hydration and asks first when data exists", () => {
    let loads = 0;
    const options: HookOptions = {
      hydrated: false,
      hasData: false,
      pathname: "/",
      push: () => undefined,
      loadDemo: () => {
        loads += 1;
        return 1;
      },
      resetAll: () => undefined,
      toast: () => 0,
    };
    renderHook(options).api.handleDemoClick();
    expect(loads).toBe(0);

    renderHook({ ...options, hydrated: true, hasData: true }).api.handleDemoClick();
    expect(loads).toBe(0);
  });
});
