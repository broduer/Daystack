// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { BackupControls } from "../components/backup-controls";
import { ToastProvider } from "../components/ui/toast";
import {
  BACKUP_HEALTH_STORAGE_KEY,
  backupHealthRecord,
  parseBackupHealth,
  serializeBackupHealth,
} from "../lib/backup-health";
import { addDays } from "../lib/dates";
import {
  allowStorageWrites,
  byAria,
  buttonByText,
  failAllStorageWrites,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  spyStorageWarnings,
  toastByTitle,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  installDialogClosePolyfill();
});

const roots: Root[] = [];
let warnSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    React.act(() => root.unmount());
  }
  document.body.innerHTML = "";
  allowStorageWrites();
  warnSpy?.mockRestore();
  warnSpy = null;
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function ResetDemoProbe() {
  const { loadDemo, resetAll } = useApp();
  return React.createElement(
    "div",
    null,
    React.createElement("button", { type: "button", onClick: () => loadDemo() }, "Probe load demo"),
    React.createElement(
      "button",
      { type: "button", onClick: () => resetAll({ replaceSafety: true }) },
      "Probe reset all",
    ),
  );
}

async function mountBackup(): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(BackupControls),
        React.createElement(ResetDemoProbe),
      ),
    ),
  );
  roots.push(root);
  return container;
}

function stubDownload(): () => void {
  const previousCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const previousRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:daystack-backup"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return () => {
    clickSpy.mockRestore();
    if (previousCreate) Object.defineProperty(URL, "createObjectURL", previousCreate);
    else Reflect.deleteProperty(URL, "createObjectURL");
    if (previousRevoke) Object.defineProperty(URL, "revokeObjectURL", previousRevoke);
    else Reflect.deleteProperty(URL, "revokeObjectURL");
  };
}

describe("Backup card status", () => {
  it("starts with no backup and shows today after an export", async () => {
    const restoreDownload = stubDownload();
    try {
      const now = new Date();
      seedStorage(buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
      const container = await mountBackup();

      expect(byAria("Backup status", container).textContent).toContain("No backup yet");
      expect(byAria("Backup status", container).textContent).toContain(
        "Export a copy to keep your stack safe.",
      );

      await React.act(async () => {
        buttonByText("Export backup", container).click();
      });

      const status = byAria("Backup status", container);
      expect(status.textContent).toContain("Last backup: today");
      expect(status.textContent).toContain("You exported a backup recently. Keep it off this device.");
      expect(toastByTitle("Backup downloaded").textContent).toContain("1 card saved");
      const saved = parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY));
      expect(saved).not.toBeNull();
      expect(saved?.lastExportAt).toBeTruthy();
    } finally {
      restoreDownload();
    }
  });

  it("shows a due reminder for a backup exported 31 days ago", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(
        backupHealthRecord(addDays(now, -31)),
      ),
    });
    const container = await mountBackup();

    const status = byAria("Backup status", container);
    expect(status.textContent).toContain("Last backup: 31 days ago");
    expect(status.textContent).toContain("Export a fresh copy to keep your stack safe.");
  });

  it("clears the status on Load Demo and Reset All", async () => {
    const restoreDownload = stubDownload();
    try {
      const now = new Date();
      seedStorage({
        ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
        [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(
          backupHealthRecord(addDays(now, -31)),
        ),
      });
      const container = await mountBackup();
      expect(byAria("Backup status", container).textContent).toContain("Last backup: 31 days ago");

      await React.act(async () => {
        buttonByText("Probe load demo", container).click();
      });
      expect(byAria("Backup status", container).textContent).toContain("No backup yet");
      expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();

      await React.act(async () => {
        buttonByText("Export backup", container).click();
      });
      expect(byAria("Backup status", container).textContent).toContain("Last backup: today");

      await React.act(async () => {
        buttonByText("Probe reset all", container).click();
      });
      expect(byAria("Backup status", container).textContent).toContain("No backup yet");
      expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();
    } finally {
      restoreDownload();
    }
  });

  it("clears the status when another tab clears browser storage", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(backupHealthRecord(now)),
    });
    const container = await mountBackup();
    expect(byAria("Backup status", container).textContent).toContain("Last backup: today");

    await React.act(async () => {
      window.localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });

    expect(byAria("Backup status", container).textContent).toContain("No backup yet");
    expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();
  });

  it("does not claim a saved backup date when storage refuses the status write", async () => {
    const restoreDownload = stubDownload();
    warnSpy = spyStorageWarnings();
    try {
      const now = new Date();
      seedStorage(buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]));
      const container = await mountBackup();

      failAllStorageWrites();
      await React.act(async () => {
        buttonByText("Export backup", container).click();
      });

      expect(toastByTitle("Backup downloaded")).toBeTruthy();
      expect(byAria("Backup status", container).textContent).toContain("No backup yet");
      expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();
    } finally {
      allowStorageWrites();
      restoreDownload();
    }
  });
});
