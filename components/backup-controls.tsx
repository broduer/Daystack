"use client";

import * as React from "react";
import { Clock, Download, Upload } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { RestorePreview } from "@/components/restore-preview";
import { useDamagedData } from "@/components/use-damaged-data";
import { BackupFolderPanel } from "@/components/backup-folder-panel";
import { RecoveredSections } from "@/components/recovered-sections";
import { useDailyCopy, dailyCopyStore } from "@/components/use-daily-copy";
import { emptyParsedBackup, originalFilePlanText, planOriginalFileRestore, readOriginalFile, type OriginalFileRows } from "@/lib/original-data-file";
import {
  buildRecoveredRestore,
  defaultRecoveredChoices,
  planRecoveredSection,
  readBrokenBackup,
  type RecoveredBackup,
  type RecoveredSectionId,
} from "@/lib/broken-backup";
import { DeviceDifferences } from "@/components/device-differences";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { BACKUP_HEADER_BYTES, parseBackupHeader, type SavedBackupFile } from "@/lib/backup-folder-files";
import { deepEqual } from "@/lib/deep-equal";
import { deletedCardsFromBackup, readDeletedCards, saveDeletedCards } from "@/lib/deleted-cards";
import { getDeviceId } from "@/lib/device-id";
import { loadStoredRestoreUndo } from "@/lib/restore-undo";
import { buildOtherDeviceRestore, isOtherDevicePlanEmpty, leftOutText, otherDevicePickLines, otherDeviceSummary, planOtherDevice, type OtherDevicePlan } from "@/lib/other-device";
import { BACKUP_CHECK_STORAGE_KEY, checkBackupText, type BackupCheckRecord } from "@/lib/backup-check";
import { readWithSavedKey } from "@/lib/backup-password";
import { otherDeviceName, readDeviceNames } from "@/lib/device-names";
import { isProtectedBackup, readProtectedBackup } from "@/lib/protected-backup";
import { BackupPasswordPanel, PasswordPrompt, type LockedFile } from "@/components/backup-password";
import { fileDate, fileDeviceName } from "@/components/backup-folder-files";
import { OtherDeviceChanges } from "@/components/other-device-changes";
import { backupPasswordStore } from "@/components/use-backup-password";
import { learnDeviceName } from "@/components/use-device-names";
import { damagedDataText } from "@/lib/damaged-data";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import {
  BACKUP_HEALTH_STORAGE_KEY,
  BACKUP_SNOOZE_OPTIONS,
  backupHealthRecord,
  backupHealthStatus,
  backupSnoozeDateRange,
  changeBackupSnooze,
  endBackupSnooze,
  parseBackupHealth,
  serializeBackupHealth,
  snoozeBackupReminder,
  type BackupHealthRecord,
  type BackupSnoozeDays,
} from "@/lib/backup-health";
import { formatShortDate, parseIso, toDateInputValue } from "@/lib/dates";
import { ShoppingTripMergePreview, WeekDigestMergePreview } from "@/components/restore-merge-preview";
import { notifyBrowserStorageKey, readBrowserStorageValue } from "@/lib/browser-storage";
import { emptyShoppingTripArchive } from "@/lib/shopping-trip-archive";
import { emptyWeekDigestArchive } from "@/lib/week-digest-archive";
import type { BackupExport } from "@/components/use-backup-tools";
import { BACKUP_FILE_MAX_BYTES, BACKUP_MAX_BYTES, backupFilename, parseBackup, type ParsedBackup } from "@/lib/storage";
import { writeLocalStorageValue } from "@/lib/storage-write";
import {
  backupExportProblemText,
  backupSectionSummaries,
  restoreChoicesForSection,
  type BackupExportProblem,
  type BackupSectionId,
  type RestoreChoice,
  type RestoreChoices,
} from "@/lib/backup-restore";
import {
  cancelBackupRestore,
  previewBackupRestore,
  setBackupRestoreChoice,
  type BackupRestoreSession,
} from "@/lib/backup-restore-session";
import { keptUndoFailureDescription, keptUndoOutcomeToast, type KeptUndoCopyMeta } from "@/lib/kept-undo";
import { cn } from "@/lib/utils";

/** Another device's file and what the person picked from it. */
interface OtherPicks {
  /** The name of the device, or an empty text. */
  name: string;
  /** When the file was made. */
  from: string;
  file: RecoveredBackup;
  /** Marks of cards that device deleted. */
  deletedByOther: readonly string[];
  /** Cards where the other device's version is kept, also when it is finished there. */
  theirs: ReadonlySet<string>;
  /** Cards to delete here too. */
  deleting: ReadonlySet<string>;
  /** Sections the person left out. */
  off: ReadonlySet<RecoveredSectionId>;
}

/** A locked file that waits for its password, and what to do with it then. */
interface LockedOpen extends LockedFile {
  then: { kind: "open" } | { kind: "add" | "check"; file: SavedBackupFile };
}

interface PendingRestore {
  name: string;
  session: BackupRestoreSession;
  /** Set when the file is an original data file, so rows are only added. */
  addText?: string;
  rows?: OriginalFileRows;
  daily?: boolean;
  /** Set when the file is a backup that does not load as a whole. */
  recovered?: RecoveredBackup;
  chosen?: ReadonlySet<RecoveredSectionId>;
  /** Set when comparing with another device's file. */
  other?: OtherPicks & { plan: OtherDevicePlan };
  /** The name of the other device that made the file, or an empty text. */
  deviceName?: string;
  /** A whole restore of a file with another device's mark. "ask" waits for the person to agree. */
  foreign?: "ask" | "agreed";
  /** Deleted cards that the file remembers. */
  deletedCards?: string[];
}

/** Each device keeps its own settings unless the person picks Replace. */
const SETTING_SECTIONS: readonly BackupSectionId[] = ["focusGoalMinutes", "heatmapRange", "calendarReminderMinutes"];

const RESTORE_CHOICE_LABELS: Record<RestoreChoice, string> = { replace: "Replace", merge: "Merge", keep: "Keep" };

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

function dailyCopyName(savedAt: string): string {
  const at = new Date(savedAt);
  return `The daily copy from ${formatShortDate(at)}, ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function cardCount(count: number): string {
  return count === 1 ? "1 card" : `${count} cards`;
}

function defaultRestoreChoices(parsed: ParsedBackup): RestoreChoices {
  const choices: RestoreChoices = {};
  for (const summary of backupSectionSummaries(parsed)) {
    if (summary.count !== null) choices[summary.id] = "replace";
  }
  return choices;
}

/** The name of the device, or words for one without a name, to use in a sentence. */
const inSentence = (name: string | undefined) => name || "the other device";

const hasPicks = ({ theirs, plan }: { theirs: ReadonlySet<string>; plan: OtherDevicePlan }) => theirs.size > 0 || plan.deleting.length > 0;

function pendingSummary(parsed: ParsedBackup): string {
  const present = backupSectionSummaries(parsed).filter((summary) => summary.count !== null);
  if (present.length === 0) return cardCount(parsed.items.length);
  return `${cardCount(parsed.items.length)} and ${present.length} ${
    present.length === 1 ? "section" : "sections"
  }`;
}

function restoreOutcomeText(
  parsed: ParsedBackup,
  choices: RestoreChoices,
): { replaced: string[]; merged: string[]; kept: string[] } {
  const summaries = backupSectionSummaries(parsed);
  const replaced: string[] = [];
  const merged: string[] = [];
  const kept: string[] = [];
  for (const summary of summaries) {
    if (summary.count === null || choices[summary.id] === "keep") kept.push(summary.label);
    else if (choices[summary.id] === "merge") merged.push(summary.label);
    else replaced.push(summary.label);
  }
  return { replaced, merged, kept };
}

/**
 * Local-only backup and restore. Export downloads a JSON file. Restore checks
 * the file with the storage schema, shows counts and a Replace or Keep choice
 * for every section (saved trips and digests can also be merged), and asks before replacing local data.
 */
export function BackupControls({ variant = "card" }: { variant?: "card" | "compact" }) {
  const {
    items,
    reset,
    hydrated,
    exportBackup,
    createRestoreSession,
    applyRestore,
    undoKeptCopy,
    getKeptUndoCopyMeta,
  } = useApp();
  const { toast } = useToast();
  const { runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const backupStatusRef = React.useRef<HTMLDivElement>(null);
  const focusBackupStatusRef = React.useRef(false);
  const [pending, setPending] = React.useState<PendingRestore | null>(null);
  const [backupHealth, setBackupHealth] = React.useState<BackupHealthRecord | null>(null);
  const [backupHealthLoaded, setBackupHealthLoaded] = React.useState(false);
  const { damaged } = useDamagedData();
  const dailyCopy = useDailyCopy();
  const [, setHealthTick] = React.useState(0);
  // The date being picked for an active snooze; null shows the saved date.
  const [snoozeDraft, setSnoozeDraft] = React.useState<string | null>(null);
  // What the last export from this card had to leave out.
  const [exportProblems, setExportProblems] = React.useState<BackupExportProblem[]>([]);
  const [addedFromOther, setAddedFromOther] = React.useState<{ name: string; from: string; lines: string[] } | null>(null);
  const [locked, setLocked] = React.useState<LockedOpen | null>(null);
  const exportingRef = React.useRef(false);
  const dialogOpen = pending !== null;
  /** The name of the other device whose data Undo would bring back, or null. */
  const undoHolds = React.useMemo(() => {
    const last = dialogOpen ? loadStoredRestoreUndo(getBrowserUndoStorage(), new Date()) : null;
    return last?.replacedByOther || last?.holdsOther ? last.otherName || "another device" : null;
  }, [dialogOpen]);
  const snoozeDateId = React.useId();

  React.useEffect(() => {
    const sync = () => {
      setBackupHealth(parseBackupHealth(readBrowserStorageValue(BACKUP_HEALTH_STORAGE_KEY)));
      setBackupHealthLoaded(true);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== BACKUP_HEALTH_STORAGE_KEY) return;
      sync();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  React.useEffect(() => {
    if (!focusBackupStatusRef.current) return;
    focusBackupStatusRef.current = false;
    backupStatusRef.current?.focus({ preventScroll: true });
  }, [backupHealth]);

  // Recompute the status when an active snooze reaches its due time while the card stays open.
  React.useEffect(() => {
    if (!backupHealth?.snoozedUntil) return;
    const until = parseIso(backupHealth.snoozedUntil);
    if (!until) return;
    let timer: number | undefined;
    const schedule = () => {
      const delay = until.getTime() - Date.now();
      if (delay <= 0) {
        setHealthTick((value) => value + 1);
        return;
      }
      timer = window.setTimeout(schedule, Math.min(delay, 2_147_483_647));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [backupHealth]);

  const handleExport = async () => {
    if (!hydrated || exportingRef.current) return;
    exportingRef.current = true;
    const filename = backupFilename();
    let backup: BackupExport;
    let file: { text: string; locked: boolean };
    try {
      backup = exportBackup();
      file = await backupPasswordStore.lock(backup.text);
    } catch {
      if ((await backupPasswordStore.state()) === "lost") {
        toast({ title: "Could not lock the backup", description: "This browser lost the key for your password, so nothing was exported. Set the password again under Backup password.", tone: "danger", duration: 9000 });
        return;
      }
      toast({ title: "Could not export backup", description: "Your data could not be read. Check browser storage and try again.", tone: "danger" });
      return;
    } finally {
      exportingRef.current = false;
    }
    const blob = new Blob([file.text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    const revokeObjectURL = URL.revokeObjectURL.bind(URL);
    window.setTimeout(() => revokeObjectURL(url), 1000);
    const record = backupHealthRecord(new Date());
    const saved = serializeBackupHealth(record);
    if (
      writeLocalStorageValue(BACKUP_HEALTH_STORAGE_KEY, saved, {
        warnLabel: "[daystack] Could not save backup status.",
      })
    ) {
      setBackupHealth(record);
      setBackupHealthLoaded(true);
      notifyBrowserStorageKey(BACKUP_HEALTH_STORAGE_KEY, saved);
    }
    setExportProblems(backup.problems);
    if (backup.problems.length > 0) {
      toast({
        title: "Backup is missing some data",
        description: `${cardCount(items.length)} saved to ${filename}. ${backup.problems.map(backupExportProblemText).join(" ")}`,
        tone: "danger",
        duration: 9000,
      });
      return;
    }
    toast({
      title: "Backup downloaded",
      description: `${cardCount(items.length)} saved to ${filename}.${file.locked ? " It opens only with your password." : ""}`,
      tone: "success",
    });
  };

  // Another tab may have exported or snoozed since this card last rendered.
  const latestBackupHealth = () => parseBackupHealth(readBrowserStorageValue(BACKUP_HEALTH_STORAGE_KEY));

  const saveSnoozeRecord = (record: BackupHealthRecord, title: string): boolean => {
    const saved = serializeBackupHealth(record);
    const ok = writeLocalStorageValue(BACKUP_HEALTH_STORAGE_KEY, saved, {
      title,
      warnLabel: "[daystack] Could not save backup reminder snooze.",
    });
    // A failed write already shows the one shared storage-full notice; keep the reminder as is.
    if (!ok) return false;
    focusBackupStatusRef.current = true;
    setSnoozeDraft(null);
    setBackupHealth(record);
    setBackupHealthLoaded(true);
    notifyBrowserStorageKey(BACKUP_HEALTH_STORAGE_KEY, saved);
    return true;
  };

  const showSnoozeEnded = (title: string) => {
    setBackupHealth(latestBackupHealth());
    setSnoozeDraft(null);
    toast({ title, description: "The reminder is no longer snoozed. Check the backup status above.", tone: "danger" });
  };

  const handleChangeSnooze = (event: React.FormEvent) => {
    event.preventDefault();
    if (!hydrated || !snoozeDraft) return;
    const now = new Date();
    const latest = latestBackupHealth();
    const record = changeBackupSnooze(latest, now, snoozeDraft);
    if (!record) {
      if (backupHealthStatus(latest, now).state !== "snoozed") {
        showSnoozeEnded("Could not change the date");
        return;
      }
      toast({ title: "Could not change the date", description: "Pick a date from tomorrow to 30 days ahead.", tone: "danger" });
      return;
    }
    if (!saveSnoozeRecord(record, "Could not change the date")) return;
    toast({
      title: "Reminder date changed",
      description: `The backup reminder comes back on ${formatShortDate(new Date(record.snoozedUntil!))}.`,
      tone: "success",
    });
  };

  const handleEndSnooze = () => {
    if (!hydrated) return;
    const record = endBackupSnooze(latestBackupHealth(), new Date());
    if (!record) {
      showSnoozeEnded("Could not end the snooze");
      return;
    }
    if (!saveSnoozeRecord(record, "Could not end the snooze")) return;
    toast({ title: "Backup reminder is back", description: "Export a backup, or snooze it again.", tone: "success" });
  };

  const handleSnooze = (days: BackupSnoozeDays) => {
    if (!hydrated || !backupHealth) return;
    const now = new Date();
    const record = snoozeBackupReminder(latestBackupHealth(), now, days);
    if (!record) {
      toast({
        title: "Could not snooze reminder",
        description: "A snooze is only available when the 30-day backup reminder is due.",
        tone: "danger",
      });
      return;
    }
    if (!saveSnoozeRecord(record, "Could not snooze reminder")) return;
    const until = record.snoozedUntil ? parseIso(record.snoozedUntil) : null;
    toast({
      title: "Backup reminder snoozed",
      description: until
        ? `The reminder comes back on ${formatShortDate(until)}. Exporting a backup clears the snooze early.`
        : `The reminder is paused for ${days} ${days === 1 ? "day" : "days"}. Exporting a backup clears the snooze early.`,
      tone: "success",
    });
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset the input so the same file can be picked again after an edit.
    event.target.value = "";
    if (!file) return;

    const tooLarge = () => toast({ title: "That backup is too large", description: "Choose a Daystack backup file up to 5 MB.", tone: "danger" });
    if (file.size > BACKUP_FILE_MAX_BYTES) {
      tooLarge();
      return;
    }

    let raw = "";
    try {
      raw = await file.text();
    } catch {
      toast({
        title: "Could not read that file",
        description: "Choose a Daystack backup JSON file made with Export backup.",
        tone: "danger",
      });
      return;
    }

    if (file.size > BACKUP_MAX_BYTES && !isProtectedBackup(raw)) tooLarge();
    else void unlock(file.name, raw, { kind: "open" });
  };

  /** Goes on with a file at once, or asks for its password first. */
  const unlock = async (name: string, raw: string, then: LockedOpen["then"]) => {
    if (!isProtectedBackup(raw)) {
      continueWith(name, raw, then);
      return;
    }
    const file = readProtectedBackup(raw);
    if (file === "newer") {
      toast({ title: "This backup needs a newer Daystack", description: "Reload the page to update Daystack, then try again. Nothing changed.", tone: "danger" });
      return;
    }
    if (file === "damaged") {
      damagedLock(name, then);
      return;
    }
    const again = await backupPasswordStore.openAgain(file);
    if (again?.ok) continueWith(name, again.text, then);
    else setLocked({ name, file, then });
  };

  const continueWith = (name: string, text: string, then: LockedOpen["then"]) => {
    if (then.kind === "open") openText(name, text);
    else if (then.kind === "add") openOtherDevice(then.file, text);
    else saveCheck(then.file, checkBackupText(text, new Date()));
  };

  const damagedLock = (name: string, then: LockedOpen["then"]) => {
    if (then.kind === "check") saveCheck(then.file, { result: "bad", holds: "It has a password and is damaged or cut off." });
    else toast({ title: "This backup is damaged", description: `${name} has a password and is damaged or cut off, so it cannot be opened, not even in part. Nothing changed. Try an older file.`, tone: "danger", duration: 9000 });
  };

  /** Uses the key kept in this browser when it fits, so the check asks nothing for its own files. */
  const checkNewest = async (file: SavedBackupFile, raw: string) => {
    const read = await readWithSavedKey(raw, backupPasswordStore);
    if (read === "locked") await unlock(file.name, raw, { kind: "check", file });
    else if (read === "damaged") damagedLock(file.name, { kind: "check", file });
    else saveCheck(file, checkBackupText(read.text, new Date()));
  };

  const saveCheck = (file: SavedBackupFile, found: Pick<BackupCheckRecord, "result" | "holds">) => {
    const maker = file.kind === "manual" ? "Made with Export backup" : file.mine ? "This device" : file.mine === false ? fileDeviceName(readDeviceNames(), file) || "Another device" : "Daily file";
    const record: BackupCheckRecord = {
      ...found,
      holds: `${found.holds}${file.locked && found.result === "good" ? " It opens only with its password." : ""}`,
      checkedAt: new Date().toISOString(),
      file: `${maker}, ${fileDate(file)}`,
    };
    const saved = JSON.stringify(record);
    if (writeLocalStorageValue(BACKUP_CHECK_STORAGE_KEY, saved, { warnLabel: "[daystack] Could not save the backup check." })) notifyBrowserStorageKey(BACKUP_CHECK_STORAGE_KEY, saved);
    toast(
      record.result === "good"
        ? { title: "Your newest backup can be restored", description: record.holds, tone: "success" }
        : { title: record.result === "partial" ? "Your newest backup is damaged" : "Your newest backup cannot be restored", description: `${record.holds} Press Save now to make a new one.`, tone: "danger", duration: 9000 },
    );
  };

  const openText = (name: string, raw: string) => {
    const parsed = parseBackup(raw, new Date());
    if (!parsed) {
      openBrokenFile(name, raw);
      return;
    }
    const header = parseBackupHeader(raw.slice(0, BACKUP_HEADER_BYTES));
    const mark = header?.device;
    // With only sample cards here there is nothing to lose, such as on a new phone.
    const foreign = mark && mark !== getDeviceId() ? (items.some((item) => item.source !== "demo") ? "ask" : "agreed") : undefined;
    if (foreign) learnDeviceName(mark, header?.deviceName);
    openRestore({ name, foreign, deviceName: foreign ? otherDeviceName(readDeviceNames(), mark) : "", deletedCards: deletedCardsFromBackup(raw) }, parsed);
  };

  /** Shows what another device's file has that is missing here. */
  const openOtherDevice = (saved: SavedBackupFile, raw: string) => {
    learnDeviceName(saved.device, parseBackupHeader(raw.slice(0, BACKUP_HEADER_BYTES))?.deviceName);
    const name = otherDeviceName(readDeviceNames(), saved.device);
    const from = fileDate(saved);
    let session: BackupRestoreSession;
    try {
      session = createRestoreSession(emptyParsedBackup(items, reset));
    } catch {
      previewFailed();
      return;
    }
    const file = readBrokenBackup(raw, new Date());
    const next = file
      ? withOther({ name: `The file of ${inSentence(name)}`, session }, { name, from, file, deletedByOther: deletedCardsFromBackup(raw), theirs: new Set(), deleting: new Set(), off: new Set() })
      : null;
    const plan = next?.other?.plan;
    const nothing = plan ? isOtherDevicePlanEmpty(plan) : true;
    if (!next || !plan || (nothing && plan.recovered.unreadable.length > 0)) {
      toast({ title: `Could not read the file of ${inSentence(name)}`, description: "It may be damaged or still copying. Nothing changed. Try again later, or open an older file.", tone: "danger" });
      return;
    }
    if (nothing) {
      const leftOut = leftOutText(plan);
      toast({ title: "Nothing to add", description: `This device already has everything from ${inSentence(name)}, file of ${from}.${leftOut ? ` ${leftOut}` : ""}` });
      return;
    }
    setPending(next);
  };

  /** The comparison again, after a choice or a change on this device. */
  const withOther = (current: PendingRestore, picks: OtherPicks): PendingRestore | null => {
    const plan = planOtherDevice(picks.file, current.session.local, new Date(), {
      deleted: readDeletedCards(),
      useTheirs: picks.theirs,
      deletedByOther: picks.deletedByOther,
      deleteHere: picks.deleting,
    });
    if (!plan) return null;
    const chosen = new Set([...plan.chosen].filter((id) => !picks.off.has(id)));
    return {
      ...current,
      recovered: plan.recovered,
      chosen,
      other: { ...picks, plan },
      session: { ...current.session, ...buildOtherDeviceRestore(plan, chosen), addOnly: true, deletedIds: plan.deleting },
    };
  };

  /** Picks or leaves cards from the other device: "theirs" keeps its version, "deleting" deletes the card here. */
  const pickCards = (kind: "theirs" | "deleting", ids: readonly string[], use: boolean) => {
    setPending((current) => {
      if (!current?.other) return current;
      const picked = new Set(current.other[kind]);
      for (const id of ids) {
        if (use) picked.add(id);
        else picked.delete(id);
      }
      return withOther(current, { ...current.other, [kind]: picked }) ?? current;
    });
  };

  const previewFailed = () =>
    toast({ title: "Could not open restore preview", description: "Saved archives could not be read. Check browser storage and try again.", tone: "danger" });

  const openRestore = (source: Omit<PendingRestore, "session">, parsed: ParsedBackup) => {
    try {
      const choices = defaultRestoreChoices(parsed);
      if (source.foreign) for (const id of SETTING_SECTIONS) if (choices[id]) choices[id] = "keep";
      const session = createRestoreSession(parsed, choices);
      setPending({ ...source, session: source.foreign ? { ...session, fromOtherDevice: true, otherDeviceName: source.deviceName } : session });
    } catch {
      previewFailed();
    }
  };

  const withChosen = (current: PendingRestore, recovered: RecoveredBackup, chosen: ReadonlySet<RecoveredSectionId>): PendingRestore => ({
    ...current,
    recovered,
    chosen,
    session: { ...current.session, ...buildRecoveredRestore(recovered, chosen, current.session.local), addOnly: true },
  });

  const chooseRecovered = (id: RecoveredSectionId, use: boolean) => {
    setPending((current) => {
      if (!current?.recovered) return current;
      if (current.other) {
        const off = new Set(current.other.off);
        if (use) off.delete(id);
        else off.add(id);
        return withOther(current, { ...current.other, off }) ?? current;
      }
      const chosen = new Set(current.chosen);
      if (use) chosen.add(id);
      else chosen.delete(id);
      return withChosen(current, current.recovered, chosen);
    });
  };

  /** Not a whole backup: offer what can still be read from each section, or from a single original. */
  const openBrokenFile = (name: string, raw: string) => {
    const recovered = readBrokenBackup(raw, new Date());
    const found = recovered ? null : readOriginalFile(raw, name);
    if (!found && !recovered?.sections.length) {
      toast({
        title: "Could not restore that file",
        description: "Choose a file made with Export backup, or an original data file. No readable rows were found in this one.",
        tone: "danger",
      });
      return;
    }
    let session: BackupRestoreSession;
    try {
      session = createRestoreSession(emptyParsedBackup(items, reset));
    } catch {
      previewFailed();
      return;
    }
    if (recovered) {
      const plans = recovered.sections.map((section) => planRecoveredSection(section, session.local));
      if (plans.every((plan) => plan.changes === 0)) {
        toast({ title: "Nothing to add", description: "Everything that can be read in this file is already on this device." });
        return;
      }
      setPending(withChosen({ name, session }, recovered, defaultRecoveredChoices(plans)));
      return;
    }
    if (!found) return;
    const plan = planOriginalFileRestore(found, session.local);
    if (plan.added === 0) {
      toast({ title: "Nothing to add", description: originalFilePlanText(plan) });
      return;
    }
    setPending({ name, rows: found, addText: originalFilePlanText(plan), session: { ...session, parsed: plan.parsed, addOnly: true } });
  };

  const openDailyCopy = () => {
    const parsed = dailyCopy ? parseBackup(dailyCopy.text, new Date()) : null;
    if (dailyCopy && parsed) openRestore({ name: dailyCopyName(dailyCopy.savedAt), daily: true }, parsed);
    else toast({ title: "Could not open the daily copy", description: "It could not be read. Nothing changed.", tone: "danger" });
  };

  const setPendingChoice = (id: BackupSectionId, choice: RestoreChoice) => {
    setPending((current) =>
      current
        ? { ...current, session: setBackupRestoreChoice(current.session, id, choice) }
        : current,
    );
  };

  const closePending = () => {
    setPending((current) => {
      if (current) cancelBackupRestore(current.session);
      return null;
    });
  };

  const handleUndoRestore = (expectedSavedAt: string | undefined, copy: KeptUndoCopyMeta | null) => {
    const outcome = undoKeptCopy("restore", expectedSavedAt);
    if (!copy) {
      toast(
        outcome.undone
          ? {
              title: "Restore undone",
              description:
                "Your cards, checklist, and saved sections are back as they were before the restore.",
              tone: "success",
            }
          : {
              title: "Could not undo restore",
              description: keptUndoFailureDescription(outcome.reason, {
                failureChanged: "The saved restore snapshot can no longer be applied.",
              }),
              tone: "danger",
            },
      );
      return;
    }
    toast(keptUndoOutcomeToast(outcome, copy));
  };

  /**
   * Another tab may have changed something while the dialog was open. Writing the
   * older copy would undo that, so the dialog is made again from the data of now.
   */
  const refreshed = (current: PendingRestore): PendingRestore | null => {
    const fresh = createRestoreSession(current.session.parsed, current.session.choices);
    if (deepEqual(fresh.local, current.session.local)) return null;
    const next: PendingRestore = { ...current, session: { ...current.session, local: fresh.local } };
    if (current.other) return withOther(next, current.other) ?? next;
    if (current.recovered && current.chosen) return withChosen(next, current.recovered, current.chosen);
    if (!current.rows) return next;
    const plan = planOriginalFileRestore(current.rows, fresh.local);
    return { ...next, addText: originalFilePlanText(plan), session: { ...next.session, parsed: plan.parsed } };
  };

  const confirmRestore = () => {
    if (!pending) return;
    const restoring = pending;
    let changed: PendingRestore | null;
    try {
      changed = refreshed(restoring);
    } catch {
      previewFailed();
      return;
    }
    if (changed) {
      setPending(changed);
      toast({ title: "Your data just changed", description: "Something changed in another tab. Check the list again, then confirm." });
      return;
    }
    const { result: count, keptToken } = runWithKeptCopy("restore", () =>
      applyRestore(restoring.session),
    );
    const restoreCopy = keptToken ? getKeptUndoCopyMeta("restore") : null;
    setPending(null);
    if (count === null) {
      toast({
        title: "Could not restore that backup",
        description: "The backup could not be applied. Check browser storage and try again. Review your saved archives in case a storage rollback failed.",
        tone: "danger",
      });
      return;
    }
    if (restoring.daily) void dailyCopyStore.release();
    if (restoring.deletedCards?.length) saveDeletedCards([...readDeletedCards(), ...restoring.deletedCards]);
    if (restoring.other && restoring.recovered && restoring.chosen) {
      const lines = [
        ...otherDeviceSummary(restoring.recovered, restoring.chosen, restoring.other.plan.local),
        ...otherDevicePickLines(restoring.other.plan, restoring.other.theirs, inSentence(restoring.other.name)),
      ];
      setAddedFromOther({ name: inSentence(restoring.other.name), from: restoring.other.from, lines });
      toast({
        title: hasPicks(restoring.other) ? "Your choices are saved" : `Added from ${inSentence(restoring.other.name)}`,
        description: `${lines.join(". ")}.${keptToken ? " Undo is kept for 24 hours in Settings." : ""}`,
        tone: "success",
        duration: 9000,
        ...keptCopyActions("restore", keptToken, (token) => {
          handleUndoRestore(token, restoreCopy);
          setAddedFromOther(null);
        }),
      });
      return;
    }
    if (restoring.addText || restoring.recovered) {
      toast({
        title: restoring.recovered ? "Readable data restored" : "Rows added",
        description: `${restoring.recovered ? "The sections you chose" : "The readable rows"} from ${restoring.name} are on this device.${keptToken ? " Undo is kept for 24 hours in Settings." : ""}`,
        tone: "success",
        duration: 9000,
        ...keptCopyActions("restore", keptToken, (token) => handleUndoRestore(token, restoreCopy)),
      });
      return;
    }
    const outcome = restoreOutcomeText(restoring.session.parsed, restoring.session.choices);
    const sectionText = [
      outcome.replaced.length > 0 ? `Replaced ${joinAnd(outcome.replaced)}.` : "",
      outcome.merged.length > 0 ? `Merged ${joinAnd(outcome.merged)}.` : "",
      outcome.kept.length > 0 ? `Kept local ${joinAnd(outcome.kept)}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    toast({
      title: "Backup restored",
      description: `${cardCount(count)} ${count === 1 ? "is" : "are"} back on this device.${sectionText ? ` ${sectionText}` : ""}${
        keptToken ? " Undo is kept for 24 hours in Settings." : ""
      }`,
      tone: "success",
      duration: 9000,
      ...keptCopyActions("restore", keptToken, (token) => handleUndoRestore(token, restoreCopy)),
    });
  };

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".json,.txt,application/json,text/plain"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => void handleFileChange(event)}
    />
  );

  const healthStatus = backupHealthLoaded ? backupHealthStatus(backupHealth, new Date()) : null;
  const pendingSummaries = pending ? backupSectionSummaries(pending.session.parsed) : [];
  // Preview is read-only: it uses the session snapshot and chosen sections, and
  // writes nothing until confirmRestore runs.
  const restorePreview = pending ? previewBackupRestore(pending.session) : null;
  const restoreDialog = (
    <Modal
      open={pending !== null}
      onClose={closePending}
      title={pending?.other ? `Add from ${inSentence(pending.other.name)}?` : pending?.recovered ? "Recover data from this file?" : pending?.addText ? "Add rows from this file?" : "Restore this backup?"}
      description={
        pending?.other
          ? `This is what its file of ${pending.other.from} has that is missing here.${leftOutText(pending.other.plan) ? ` ${leftOutText(pending.other.plan)}` : ""} Nothing on this device changes unless you pick it.`
          : pending?.recovered
          ? `${pending.name} is damaged or cut off. Choose what to use from each section that can be read. Nothing is written until you press Restore chosen.`
          : pending?.addText
          ? `${pending.name}: ${pending.addText} Nothing on this device is removed or replaced.`
          : pending
          ? `${pending.name} has ${pendingSummary(pending.session.parsed)}. Check what will change, choose what to do with each section below, then confirm. Nothing is written until you press Restore backup.`
          : ""
      }
      footer={
        <>
          <Button variant="ghost" onClick={closePending}>
            Cancel
          </Button>
          <Button variant="primary" onClick={confirmRestore} disabled={pending?.foreign === "ask" || (pending?.recovered && !restorePreview?.totals.total)}>
            {pending?.other ? (hasPicks(pending.other) ? "Save choices" : "Add chosen") : pending?.recovered ? "Restore chosen" : pending?.addText ? "Add rows" : "Restore backup"}
          </Button>
        </>
      }
    >
      {pending && restorePreview ? (
        <div className="space-y-4">
          {pending.recovered && pending.chosen ? (
            <RecoveredSections recovered={pending.recovered} chosen={pending.chosen} local={pending.other?.plan.local ?? pending.session.local} onChoose={chooseRecovered} />
          ) : null}
          {pending.other ? (
            <OtherDeviceChanges
              name={inSentence(pending.other.name)}
              finished={pending.other.plan.finished}
              deletedThere={pending.other.plan.deletedThere}
              theirs={pending.other.theirs}
              deleting={pending.other.plan.deleting}
              onFinish={(id, use) => pickCards("theirs", [id], use)}
              onDelete={(id, use) => pickCards("deleting", [id], use)}
              onAll={(use) => {
                const plan = pending.other!.plan;
                pickCards("theirs", plan.finished.map((entry) => entry.id), use);
                pickCards("deleting", plan.deletedThere.map((item) => item.id), use);
              }}
            />
          ) : null}
          {pending.other ? <DeviceDifferences name={pending.other.name || "Other device"} differences={pending.other.plan.differences} theirs={pending.other.theirs} onChoose={(id, use) => pickCards("theirs", [id], use)} /> : null}
          {pending.foreign ? (
            <div role="group" aria-label="File from another device" className="rounded-2xl border border-warn/30 bg-warn/[0.07] px-3.5 py-3">
              <p className="text-xs font-bold text-warn">This file is from {pending.deviceName || "another device"}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                Restoring it replaces the cards on this device. To keep them, cancel and use “Add what is missing” under Backup folder. Your settings stay unless you choose Replace. Files from before this browser was cleared also show this.
              </p>
              {pending.foreign === "ask" || items.some((item) => item.source !== "demo") ? (
                <label className="mt-1 flex min-h-11 items-center gap-2.5 text-xs font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={pending.foreign === "agreed"}
                    onChange={(event) => {
                      const foreign = event.target.checked ? "agreed" : "ask";
                      setPending((current) => (current ? { ...current, foreign } : current));
                    }}
                    className="h-5 w-5 shrink-0 accent-accent"
                  />
                  Replace the cards on this device
                </label>
              ) : null}
            </div>
          ) : null}
          {undoHolds ? (
            <p className="rounded-2xl border border-warn/30 bg-warn/[0.07] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
              Your data here came from a file of {undoHolds} less than a day ago. After this restore, Undo brings back that data, not what you had before it.
            </p>
          ) : null}
          <RestorePreview preview={restorePreview} {...(pending.recovered
            ? { note: pending.other ? "Nothing is written until you confirm. Undo is kept for 24 hours." : "Everything you leave out stays as it is. Undo is kept for 24 hours.", emptyText: "Nothing is chosen yet." }
            : pending.addText ? { note: "Nothing is written until you press Add rows. Undo is kept for 24 hours." } : {})} />
          {damaged.length > 0 && !pending.addText && !pending.recovered ? (
            <div role="group" aria-label="Damaged data on this device" className="rounded-2xl border border-warn/30 bg-warn/[0.07] px-3.5 py-3">
              <p className="text-xs font-bold text-warn">Some data on this device could not be read</p>
              <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-muted">
                {damaged.map((section) => <li key={section.id}>{damagedDataText(section, "device")}</li>)}
              </ul>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                {damaged.every((section) => section.stashed)
                  ? "The kept originals stay on this device after a restore."
                  : "Replace and Merge remove what cannot be read. Undo brings it back for 24 hours."}
              </p>
            </div>
          ) : null}
          {pending.addText || pending.recovered ? null : <div className="space-y-2" aria-label="Backup sections">
            {pendingSummaries.map((summary) => {
              const present = summary.count !== null;
              const choice = pending.session.choices[summary.id] ?? "replace";
              return (
                <div
                  key={summary.id}
                  className="rounded-2xl border border-line bg-canvas/30 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-ink">{summary.label}</p>
                      <p className="mt-0.5 text-[11px] font-semibold text-muted">
                        {summary.countLabel}
                        {summary.detail ? ` · ${summary.detail}` : ""}
                        {!present ? " · local copy stays" : ""}
                      </p>
                    </div>
                    {present ? (
                      <div
                        role="group"
                        aria-label={`${summary.label} restore choice`}
                        className="inline-flex shrink-0 rounded-full border border-line bg-canvas/50 p-0.5"
                      >
                        {restoreChoicesForSection(summary.id).map((option) => {
                          const selected = choice === option;
                          return (
                            <button
                              key={option}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setPendingChoice(summary.id, option)}
                              className={cn(
                                "inline-flex h-11 min-w-11 items-center justify-center rounded-full px-3 text-[11px] font-bold transition-colors",
                                selected
                                  ? "bg-accent text-accent-ink"
                                  : "text-muted hover:bg-white/[0.05] hover:text-ink",
                              )}
                            >
                              {RESTORE_CHOICE_LABELS[option]}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  {choice === "merge" && summary.id === "shoppingTripArchive" && pending.session.parsed.shoppingTripArchive ? (
                    <ShoppingTripMergePreview
                      device={pending.session.local.sections.shoppingTripArchive ?? emptyShoppingTripArchive()}
                      backup={pending.session.parsed.shoppingTripArchive}
                    />
                  ) : null}
                  {choice === "merge" && summary.id === "weekDigestArchive" && pending.session.parsed.weekDigestArchive ? (
                    <WeekDigestMergePreview
                      device={pending.session.local.sections.weekDigestArchive ?? emptyWeekDigestArchive()}
                      backup={pending.session.parsed.weekDigestArchive}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>}
        </div>
      ) : null}
    </Modal>
  );

  const passwordPrompt = (
    <PasswordPrompt
      locked={locked}
      onClose={() => setLocked(null)}
      onOpened={(text) => {
        if (!locked) return;
        setLocked(null);
        continueWith(locked.name, text, locked.then);
      }}
      onDamaged={() => {
        if (!locked) return;
        setLocked(null);
        damagedLock(locked.name, locked.then);
      }}
    />
  );

  if (variant === "compact") {
    return (
      <>
        {fileInput}
        {passwordPrompt}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={!hydrated}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2/60 px-2.5 text-[11.5px] font-semibold text-muted transition hover:border-line-strong hover:bg-surface-2 hover:text-ink disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
            Export
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!hydrated}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-2/60 px-2.5 text-[11.5px] font-semibold text-muted transition hover:border-line-strong hover:bg-surface-2 hover:text-ink disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.9} />
            Restore
          </button>
        </div>
        {restoreDialog}
      </>
    );
  }

  return (
    <>
      {fileInput}
      {passwordPrompt}
      <section aria-labelledby="backup-title" className="rounded-3xl border border-line bg-surface/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="backup-title" className="text-[11px] font-bold uppercase tracking-[0.17em] text-faint">
            Backup
          </h2>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-muted">
            <span className="h-1.5 w-1.5 rounded-full bg-faint" aria-hidden="true" />
            On this device
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-faint">
          Saved only in this browser. The backup holds cards, the Sunday Reset checklist, focus history, saved
          searches, item history, reminder history, restock cards, shopping marks, shopping extras, shop order,
          week plan, saved week digests, the shopping trip archive, the review move log, focus goal, heatmap range, and calendar reminder. Download a JSON copy
          to keep your stack safe or move it later.
        </p>
        {healthStatus ? (
          <div
            ref={backupStatusRef}
            role="status"
            aria-label="Backup status"
            tabIndex={-1}
            className={cn(
              "mt-3.5 rounded-2xl border px-3.5 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              healthStatus.state === "due"
                ? "border-warn/30 bg-warn/[0.07]"
                : "border-line/70 bg-canvas/30",
            )}
          >
            <p className={cn("text-xs font-bold", healthStatus.state === "due" ? "text-warn" : "text-ink")}>
              {healthStatus.title}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">{healthStatus.detail}</p>
          </div>
        ) : null}
        {exportProblems.length > 0 ? (
          <div role="group" aria-label="Missing from the last backup" className="mt-2.5 rounded-2xl border border-warn/30 bg-warn/[0.07] px-3.5 py-3">
            <p className="text-xs font-bold text-warn">Missing from the last backup</p>
            <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-muted">
              {exportProblems.map((problem) => <li key={problem.id}>{backupExportProblemText(problem)}</li>)}
            </ul>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">The export changed nothing on this device.</p>
          </div>
        ) : null}
        {healthStatus?.state === "due" ? (
          <div role="group" aria-label="Snooze backup reminder" className="mt-2.5 flex flex-wrap gap-2">
            {BACKUP_SNOOZE_OPTIONS.map((days) => (
              <Button
                key={days}
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSnooze(days)}
                disabled={!hydrated}
                aria-label={`Snooze backup reminder for ${days} ${days === 1 ? "day" : "days"}`}
                className="h-11 min-w-0 flex-1 whitespace-nowrap px-3 text-xs"
              >
                <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                Snooze {days} {days === 1 ? "day" : "days"}
              </Button>
            ))}
          </div>
        ) : null}
        {healthStatus?.state === "snoozed" && healthStatus.snoozedUntil ? (
          <form onSubmit={handleChangeSnooze} aria-label="Change backup snooze" className="mt-2.5">
            <label htmlFor={snoozeDateId} className="text-[11px] font-semibold text-muted">
              Remind me on
            </label>
            <input
              id={snoozeDateId}
              type="date"
              required
              {...backupSnoozeDateRange(new Date())}
              value={snoozeDraft ?? toDateInputValue(new Date(healthStatus.snoozedUntil))}
              onChange={(event) => setSnoozeDraft(event.target.value)}
              disabled={!hydrated}
              className="mt-1 h-11 w-full min-w-0 rounded-xl border border-line bg-canvas/50 px-3 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={!hydrated || !snoozeDraft || snoozeDraft === toDateInputValue(new Date(healthStatus.snoozedUntil))}
                className="h-11 px-3 text-xs"
              >
                Change date
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleEndSnooze}
                disabled={!hydrated}
                className="h-11 px-3 text-xs"
              >
                End snooze
              </Button>
            </div>
          </form>
        ) : null}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleExport()}
            disabled={!hydrated}
            className="h-11 px-3 text-[12.5px]"
          >
            <Download className="h-4 w-4" strokeWidth={2} />
            Export backup
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={!hydrated}
            className="h-11 px-3 text-[12.5px]"
          >
            <Upload className="h-4 w-4" strokeWidth={2} />
            Restore
          </Button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-faint">
          Restore also opens an original data file, or a damaged or cut-off backup, and shows what can be read.
        </p>
        <BackupPasswordPanel disabled={!hydrated} />
        <BackupFolderPanel
          disabled={!hydrated}
          added={addedFromOther}
          onOpen={(name, text) => void unlock(name, text, { kind: "open" })}
          onAddFrom={(file, text) => void unlock(file.name, text, { kind: "add", file })}
          onCheck={(file, text) => void checkNewest(file, text)}
        />
        {dailyCopy !== undefined ? (
          <div role="group" aria-label="Daily copy" className={cn("mt-3.5 rounded-2xl border px-3.5 py-3", dailyCopy?.held ? "border-warn/30 bg-warn/[0.07]" : "border-line/70 bg-canvas/30")}>
            <p className={cn("text-xs font-bold", dailyCopy?.held ? "text-warn" : "text-ink")}>Daily copy</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              {dailyCopy
                ? `${dailyCopyName(dailyCopy.savedAt)}, has ${cardCount(dailyCopy.cards)}. `
                : "Daystack keeps one copy of your data in this browser each day you open it. There is none yet. "}
              {dailyCopy?.held
                ? "Your saved cards could not be found when the app opened, so this copy is not being replaced."
                : damaged.length > 0
                  ? "New copies wait until you delete the damaged originals."
                  : dailyCopy
                    ? "It stays in this browser, so still download a backup sometimes."
                    : ""}
            </p>
            {dailyCopy ? (
              <div className={cn("mt-2 grid gap-2", dailyCopy.held && "grid-cols-2")}>
                <Button type="button" variant="secondary" size="sm" onClick={openDailyCopy} disabled={!hydrated} className="h-11 px-3 text-xs">
                  Review daily copy
                </Button>
                {dailyCopy.held ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => void dailyCopyStore.release()} className="h-11 px-3 text-xs">
                    Start new copies
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
      {restoreDialog}
    </>
  );
}
