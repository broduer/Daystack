import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, vi } from "vitest";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  KEPT_UNDO_STORAGE_FULL_TITLE,
} from "../../lib/kept-undo-storage";
import { STORAGE_SAVE_FAILED_TITLE } from "../../lib/storage-write";

export const originalSetItem = Storage.prototype.setItem;

export function installDialogClosePolyfill(): void {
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
}

export function failAllStorageWrites(): void {
  Storage.prototype.setItem = function setItem(): void {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
}

export function allowStorageWrites(): void {
  Storage.prototype.setItem = originalSetItem;
}

export function seedStorage(storage: Record<string, string>): void {
  for (const [key, value] of Object.entries(storage)) {
    window.localStorage.setItem(key, value);
  }
}

export function mountRoot(element: React.ReactElement): {
  container: HTMLDivElement;
  root: Root;
} {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  React.act(() => {
    root.render(element);
  });
  return { container, root };
}

export async function mountAsync(element: React.ReactElement): Promise<{
  container: HTMLDivElement;
  root: Root;
}> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => {
    root.render(element);
  });
  return { container, root };
}

export function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

export function byAria(label: string, scope: ParentNode = document.body): HTMLElement {
  const match = scope.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!match) throw new Error(`Missing aria-label: ${label}`);
  return match;
}

export function toastCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-toast-announce]"));
}

export function toastByTitle(title: string): HTMLElement {
  const match = toastCards().find((card) => card.querySelector("p")?.textContent === title);
  if (!match) {
    const titles = toastCards().map((card) => card.querySelector("p")?.textContent);
    throw new Error(`Missing toast "${title}". Found: ${titles.join(" | ")}`);
  }
  return match;
}

export function toastByTitlePrefix(prefix: string): HTMLElement {
  const match = toastCards().find((card) => card.querySelector("p")?.textContent?.startsWith(prefix));
  if (!match) {
    const titles = toastCards().map((card) => card.querySelector("p")?.textContent);
    throw new Error(`Missing toast starting "${prefix}". Found: ${titles.join(" | ")}`);
  }
  return match;
}

export function hasToast(title: string): boolean {
  return toastCards().some((card) => card.querySelector("p")?.textContent === title);
}

function countText(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Checks the one shared storage-full toast for a normal (non-kept) save. */
export function expectSharedFullStorageNotice(title = STORAGE_SAVE_FAILED_TITLE): HTMLElement {
  const full = toastByTitle(title);
  expect(full.textContent).toContain(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  const bodyText = document.body.textContent ?? "";
  expect(countText(bodyText, title)).toBe(1);
  expect(countText(bodyText, KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(1);
  return full;
}

/** Checks the shared storage-full toast and that one action toast makes no Undo claim. */
export function expectTruthfulFullStorageToast(actionTitle: string): HTMLElement {
  const action = toastByTitle(actionTitle);
  expect(action.textContent).not.toContain("Undo");
  const actionButtons = Array.from(action.querySelectorAll("button")).filter(
    (button) => button.getAttribute("aria-label") !== "Dismiss notification",
  );
  expect(actionButtons).toHaveLength(0);
  expect(action.querySelector("[data-kept-undo-toast-preview]")).toBeNull();

  const bodyText = document.body.textContent ?? "";
  expect(countText(bodyText, KEPT_UNDO_STORAGE_FULL_TITLE)).toBe(1);
  expect(countText(bodyText, STORAGE_SAVE_FAILED_TITLE)).toBe(0);
  expect(countText(bodyText, KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(1);
  const full = toastByTitle(KEPT_UNDO_STORAGE_FULL_TITLE);
  expect(full.textContent).toContain(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  return action;
}

export function spyStorageWarnings(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(console, "warn").mockImplementation(() => {});
}
