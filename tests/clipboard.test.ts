// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import { afterEach, describe, expect, it, vi } from "vitest";
import { copyTextToClipboard } from "../lib/clipboard";

afterEach(() => {
  document.body.innerHTML = "";
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  Reflect.deleteProperty(document, "execCommand");
  vi.restoreAllMocks();
});

describe("clipboard helper", () => {
  it("uses the Clipboard API when it is available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await expect(copyTextToClipboard("digest text")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("digest text");
  });

  it("falls back inside an open dialog, copies the text, and restores focus", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    const button = document.createElement("button");
    button.textContent = "Copy as text";
    dialog.appendChild(button);
    document.body.appendChild(dialog);
    button.focus();
    let copiedInsideDialog = false;
    let copiedValue = "";
    const execCommand = vi.fn((command: string) => {
      const active = document.activeElement;
      copiedInsideDialog = active instanceof HTMLTextAreaElement && dialog.contains(active);
      copiedValue = active instanceof HTMLTextAreaElement ? active.value : "";
      return command === "copy";
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });

    await expect(copyTextToClipboard("plain digest")).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(copiedInsideDialog).toBe(true);
    expect(copiedValue).toBe("plain digest");
    expect(dialog.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("reports false when the legacy copy command refuses", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    Object.defineProperty(document, "execCommand", { configurable: true, value: vi.fn(() => false) });
    await expect(copyTextToClipboard("blocked")).resolves.toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});
