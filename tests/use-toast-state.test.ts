import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useToastState } from "../components/use-toast-state";
import {
  TOAST_ACTION_DURATION_MS,
  TOAST_DEFAULT_DURATION_MS,
  addToastRecord,
  removeToastRecord,
  toastDuration,
  type ToastRecord,
} from "../lib/toast-state";

function record(id: number, overrides: Partial<ToastRecord> = {}): ToastRecord {
  return { id, title: `Toast ${id}`, ...overrides };
}

describe("toast queue helpers", () => {
  it("keeps at most the newest three toasts", () => {
    let toasts: ToastRecord[] = [];
    for (let id = 1; id <= 5; id += 1) toasts = addToastRecord(toasts, record(id));
    expect(toasts.map((entry) => entry.id)).toEqual([3, 4, 5]);
  });

  it("removes one toast by id and leaves the others in order", () => {
    const toasts = [record(1), record(2), record(3)];
    expect(removeToastRecord(toasts, 2).map((entry) => entry.id)).toEqual([1, 3]);
    expect(removeToastRecord(toasts, 99)).toEqual(toasts);
  });

  it("uses longer timeouts for actions and honors an explicit duration", () => {
    expect(toastDuration({})).toBe(TOAST_DEFAULT_DURATION_MS);
    expect(toastDuration({ action: { label: "Undo", onClick: () => undefined } })).toBe(
      TOAST_ACTION_DURATION_MS,
    );
    expect(
      toastDuration({ actions: [{ label: "Undo", onClick: () => undefined }] }),
    ).toBe(TOAST_ACTION_DURATION_MS);
    expect(toastDuration({ duration: 9000 })).toBe(9000);
    expect(toastDuration({ duration: 0 })).toBe(0);
    expect(toastDuration({ actions: [], duration: 0 })).toBe(0);
  });
});

describe("useToastState hook", () => {
  it("starts empty and exposes toast and dismiss actions", () => {
    const captured = { api: null as ReturnType<typeof useToastState> | null };
    function Probe() {
      const api = useToastState();
      captured.api = api;
      return React.createElement(
        "p",
        null,
        `${api.toasts.length}:${typeof api.toast}:${typeof api.dismiss}`,
      );
    }
    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("0:function:function");
    expect(captured.api?.toasts).toEqual([]);
  });
});
