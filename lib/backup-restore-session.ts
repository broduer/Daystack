import type {
  BackupRestorePlan,
  BackupSectionId,
  LocalBackupState,
  RestoreChoice,
  RestoreChoices,
} from "./backup-restore";
import { resolveBackupRestore } from "./backup-restore";
import {
  buildBackupRestorePreview,
  type BackupPreviewLocal,
  type BackupRestorePreview,
} from "./backup-preview";
import type { ParsedBackup, ResetState } from "./storage";
// JSON cloning keeps the local snapshot independent from later app changes.
import type { Item } from "./types";

export type BackupRestoreSessionStatus = "open" | "cancelled" | "confirmed";

export interface BackupRestoreSession {
  parsed: ParsedBackup;
  /** Local cards, reset step list, and sections frozen when the file was picked. */
  local: BackupPreviewLocal;
  choices: RestoreChoices;
  status: BackupRestoreSessionStatus;
  /** Rows are only added, so Undo copies and an open shopping trip still fit the data. */
  addOnly?: boolean;
  /** Everything is replaced with a file from another device, which the Undo copy must say. */
  fromOtherDevice?: boolean;
  /** The name of that device, when it has one. */
  otherDeviceName?: string;
  /** Cards to remember as deleted, because the other device deleted them. */
  deletedIds?: readonly string[];
}

export interface BackupRestoreApplyHooks {
  applyMain(items: Item[], reset: ResetState): void;
  applySections(sections: LocalBackupState): void;
  writeStorage(key: string, value: string): void;
}

export interface BackupRestoreCommitResult {
  plan: BackupRestorePlan;
  count: number;
}

/**
 * Starts a restore session from a parsed file and a snapshot of local data.
 * Preview and confirm both read this snapshot, so changes made while the dialog
 * is open cannot make the applied restore differ from what was shown.
 */
export function createBackupRestoreSession(
  parsed: ParsedBackup,
  local: BackupPreviewLocal,
  choices: RestoreChoices = {},
): BackupRestoreSession {
  return {
    parsed,
    local: JSON.parse(JSON.stringify(local)) as BackupPreviewLocal,
    choices: { ...choices },
    status: "open",
  };
}

/** Updates one Replace or Keep choice and keeps the same local snapshot. */
export function setBackupRestoreChoice(
  session: BackupRestoreSession,
  id: BackupSectionId,
  choice: RestoreChoice,
): BackupRestoreSession {
  if (session.status !== "open") return session;
  return { ...session, choices: { ...session.choices, [id]: choice } };
}

/** Read-only preview for the current session snapshot and choices. */
export function previewBackupRestore(session: BackupRestoreSession): BackupRestorePreview {
  return buildBackupRestorePreview(session.parsed, session.local, session.choices);
}

/** Cancels a session so it cannot write later. */
export function cancelBackupRestore(session: BackupRestoreSession): BackupRestoreSession {
  if (session.status === "open") session.status = "cancelled";
  return session;
}

/**
 * The only write path for a restore. Cancelled, already confirmed, or closed
 * sessions return null and call no hook. A confirmed session applies its frozen
 * snapshot once through the hooks.
 */
export function commitBackupRestore(
  session: BackupRestoreSession,
  hooks: BackupRestoreApplyHooks,
): BackupRestoreCommitResult | null {
  if (session.status !== "open") return null;
  const plan = resolveBackupRestore(session.parsed, session.local.sections, session.choices);
  session.status = "confirmed";
  hooks.applyMain(session.parsed.items, session.parsed.reset);
  hooks.applySections(plan.sections);
  for (const write of plan.storageWrites) hooks.writeStorage(write.key, write.value);
  return { plan, count: session.parsed.items.length };
}
