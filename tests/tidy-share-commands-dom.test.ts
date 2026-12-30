// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { PantryView } from "../components/pantry-view";
import { ToastProvider } from "../components/ui/toast";
import { addDays } from "../lib/dates";
import { STORAGE_KEY } from "../lib/storage";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  originalSetItem,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

const routerReplace = vi.fn();
const router = {
  replace: routerReplace,
  push: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
};
let currentSearch = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => currentSearch,
  usePathname: () => "/pantry",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
let originalPrint: typeof window.print;
let originalScrollIntoView: typeof Element.prototype.scrollIntoView;
let originalClipboard: PropertyDescriptor | undefined;

beforeAll(() => {
  installDialogClosePolyfill();
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  currentSearch = new URLSearchParams();
  routerReplace.mockClear();
  originalPrint = window.print;
  originalScrollIntoView = Element.prototype.scrollIntoView;
  originalClipboard = Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard");
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    React.act(() => root.unmount());
  }
  document.body.innerHTML = "";
  Storage.prototype.setItem = originalSetItem;
  window.localStorage.clear();
  window.print = originalPrint;
  Element.prototype.scrollIntoView = originalScrollIntoView;
  if (originalClipboard) Object.defineProperty(Navigator.prototype, "clipboard", originalClipboard);
  else Reflect.deleteProperty(Navigator.prototype, "clipboard");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mountPantry(): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(CalendarSettingsProvider, null, React.createElement(PantryView)),
      ),
    ),
  );
  roots.push(root);
  return container;
}

function twoMilks(now: Date) {
  return [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      unit: "L",
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk-2",
      title: "Milk",
      unit: "L",
      quantity: 2,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 2).toISOString(),
    }),
  ];
}

function storedItems(): { id: string; title: string; quantity: number }[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  return (JSON.parse(raw) as { items: { id: string; title: string; quantity: number }[] }).items;
}

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!dialog) throw new Error("Missing open dialog");
  return dialog;
}

function toastUndoButton(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast: ${title}`);
  return button;
}

describe("Pantry duplicate merge in the UI", () => {
  it("shows a preview before writing, merges once, and Undo splits the rows back", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    const container = await mountPantry();

    const group = byAria("Duplicate group Milk", container);
    expect(group.textContent).toContain("2 rows named “Milk”");
    const previewButton = byAria("Preview merge for Milk", container);
    expect(previewButton.textContent).toContain("Preview merge");

    await React.act(async () => {
      previewButton.click();
    });

    const dialog = openDialog();
    expect(dialog.textContent).toContain("Preview Pantry merge");
    expect(byAria("Rows to combine", dialog).textContent).toContain("Kept row");
    expect(byAria("Rows to combine", dialog).textContent).toContain("Milk");
    expect(byAria("Merge result", dialog).textContent).toContain("3 L");
    expect(byAria("Resulting stock", dialog).textContent).toBe("3 L");
    expect(dialog.textContent).toContain("Earliest expiry");
    expect(dialog.textContent).toContain("History rows folded");
    // No write happens before the explicit merge tap.
    expect(storedItems().filter((item) => item.title === "Milk")).toHaveLength(2);

    await React.act(async () => {
      byAria("Merge 2 items", dialog).click();
    });

    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(storedItems().filter((item) => item.title === "Milk")).toEqual([
      expect.objectContaining({ id: "milk", quantity: 3 }),
    ]);
    expect(container.querySelector('[aria-label="Duplicate group Milk"]')).toBeNull();
    expect(byAria("Quantity: 3 L", container)).toBeTruthy();
    const mergeToast = toastByTitle("Merged 2 items into Milk");
    expect(mergeToast.textContent).toContain("3 L in one row.");
    expect(mergeToast.textContent).toContain("Earliest expiry");

    await React.act(async () => {
      toastUndoButton("Merged 2 items into Milk").click();
    });
    expect(storedItems().filter((item) => item.title === "Milk")).toEqual([
      expect.objectContaining({ id: "milk", quantity: 1 }),
      expect.objectContaining({ id: "milk-2", quantity: 2 }),
    ]);
    expect(toastByTitle("Pantry merge undone")).toBeTruthy();
    expect(byAria("Duplicate group Milk", container)).toBeTruthy();
  });

  it("refuses a preview for same-name rows with different units", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "milk", title: "Milk", unit: "L", quantity: 1 }),
      makeScenarioItem(now, { id: "milk-2", title: "Milk", unit: "ml", quantity: 250 }),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountPantry();

    const group = byAria("Duplicate group Milk", container);
    expect(group.querySelector('[role="note"]')?.textContent).toBe(
      "Items with different units cannot be merged.",
    );
    expect(container.querySelector('[aria-label="Preview merge for Milk"]')).toBeNull();
    expect(storedItems()).toHaveLength(2);
  });

  it("shows an inline error and writes nothing if Pantry changes after the preview", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    const container = await mountPantry();
    await React.act(async () => {
      byAria("Preview merge for Milk", container).click();
    });
    const dialog = openDialog();
    // Simulate a stock change from another tab while the preview is open.
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!) as {
      items: { id: string; quantity: number }[];
    };
    raw.items[0].quantity = 7;
    await React.act(async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
      window.dispatchEvent(
        new StorageEvent("storage", { key: STORAGE_KEY, newValue: JSON.stringify(raw) }),
      );
    });

    await React.act(async () => {
      byAria("Merge 2 items", dialog).click();
    });
    expect(byAria("Merge 2 items", dialog)).toBeTruthy();
    expect(dialog.textContent).toContain("Pantry changed since this preview. Close and open the preview again.");
  });
});

describe("Shopping list share and print sheet", () => {
  it("builds plain on-device text, copies it, and prints the checklist with no network fields", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(Navigator.prototype, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const print = vi.fn();
    window.print = print;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const container = await mountPantry();
    const openButton = byAria("Share or print shopping list", container);
    expect(openButton.textContent).toContain("Share or print");

    await React.act(async () => {
      openButton.click();
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain("Share or print shopping list");
    expect(dialog.textContent).toContain("Plain text made on this device. Nothing is sent or fetched.");
    const area = dialog.querySelector<HTMLTextAreaElement>("#shopping-share-text")!;
    expect(area.readOnly).toBe(true);
    expect(area.value).toContain("Daystack shopping list");
    expect(area.value).toContain("Milk");
    expect(area.value).not.toMatch(/https?:\/\//);
    expect(area.value).not.toContain("localhost");
    expect(area.value).not.toContain("daystack.freebuff.site");

    await React.act(async () => {
      buttonByText("Copy text", dialog).click();
    });
    expect(writeText).toHaveBeenCalledWith(area.value);
    expect(toastByTitle("Shopping list text copied")).toBeTruthy();
    expect(dialog.textContent).toContain("Copied");

    const printSheet = dialog.querySelector<HTMLElement>("[data-print-shopping-list]")!;
    expect(printSheet.getAttribute("aria-label")).toBe("Printable shopping checklist");
    expect(printSheet.textContent).toContain("Daystack shopping list");
    expect(printSheet.textContent).toContain("Milk");
    expect(printSheet.querySelectorAll("li").length).toBeGreaterThan(0);

    await React.act(async () => {
      buttonByText("Print checklist", dialog).click();
    });
    expect(print).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("disables share and print when the shopping list is empty", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, {
          id: "milk",
          title: "Milk",
          quantity: 5,
          lowStockThreshold: 1,
          expiresAt: addDays(now, 20).toISOString(),
        }),
      ]),
    );
    const container = await mountPantry();
    const openButton = byAria("Share or print shopping list", container) as HTMLButtonElement;
    expect(openButton.disabled).toBe(true);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });
});

describe("Pantry command palette actions", () => {
  it("runs Add Pantry item from the query and cleans the URL", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    currentSearch = new URLSearchParams("action=add-item");
    const container = await mountPantry();
    expect(openDialog().textContent).toContain("Add a pantry item");
    expect(container).toBeTruthy();
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });
  });

  it("runs Start shopping trip from the query", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    currentSearch = new URLSearchParams("action=start-trip");
    const container = await mountPantry();
    expect(byAria("Shopping trip mode", container)).toBeTruthy();
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });
  });

  it("opens the share sheet from the query", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    currentSearch = new URLSearchParams("action=share");
    const container = await mountPantry();
    expect(container.textContent).toContain("Share or print");
    expect(openDialog().textContent).toContain("Share or print shopping list");
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });
  });

  it("focuses the duplicate tidy section from the query and ignores unknown actions", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, twoMilks(now)));
    currentSearch = new URLSearchParams("action=merge");
    const container = await mountPantry();
    expect(document.activeElement).toBe(byAria("Preview merge for Milk", container));
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });

    currentSearch = new URLSearchParams("action=unknown");
    routerReplace.mockClear();
    await React.act(async () => {
      for (const root of roots.splice(0)) root.unmount();
    });
    document.body.innerHTML = "";
    const fresh = await mountPantry();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(fresh).toBeTruthy();
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });
  });

  it("explains when duplicate rows cannot merge and shows the section from the query", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, { id: "milk", title: "Milk", unit: "L", quantity: 1 }),
        makeScenarioItem(now, { id: "milk-2", title: "Milk", unit: "ml", quantity: 250 }),
      ]),
    );
    currentSearch = new URLSearchParams("action=merge");
    const container = await mountPantry();
    expect(toastByTitle("Duplicates need the same unit")).toBeTruthy();
    expect(byAria("Duplicate group Milk", container).textContent).toContain(
      "Items with different units cannot be merged.",
    );
    expect(routerReplace).toHaveBeenCalledWith("/pantry", { scroll: false });
  });
});
