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
  backupHealthStatus,
  parseBackupHealth,
  serializeBackupHealth,
  snoozeBackupReminder,
} from "../lib/backup-health";
import { addDays, formatShortDate, startOfDay, toDateInputValue } from "../lib/dates";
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

  it("snoozes a due reminder for 7 days, shows the due date, and clears the snooze on export", async () => {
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

      const snooze = byAria("Snooze backup reminder for 7 days", container);
      expect(snooze.textContent).toContain("Snooze 7 days");
      expect(snooze.tagName).toBe("BUTTON");

      await React.act(async () => {
        snooze.click();
      });

      const dueLabel = formatShortDate(addDays(now, 7));
      const status = byAria("Backup status", container);
      expect(status.textContent).toContain(`Backup reminder snoozed until ${dueLabel}`);
      expect(status.textContent).toContain(
        "Last backup: 31 days ago. Export a fresh copy to clear the snooze.",
      );
      expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeNull();
      expect(toastByTitle("Backup reminder snoozed").textContent).toContain(dueLabel);
      const saved = parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY));
      expect(saved?.snoozedUntil).toBeTruthy();
      expect(Math.abs(new Date(saved!.snoozedUntil!).getTime() - addDays(now, 7).getTime())).toBeLessThan(60_000);

      await React.act(async () => {
        buttonByText("Export backup", container).click();
      });
      expect(byAria("Backup status", container).textContent).toContain("Last backup: today");
      expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeNull();
      const afterExport = parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY));
      expect(afterExport?.snoozedUntil).toBeUndefined();
      expect(serializeBackupHealth(afterExport!)).not.toContain("snoozedUntil");
    } finally {
      restoreDownload();
    }
  });

  it.each([1, 30] as const)("offers a %i-day snooze with the chosen due date and clears it on export", async (days) => {
    const restoreDownload = stubDownload();
    try {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(backupHealthRecord(addDays(now, -31))),
    });
    const container = await mountBackup();
    const control = byAria(`Snooze backup reminder for ${days} ${days === 1 ? "day" : "days"}`, container);
    expect(control.tagName).toBe("BUTTON");
    expect(control.className).toContain("h-11");
    control.focus();
    expect(document.activeElement).toBe(control);
    await React.act(async () => { control.click(); });
    expect(byAria("Backup status", container).textContent).toContain(formatShortDate(addDays(now, days)));
    expect(document.activeElement).toBe(byAria("Backup status", container));
    const saved = parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY));
    expect(Math.abs(new Date(saved!.snoozedUntil!).getTime() - addDays(now, days).getTime())).toBeLessThan(60_000);
    for (const choice of [1, 7, 30]) {
      expect(container.querySelector(`[aria-label="Snooze backup reminder for ${choice} ${choice === 1 ? "day" : "days"}"]`)).toBeNull();
    }
    await React.act(async () => { buttonByText("Export backup", container).click(); });
    expect(parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY))?.snoozedUntil).toBeUndefined();
    expect(byAria("Backup status", container).textContent).toContain("Last backup: today");
    } finally { restoreDownload(); }
  });

  it.each([1, 7, 30] as const)("clears an active %i-day snooze on Load Demo and Reset All", async (days) => {
    const now = new Date();
    const due = backupHealthRecord(addDays(now, -31));
    const snoozed = snoozeBackupReminder(due, now, days)!;
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(snoozed),
    });
    const container = await mountBackup();
    expect(byAria("Backup status", container).textContent).toContain("Backup reminder snoozed until");

    await React.act(async () => {
      buttonByText("Probe load demo", container).click();
    });
    expect(byAria("Backup status", container).textContent).toContain("No backup yet");
    expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();
    expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeNull();

    const rawSnoozed = serializeBackupHealth(snoozed);
    await React.act(async () => {
      window.localStorage.setItem(BACKUP_HEALTH_STORAGE_KEY, rawSnoozed);
      window.dispatchEvent(
        new StorageEvent("storage", { key: BACKUP_HEALTH_STORAGE_KEY, newValue: rawSnoozed }),
      );
    });
    expect(byAria("Backup status", container).textContent).toContain("Backup reminder snoozed until");
    expect(backupHealthStatus(snoozed, new Date()).state).toBe("snoozed");

    await React.act(async () => {
      buttonByText("Probe reset all", container).click();
    });
    expect(byAria("Backup status", container).textContent).toContain("No backup yet");
    expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBeNull();
    expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeNull();
  });

  it("shows the reminder again when an active snooze reaches its due time while open", async () => {
    const now = new Date();
    const snoozed: ReturnType<typeof backupHealthRecord> = {
      ...backupHealthRecord(addDays(now, -31)),
      snoozedUntil: new Date(now.getTime() + 700).toISOString(),
    };
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(snoozed),
    });
    const container = await mountBackup();
    const status = byAria("Backup status", container);
    expect(status.textContent).toContain("Backup reminder snoozed until");
    expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeNull();

    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    expect(status.textContent).toContain("Last backup: 31 days ago");
    expect(status.textContent).toContain("Export a fresh copy to keep your stack safe.");
    expect(byAria("Snooze backup reminder for 7 days", container)).toBeTruthy();
  });

  it("reschedules a 30-day reminder after the maximum timer delay", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date();
    const snoozed = snoozeBackupReminder(backupHealthRecord(addDays(now, -31)), now, 30)!;
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(snoozed),
    });
    const timerSpy = vi.spyOn(window, "setTimeout");
    try {
      const container = await mountBackup();
      const first = timerSpy.mock.calls.find((call) => call[1] === 2_147_483_647);
      expect(first).toBeTruthy();
      vi.setSystemTime(new Date(now.getTime() + 2_147_483_647));
      await React.act(async () => { (first![0] as () => void)(); });
      expect(timerSpy.mock.calls.some((call) => typeof call[1] === "number" && call[1] > 0 && call[1] < 2_147_483_647)).toBe(true);
      expect(byAria("Backup status", container).textContent).toContain("Backup reminder snoozed until");
    } finally {
      timerSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps the due reminder unchanged when storage refuses the snooze write", async () => {
    warnSpy = spyStorageWarnings();
    try {
      const now = new Date();
      const due = backupHealthRecord(addDays(now, -31));
      const beforeRaw = serializeBackupHealth(due);
      seedStorage({
        ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
        [BACKUP_HEALTH_STORAGE_KEY]: beforeRaw,
      });
      const container = await mountBackup();

      failAllStorageWrites();
      await React.act(async () => {
        byAria("Snooze backup reminder for 30 days", container).click();
      });

      expect(toastByTitle("Could not snooze reminder")).toBeTruthy();
      expect(document.body.textContent).not.toContain("Could not save changes");
      const status = byAria("Backup status", container);
      expect(status.textContent).toContain("Last backup: 31 days ago");
      expect(status.textContent).toContain("Export a fresh copy to keep your stack safe.");
      expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBe(beforeRaw);
      expect(container.querySelector('[aria-label="Snooze backup reminder for 7 days"]')).toBeTruthy();
    } finally {
      allowStorageWrites();
    }
  });
});

describe("Changing an active backup snooze", () => {
  async function mountSnoozed(now: Date) {
    const snoozed = snoozeBackupReminder(backupHealthRecord(addDays(now, -31)), now, 7)!;
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [makeScenarioItem(now)]),
      [BACKUP_HEALTH_STORAGE_KEY]: serializeBackupHealth(snoozed),
    });
    return { container: await mountBackup(), raw: serializeBackupHealth(snoozed) };
  }

  async function pickDate(container: HTMLElement, value: string) {
    const input = byAria("Change backup snooze", container).querySelector<HTMLInputElement>('input[type="date"]')!;
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("changes the date and keeps the last backup time", async () => {
    const now = new Date();
    const { container } = await mountSnoozed(now);
    const change = buttonByText("Change date", container);
    expect(change.disabled).toBe(true);
    const target = addDays(now, 12);
    await pickDate(container, toDateInputValue(target));
    expect(change.disabled).toBe(false);
    await React.act(async () => change.click());

    const status = byAria("Backup status", container);
    expect(status.textContent).toContain(`Backup reminder snoozed until ${formatShortDate(target)}`);
    expect(document.activeElement).toBe(status);
    expect(toastByTitle("Reminder date changed").textContent).toContain(formatShortDate(target));
    expect(parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY))).toEqual({
      version: 1,
      lastExportAt: addDays(now, -31).toISOString(),
      snoozedUntil: startOfDay(target).toISOString(),
    });
  });

  it("ends the snooze and shows the due reminder with its snooze choices", async () => {
    const { container } = await mountSnoozed(new Date());
    await React.act(async () => buttonByText("End snooze", container).click());
    const status = byAria("Backup status", container);
    expect(status.textContent).toContain("Last backup: 31 days ago");
    expect(document.activeElement).toBe(status);
    expect(byAria("Snooze backup reminder for 1 day", container)).toBeTruthy();
    expect(container.querySelector('[aria-label="Change backup snooze"]')).toBeNull();
    expect(parseBackupHealth(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY))?.snoozedUntil).toBeUndefined();
  });

  it("does not overwrite a backup another tab just exported", async () => {
    const now = new Date();
    const { container } = await mountSnoozed(now);
    const fresh = serializeBackupHealth(backupHealthRecord(now));
    window.localStorage.setItem(BACKUP_HEALTH_STORAGE_KEY, fresh);
    await React.act(async () => buttonByText("End snooze", container).click());
    expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBe(fresh);
    expect(byAria("Backup status", container).textContent).toContain("Last backup: today");
    expect(toastByTitle("Could not end the snooze")).toBeTruthy();
  });

  it("keeps the snooze when storage refuses the change", async () => {
    warnSpy = spyStorageWarnings();
    const { container, raw } = await mountSnoozed(new Date());
    failAllStorageWrites();
    await React.act(async () => buttonByText("End snooze", container).click());
    expect(toastByTitle("Could not end the snooze")).toBeTruthy();
    expect(byAria("Backup status", container).textContent).toContain("Backup reminder snoozed until");
    expect(window.localStorage.getItem(BACKUP_HEALTH_STORAGE_KEY)).toBe(raw);
  });
});
