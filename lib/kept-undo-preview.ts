import {
  buildLocalStatePreview,
  type BackupPreviewLocal,
  type BackupPreviewSection,
  type BackupRestorePreview,
} from "./backup-preview";
import { readLocalBackupState, type LocalBackupState } from "./backup-restore";
import { getBrowserUndoStorage } from "./browser-storage";
import type { KeptActionRecord } from "./kept-action-undo";
import { keptUndoSlot } from "./kept-action-slots";
import { keptUndoContentFingerprint } from "./kept-undo-fingerprint";
import {
  isKeptUndoActive,
  keptUndoFailureDescription,
  type KeptUndoFailureReason,
} from "./kept-undo";
import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "./kept-undo-keys";
import { undoShoppingTrip, type PantryDataState } from "./pantry-actions";
import {
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  emptyPantryWeekPlan,
  parsePantryWeekPlan,
} from "./pantry-week-plan";
import {
  SHOPPING_ORDER_STORAGE_KEY,
  emptyShoppingOrder,
  parseShoppingOrder,
  shoppingSectionTitle,
  type ShoppingOrderState,
} from "./shopping-order";
import { parseRestoreUndo, RESTORE_UNDO_STORAGE_KEY } from "./restore-undo";
import { parseSafetyUndo, SAFETY_UNDO_STORAGE_KEY } from "./safety-undo";
import {
  parseShoppingTripSummary,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  shoppingTripSummaryLine,
} from "./shopping-trip";
import {
  parseShoppingTripArchive,
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  type ShoppingTripArchiveEntry,
} from "./shopping-trip-archive";

export type KeptUndoRecoveryKind = KeptUndoKeyName;

export type KeptUndoPreviewResult =
  | { ok: true; preview: BackupRestorePreview }
  | { ok: false; reason: KeptUndoFailureReason };

export interface KeptUndoPreviewInput {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  /** Content identity from the Recovery row; detects same-time replacement. */
  fingerprint?: string;
  local: BackupPreviewLocal;
  readRaw: (key: string) => string | null;
  now?: Date;
}

/** One copy that a preview button or toast can show. */
export interface KeptUndoPreviewTarget {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  fingerprint?: string;
  label?: string;
  /** Slot wording for a copy that cannot restore because local data changed. */
  failureChanged?: string;
}

/** One source that can build a preview target: an active copy or Recovery row. */
export interface KeptUndoPreviewTargetSource {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  fingerprint?: string;
  label?: string;
  failureChanged?: string;
  copy?: { command?: string; failureChanged?: string };
}

/** One shared mapping from a kept copy or Recovery row to a preview target. */
export function keptUndoPreviewTarget(
  source: KeptUndoPreviewTargetSource,
): KeptUndoPreviewTarget {
  return {
    id: source.id,
    savedAt: source.savedAt,
    fingerprint: source.fingerprint,
    label: source.label ?? source.copy?.command,
    failureChanged: source.failureChanged ?? source.copy?.failureChanged,
  };
}

export interface KeptUndoBatchPreviewEntry {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  fingerprint?: string;
  label?: string;
}

export interface KeptUndoBatchPreviewStopped {
  id: KeptUndoRecoveryKind;
  label: string;
  reason: KeptUndoFailureReason;
}

export interface KeptUndoBatchPreviewInput {
  /** Copies to restore, newest first. The caller leaves skipped copies out. */
  entries: readonly KeptUndoBatchPreviewEntry[];
  /** Plain labels of copies this batch skips. */
  skipped?: readonly string[];
  local: BackupPreviewLocal;
  readRaw: (key: string) => string | null;
  now?: Date;
}

export interface KeptUndoBatchPreviewResult {
  /** Combined local-to-final diff for every copy the batch will restore. */
  preview: BackupRestorePreview;
  /** Number of copies that can restore before any stop. */
  restoredCount: number;
  /** Unique skipped labels, in the order given. */
  skipped: string[];
  /** First copy that would stop the batch, when one cannot restore. */
  stopped?: KeptUndoBatchPreviewStopped;
}

/** App data needed to build a read-only preview from the live screen. */
export interface KeptUndoPreviewAppData {
  items: BackupPreviewLocal["items"];
  reset: BackupPreviewLocal["reset"];
  itemHistory: LocalBackupState["itemHistory"];
  restockState: LocalBackupState["restockState"];
  shoppingState: LocalBackupState["shoppingState"];
  shoppingExtras: LocalBackupState["shoppingExtras"];
  reminderHistory: LocalBackupState["reminderHistory"];
  reviewLog: LocalBackupState["reviewMoveLog"];
}

type KeptUndoApplyResult =
  | {
      ok: true;
      next: BackupPreviewLocal;
      shoppingOrder?: ShoppingOrderState;
      tripArchive?: ShoppingTripArchiveEntry[];
    }
  | { ok: false; reason: KeptUndoFailureReason };

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function toPantryData(
  local: BackupPreviewLocal,
  weekPlan = local.sections.weekPlan,
  shoppingOrder: ShoppingOrderState = local.sections.shoppingOrder,
): PantryDataState {
  return {
    items: cloneValue(local.items),
    restockState: cloneValue(local.sections.restockState),
    itemHistory: cloneValue(local.sections.itemHistory),
    shoppingState: cloneValue(local.sections.shoppingState),
    shoppingExtras: cloneValue(local.sections.shoppingExtras),
    weekPlan,
    shoppingOrder,
  };
}

function fromPantryData(local: BackupPreviewLocal, data: PantryDataState): BackupPreviewLocal {
  return {
    items: data.items,
    reset: local.reset,
    sections: {
      ...local.sections,
      restockState: data.restockState,
      itemHistory: data.itemHistory,
      shoppingState: data.shoppingState,
      shoppingExtras: data.shoppingExtras,
      weekPlan: data.weekPlan ?? local.sections.weekPlan,
      shoppingOrder: data.shoppingOrder ?? local.sections.shoppingOrder,
    },
  };
}

function readRawValue(
  readRaw: (key: string) => string | null,
  key: string,
): { ok: true; raw: string | null } | { ok: false } {
  try {
    return { ok: true, raw: readRaw(key) };
  } catch {
    return { ok: false };
  }
}

function failure(reason: KeptUndoFailureReason): KeptUndoApplyResult {
  return { ok: false, reason };
}

function readShoppingOrderState(
  readRaw: (key: string) => string | null,
): ShoppingOrderState | null {
  const read = readRawValue(readRaw, SHOPPING_ORDER_STORAGE_KEY);
  if (!read.ok) return null;
  return read.raw === null ? emptyShoppingOrder() : parseShoppingOrder(read.raw);
}

function orderSummary(order: ShoppingOrderState): string {
  const names = order.sections.slice(0, 4).map(shoppingSectionTitle).join(" · ");
  return `${order.enabled ? "Sections on" : "Sections off"}: ${names}${order.sections.length > 4 ? " …" : ""}`;
}

function buildShoppingOrderPreviewSection(
  before: ShoppingOrderState,
  after: ShoppingOrderState,
  items: BackupPreviewLocal["items"],
): BackupPreviewSection {
  const orderChanged =
    before.enabled !== after.enabled ||
    JSON.stringify(before.sections) !== JSON.stringify(after.sections);
  const added: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  const removed: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  const changed: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  if (orderChanged) {
    changed.push({
      id: "order",
      label: "Section order",
      detail: `${orderSummary(before)} → ${orderSummary(after)}`,
      value: { enabled: after.enabled, sections: after.sections },
    });
  }
  const keys = new Set([...Object.keys(before.assignments), ...Object.keys(after.assignments)]);
  for (const key of [...keys].sort()) {
    const left = before.assignments[key];
    const right = after.assignments[key];
    if (left === right) continue;
    const title = items.find((item) => item.id === key)?.title ?? key;
    const entity = {
      id: `section:${key}`,
      label: title,
      detail: `${left ? shoppingSectionTitle(left) : "Automatic"} → ${
        right ? shoppingSectionTitle(right) : "Automatic"
      }`,
      value: { section: right ?? null },
    };
    if (!left) added.push(entity);
    else if (!right) removed.push(entity);
    else changed.push(entity);
  }
  const rowLabel = (key: string): string => items.find((item) => item.id === key)?.title ?? key;
  const rowOrderText = (keys: string[] | undefined): string =>
    keys && keys.length > 0 ? keys.map(rowLabel).join(" · ") : "Automatic";
  const rowSections = new Set([
    ...Object.keys(before.rowOrder ?? {}),
    ...Object.keys(after.rowOrder ?? {}),
  ]);
  for (const sectionId of [...rowSections].sort()) {
    const id = sectionId as keyof typeof before.rowOrder;
    const left = before.rowOrder?.[id];
    const right = after.rowOrder?.[id];
    if (JSON.stringify(left ?? []) === JSON.stringify(right ?? [])) continue;
    changed.push({
      id: `row-order:${sectionId}`,
      label: `${shoppingSectionTitle(sectionId as Parameters<typeof shoppingSectionTitle>[0])} row order`,
      detail: `${rowOrderText(left)} → ${rowOrderText(right)}`,
      value: right ?? null,
    });
  }
  const groups = [
    { kind: "added" as const, count: added.length, items: added },
    { kind: "removed" as const, count: removed.length, items: removed },
    { kind: "changed" as const, count: changed.length, items: changed },
  ];
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return {
    id: "shoppingOrder",
    label: "Shop order",
    status: total > 0 ? "changed" : "same",
    groups,
    total,
  };
}

function readTripArchiveEntries(
  readRaw: (key: string) => string | null,
): ShoppingTripArchiveEntry[] | null {
  const read = readRawValue(readRaw, SHOPPING_TRIP_ARCHIVE_STORAGE_KEY);
  if (!read.ok) return null;
  return parseShoppingTripArchive(read.raw).entries;
}

function withShoppingTripArchivePreview(
  preview: BackupRestorePreview,
  before: ShoppingTripArchiveEntry[] | null,
  after: ShoppingTripArchiveEntry[] | undefined,
): BackupRestorePreview {
  if (!before || !after) return preview;
  if (JSON.stringify(before) === JSON.stringify(after)) return preview;
  const beforeById = new Map(before.map((entry) => [entry.id, entry]));
  const afterById = new Map(after.map((entry) => [entry.id, entry]));
  const added: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  const removed: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  const changed: Array<{ id: string; label: string; detail?: string; value: unknown }> = [];
  const entity = (entry: ShoppingTripArchiveEntry) => ({
    id: entry.id,
    label: shoppingTripSummaryLine({
      count: entry.count,
      totalQuantity: entry.totalQuantity,
      extrasRemoved: entry.clearedExtras,
      added: entry.added,
    }),
    detail: `Completed ${entry.completedAt}`,
    value: entry,
  });
  for (const entry of after) {
    const prior = beforeById.get(entry.id);
    if (!prior) added.push(entity(entry));
    else if (JSON.stringify(prior) !== JSON.stringify(entry)) changed.push(entity(entry));
  }
  for (const entry of before) {
    if (!afterById.has(entry.id)) removed.push(entity(entry));
  }
  const groups = [
    { kind: "added" as const, count: added.length, items: added },
    { kind: "removed" as const, count: removed.length, items: removed },
    { kind: "changed" as const, count: changed.length, items: changed },
  ].filter((group) => group.count > 0);
  const total = added.length + removed.length + changed.length;
  const section: BackupPreviewSection = {
    id: "shoppingTripArchive",
    label: "Shopping trip archive",
    status: "changed",
    groups,
    total,
  };
  const sections = [...preview.sections.filter((entry) => entry.id !== section.id), section];
  const totals = { ...preview.totals };
  for (const group of groups) totals[group.kind] += group.count;
  totals.total += total;
  return {
    sections,
    totals,
    changedSections: sections.filter((entry) => entry.total > 0).length,
  };
}

function withShoppingOrderPreview(
  preview: BackupRestorePreview,
  before: ShoppingOrderState | null,
  after: ShoppingOrderState | undefined,
  items: BackupPreviewLocal["items"],
): BackupRestorePreview {
  if (!before || !after) return preview;
  const section = buildShoppingOrderPreviewSection(before, after, items);
  if (section.total === 0) return preview;
  const sections = [...preview.sections.filter((entry) => entry.id !== "shoppingOrder"), section];
  const totals = { ...preview.totals };
  for (const group of section.groups) totals[group.kind] += group.count;
  totals.total += section.total;
  return {
    sections,
    totals,
    changedSections: sections.filter((entry) => entry.total > 0).length,
  };
}

/**
 * Reads the live local state in the same shape as a backup file. Preview
 * only uses this snapshot; it never writes storage.
 */
export function readKeptUndoPreviewLocal(app: KeptUndoPreviewAppData): BackupPreviewLocal {
  const storage = getBrowserUndoStorage();
  const read = (key: string): string | null => {
    if (!storage) return null;
    return storage.getItem(key);
  };
  const sections = readLocalBackupState(read, {
    pantry: {
      itemHistory: app.itemHistory,
      restockState: app.restockState,
      shoppingState: app.shoppingState,
      shoppingExtras: app.shoppingExtras,
    },
    reminderHistory: app.reminderHistory,
    reviewMoveLog: app.reviewLog,
  });
  return {
    items: app.items,
    reset: app.reset,
    sections,
  };
}

/** Live local snapshot and raw reader used by every kept preview builder. */
export function keptUndoPreviewRuntime(app: KeptUndoPreviewAppData): {
  local: BackupPreviewLocal;
  readRaw: (key: string) => string | null;
} {
  const storage = getBrowserUndoStorage();
  return {
    local: readKeptUndoPreviewLocal(app),
    readRaw: (key: string): string | null => {
      if (!storage) throw new Error("Undo storage is unavailable.");
      return storage.getItem(key);
    },
  };
}

/** Applies one kept copy to cloned data and returns the next state. */
function applyKeptUndoCopy(input: KeptUndoPreviewInput): KeptUndoApplyResult {
  const now = input.now ?? new Date();
  const { id, savedAt, local } = input;

  if (!isKeptUndoActive(savedAt, now)) return failure("expired");

  if (id === "restore") {
    const read = readRawValue(input.readRaw, RESTORE_UNDO_STORAGE_KEY);
    if (!read.ok) return failure("unavailable");
    if (read.raw === null) return failure("missing");
    const record = parseRestoreUndo(read.raw, now);
    if (!record) return failure("changed");
    if (record.savedAt !== savedAt) return failure("replaced");
    if (
      input.fingerprint !== undefined &&
      keptUndoContentFingerprint("restore", record) !== input.fingerprint
    ) {
      return failure("replaced");
    }
    return {
      ok: true,
      next: {
        items: cloneValue(record.snapshot.items),
        reset: cloneValue(record.snapshot.reset),
        sections: cloneValue(record.snapshot.sections),
      },
    };
  }

  if (id === "safety") {
    const read = readRawValue(input.readRaw, SAFETY_UNDO_STORAGE_KEY);
    if (!read.ok) return failure("unavailable");
    if (read.raw === null) return failure("missing");
    const record = parseSafetyUndo(read.raw, now);
    if (!record) return failure("changed");
    if (record.savedAt !== savedAt) return failure("replaced");
    if (
      input.fingerprint !== undefined &&
      keptUndoContentFingerprint("safety", record) !== input.fingerprint
    ) {
      return failure("replaced");
    }
    return {
      ok: true,
      next: {
        items: cloneValue(record.snapshot.items),
        reset: cloneValue(record.snapshot.reset),
        sections: cloneValue(record.snapshot.sections),
      },
      shoppingOrder: cloneValue(record.snapshot.shoppingOrder),
    };
  }

  if (id === "shoppingTrip") {
    const read = readRawValue(input.readRaw, SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
    if (!read.ok) return failure("unavailable");
    if (read.raw === null) return failure("missing");
    const record = parseShoppingTripSummary(read.raw, now);
    if (!record) return failure("changed");
    if (record.completedAt !== savedAt) return failure("replaced");
    if (
      input.fingerprint !== undefined &&
      keptUndoContentFingerprint("shoppingTrip", record) !== input.fingerprint
    ) {
      return failure("replaced");
    }
    const outcome = undoShoppingTrip(toPantryData(local), record.summary.undo);
    if (!outcome.restored) return failure("changed");
    return { ok: true, next: fromPantryData(local, outcome.data) };
  }

  const slot = keptUndoSlot(id);
  const read = readRawValue(input.readRaw, KEPT_UNDO_KEYS[id]);
  if (!read.ok) return failure("unavailable");
  if (read.raw === null) return failure("missing");
  const record = slot.store.parse(read.raw, now);
  if (!record) return failure("changed");
  if (slot.store.savedAt(record) !== savedAt) return failure("replaced");
  if (
    input.fingerprint !== undefined &&
    keptUndoContentFingerprint(id, record) !== input.fingerprint
  ) {
    return failure("replaced");
  }

  if (slot.kind === "action") {
    const payload = (record as KeptActionRecord<unknown>).payload;
    const weekPlanRead = readRawValue(input.readRaw, PANTRY_WEEK_PLAN_STORAGE_KEY);
    const weekPlan = weekPlanRead.ok
      ? parsePantryWeekPlan(weekPlanRead.raw)
      : emptyPantryWeekPlan();
    const orderRead = readRawValue(input.readRaw, SHOPPING_ORDER_STORAGE_KEY);
    const shoppingOrder = orderRead.ok
      ? parseShoppingOrder(orderRead.raw)
      : emptyShoppingOrder();
    const nextData = slot.apply(toPantryData(local, weekPlan, shoppingOrder), payload, now);
    if (!nextData) return failure("changed");
    return {
      ok: true,
      next: fromPantryData(local, nextData),
      ...(id === "shoppingOrder"
        ? { shoppingOrder: nextData.shoppingOrder ?? emptyShoppingOrder() }
        : {}),
    };
  }

  if (id === "shoppingTripArchive") {
    const liveArchive = readTripArchiveEntries(input.readRaw);
    if (!liveArchive) return failure("unavailable");
    let restoredTrips: ShoppingTripArchiveEntry[] | null = null;
    const applied = slot.apply(
      {
        getTripArchiveEntries: () => liveArchive,
        setTripArchiveEntries: (next) => {
          restoredTrips = next;
        },
      },
      record,
    );
    if (!applied || !restoredTrips) return failure("changed");
    return {
      ok: true,
      next: { items: local.items, reset: local.reset, sections: local.sections },
      tripArchive: restoredTrips,
    };
  }

  let itemHistory = cloneValue(local.sections.itemHistory);
  let reviewMoveLog = cloneValue(local.sections.reviewMoveLog);
  let reminderHistory = cloneValue(local.sections.reminderHistory);
  let focusHistory = cloneValue(local.sections.focusHistory);
  const applied = slot.apply(
    {
      getItemHistoryEntries: () => itemHistory,
      setItemHistoryEntries: (next) => { itemHistory = next; },
      getReviewEntries: () => reviewMoveLog,
      setReviewEntries: (next) => {
        reviewMoveLog = next;
      },
      getReminderEntries: () => reminderHistory,
      setReminderEntries: (next) => {
        reminderHistory = next;
      },
      getFocusEntries: () => focusHistory,
      setFocusEntries: (next) => {
        focusHistory = next;
      },
    },
    record,
  );
  if (!applied) return failure("changed");
  const nextSections: LocalBackupState = {
    ...local.sections,
    itemHistory,
    reviewMoveLog,
    reminderHistory,
    focusHistory,
  };
  return {
    ok: true,
    next: {
      items: local.items,
      reset: local.reset,
      sections: nextSections,
    },
  };
}

/**
 * Builds a read-only preview of what one kept Undo copy will restore, using
 * the same diff words as the backup restore preview. It reads storage and
 * simulates the Undo on cloned data; it never writes storage or changes app
 * state.
 */
export function buildKeptUndoPreview(input: KeptUndoPreviewInput): KeptUndoPreviewResult {
  const result = applyKeptUndoCopy(input);
  if (!result.ok) return result;
  let preview = buildLocalStatePreview(input.local, result.next);
  if (result.tripArchive) {
    preview = withShoppingTripArchivePreview(
      preview,
      readTripArchiveEntries(input.readRaw),
      result.tripArchive,
    );
  }
  if (result.shoppingOrder) {
    preview = withShoppingOrderPreview(
      preview,
      readShoppingOrderState(input.readRaw),
      result.shoppingOrder,
      input.local.items,
    );
  }
  return { ok: true, preview };
}

export interface KeptUndoBatchPreflightEntry extends KeptUndoBatchPreviewEntry {
  /** Slot wording for a copy that cannot restore because local data changed. */
  failureChanged?: string;
}

export interface KeptUndoBatchPreflightDropped {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  label: string;
  reason: KeptUndoFailureReason;
  /** Plain reason shown to the user, including the slot wording when data changed. */
  description: string;
}

export interface KeptUndoBatchPreflightInput {
  /** Copies to check, newest first. Skipped copies stay out of this list. */
  entries: readonly KeptUndoBatchPreflightEntry[];
  local: BackupPreviewLocal;
  readRaw: (key: string) => string | null;
  now?: Date;
}

export interface KeptUndoBatchPreflightResult {
  /** Copies that can restore now, in the order they will run. */
  ready: KeptUndoBatchPreflightEntry[];
  /** Every copy that cannot restore, with its own plain reason. */
  dropped: KeptUndoBatchPreflightDropped[];
  /** Diff of the ready copies applied newest first on cloned data. */
  preview: BackupRestorePreview;
  restoredCount: number;
}

/**
 * Checks every copy in a batch against live storage and local data just before
 * a write. Copies that cannot restore are dropped with their own plain reason;
 * later copies still run on the state the ready copies produce. Nothing is
 * written and storage is not changed.
 */
export function preflightKeptUndoBatch(
  input: KeptUndoBatchPreflightInput,
): KeptUndoBatchPreflightResult {
  const now = input.now ?? new Date();
  let current = input.local;
  const orderBefore = readShoppingOrderState(input.readRaw);
  let orderAfter: ShoppingOrderState | undefined;
  const archiveBefore = readTripArchiveEntries(input.readRaw);
  let archiveAfter: ShoppingTripArchiveEntry[] | undefined;
  const ready: KeptUndoBatchPreflightEntry[] = [];
  const dropped: KeptUndoBatchPreflightDropped[] = [];

  for (const entry of input.entries) {
    const result = applyKeptUndoCopy({
      id: entry.id,
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      local: current,
      readRaw: input.readRaw,
      now,
    });
    if (!result.ok) {
      const label = entry.label ?? entry.id;
      dropped.push({
        id: entry.id,
        savedAt: entry.savedAt,
        label,
        reason: result.reason,
        description: keptUndoFailureDescription(result.reason, {
          failureChanged: entry.failureChanged ?? "This kept copy could not restore.",
        }),
      });
      continue;
    }
    current = result.next;
    if (result.shoppingOrder) orderAfter = result.shoppingOrder;
    if (result.tripArchive) archiveAfter = result.tripArchive;
    ready.push(entry);
  }

  return {
    ready,
    dropped,
    preview: withShoppingOrderPreview(
      withShoppingTripArchivePreview(
        buildLocalStatePreview(input.local, current),
        archiveBefore,
        archiveAfter,
      ),
      orderBefore,
      orderAfter,
      input.local.items,
    ),
    restoredCount: ready.length,
  };
}

/**
 * Builds one combined read-only preview for a batch. Copies run newest first
 * on cloned data, just like Undo all and Continue. A copy that cannot restore
 * stops the simulation and is returned as `stopped`. Skipped copies are named
 * but not applied.
 */
export function buildKeptUndoBatchPreview(
  input: KeptUndoBatchPreviewInput,
): KeptUndoBatchPreviewResult {
  const now = input.now ?? new Date();
  let current = input.local;
  const orderBefore = readShoppingOrderState(input.readRaw);
  let orderAfter: ShoppingOrderState | undefined;
  const archiveBefore = readTripArchiveEntries(input.readRaw);
  let archiveAfter: ShoppingTripArchiveEntry[] | undefined;
  let restoredCount = 0;
  let stopped: KeptUndoBatchPreviewStopped | undefined;

  for (const entry of input.entries) {
    const result = applyKeptUndoCopy({
      id: entry.id,
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      local: current,
      readRaw: input.readRaw,
      now,
    });
    if (!result.ok) {
      stopped = {
        id: entry.id,
        label: entry.label ?? entry.id,
        reason: result.reason,
      };
      break;
    }
    current = result.next;
    if (result.shoppingOrder) orderAfter = result.shoppingOrder;
    if (result.tripArchive) archiveAfter = result.tripArchive;
    restoredCount += 1;
  }

  const skipped = Array.from(
    new Set((input.skipped ?? []).map((label) => label.trim()).filter(Boolean)),
  );

  return {
    preview: withShoppingOrderPreview(
      withShoppingTripArchivePreview(
        buildLocalStatePreview(input.local, current),
        archiveBefore,
        archiveAfter,
      ),
      orderBefore,
      orderAfter,
      input.local.items,
    ),
    restoredCount,
    skipped,
    ...(stopped ? { stopped } : {}),
  };
}
