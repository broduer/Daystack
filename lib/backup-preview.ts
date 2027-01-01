import {
  BACKUP_SECTION_IDS,
  BACKUP_SECTION_LABELS,
  backupSectionSummaries,
  resolveBackupRestore,
  type BackupSectionId,
  type LocalBackupState,
  type RestoreChoices,
  type RestoreStatus,
} from "./backup-restore";
import { deepEqual } from "./deep-equal";
import { REMINDER_LABELS } from "./ics";
import type { ItemHistoryKind } from "./item-history";
import { reminderOutcomeText } from "./reminder-history";
import type { ShoppingRowMemory } from "./shopping";
import type { ParsedBackup, ResetState } from "./storage";
import type { Item } from "./types";
import { SUNDAY_RESET_STEPS } from "./week";
import { weekPlanDayServings, type PantryWeekPlan } from "./pantry-week-plan";
import {
  shoppingSectionTitle,
  type ShoppingOrderState,
  type ShoppingSectionId,
} from "./shopping-order";

export type BackupChangeKind = "added" | "removed" | "changed";
export type BackupPreviewSectionId =
  | "cards"
  | "reset"
  | "shoppingOrder"
  | "shoppingTripArchive"
  | BackupSectionId;
export type BackupPreviewSectionStatus = "changed" | "same" | "kept" | "absent";

export interface BackupPreviewItem {
  id: string;
  label: string;
  detail?: string;
}

export interface BackupPreviewGroup {
  kind: BackupChangeKind;
  count: number;
  items: BackupPreviewItem[];
}

export interface BackupPreviewSection {
  id: BackupPreviewSectionId;
  label: string;
  status: BackupPreviewSectionStatus;
  groups: BackupPreviewGroup[];
  total: number;
}

export interface BackupPreviewTotals {
  added: number;
  removed: number;
  changed: number;
  total: number;
}

export interface BackupRestorePreview {
  sections: BackupPreviewSection[];
  totals: BackupPreviewTotals;
  /** Number of sections that have at least one added, removed, or changed item. */
  changedSections: number;
}

export interface BackupPreviewLocal {
  items: Item[];
  reset: ResetState;
  sections: LocalBackupState;
}

interface PreviewEntity {
  id: string;
  label: string;
  detail?: string;
  value: unknown;
}

interface PreviewDiff {
  added: PreviewEntity[];
  removed: PreviewEntity[];
  changed: PreviewEntity[];
}

const HISTORY_KIND_LABELS: Record<ItemHistoryKind, string> = {
  restock: "Restocked",
  "stock-edit": "Stock edited",
  used: "Used",
  "expiry-change": "Expiry changed",
  added: "Added",
  deleted: "Deleted",
};

const ITEM_FIELD_LABELS: Record<string, string> = {
  title: "title",
  category: "category",
  nextAction: "next step",
  dueAt: "due date",
  dueTime: "due time",
  expiresAt: "expiry date",
  amount: "amount",
  effortMins: "effort",
  locationHint: "place",
  repeatCycle: "repeat",
  quantity: "quantity",
  status: "status",
  snoozedUntil: "snooze",
  completedAt: "completed",
  lastDoneAt: "last done",
  source: "source",
  confidence: "confidence",
  createdAt: "created date",
  unit: "unit",
  lowStockThreshold: "low stock",
  estimatedValue: "value",
  firstStepOf: "first step",
  repeatPaused: "repeat paused",
  repeatPausedBy: "repeat paused by",
  repeatPausedUntil: "repeat paused until",
};

const RESET_STEP_LABELS = new Map(SUNDAY_RESET_STEPS.map((step) => [step.id, step.label]));

function previewItem(entity: PreviewEntity): BackupPreviewItem {
  return entity.detail
    ? { id: entity.id, label: entity.label, detail: entity.detail }
    : { id: entity.id, label: entity.label };
}

function diffEntities(local: PreviewEntity[], backup: PreviewEntity[]): PreviewDiff {
  const localById = new Map(local.map((entity) => [entity.id, entity]));
  const backupById = new Map(backup.map((entity) => [entity.id, entity]));
  const added = backup.filter((entity) => !localById.has(entity.id));
  const removed = local.filter((entity) => !backupById.has(entity.id));
  const changed = backup.filter((entity) => {
    const before = localById.get(entity.id);
    return before !== undefined && !deepEqual(before.value, entity.value);
  });
  return { added, removed, changed };
}

function makeSection(
  id: BackupPreviewSectionId,
  label: string,
  status: BackupPreviewSectionStatus,
  diff: PreviewDiff,
): BackupPreviewSection {
  const groups: BackupPreviewGroup[] = [
    { kind: "added", count: diff.added.length, items: diff.added.map(previewItem) },
    { kind: "removed", count: diff.removed.length, items: diff.removed.map(previewItem) },
    { kind: "changed", count: diff.changed.length, items: diff.changed.map(previewItem) },
  ];
  const total = diff.added.length + diff.removed.length + diff.changed.length;
  return {
    id,
    label,
    status: total > 0 ? "changed" : status === "changed" ? "same" : status,
    groups,
    total,
  };
}

function emptyDiff(): PreviewDiff {
  return { added: [], removed: [], changed: [] };
}

function itemEntity(item: Item): PreviewEntity {
  const detail = [item.category, item.status].filter(Boolean).join(" · ");
  return {
    id: item.id,
    label: item.title || "Untitled card",
    detail: detail || undefined,
    value: item,
  };
}

function changedCardFields(before: Item, after: Item): string[] {
  const beforeRecord = before as unknown as Record<string, unknown>;
  const afterRecord = after as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)]);
  const changed: string[] = [];
  for (const key of keys) {
    const left = beforeRecord[key];
    const right = afterRecord[key];
    if (left == null && right == null) continue;
    if (deepEqual(left, right)) continue;
    changed.push(ITEM_FIELD_LABELS[key] ?? key);
  }
  return changed.sort();
}

function cardFieldDetail(fields: string[]): string {
  const shown = fields.slice(0, 4).join(", ");
  if (fields.length > 4) return `Changed ${shown}, and ${fields.length - 4} more`;
  return `Changed ${shown}`;
}

function previewCards(local: Item[], backup: Item[]): BackupPreviewSection {
  const localById = new Map(local.map((item) => [item.id, item]));
  const backupById = new Map(backup.map((item) => [item.id, item]));
  const added = backup.filter((item) => !localById.has(item.id)).map(itemEntity);
  const removed = local.filter((item) => !backupById.has(item.id)).map(itemEntity);
  const changed: PreviewEntity[] = [];
  for (const item of backup) {
    const before = localById.get(item.id);
    if (!before) continue;
    const fields = changedCardFields(before, item);
    if (fields.length === 0) continue;
    changed.push({
      id: item.id,
      label: item.title || "Untitled card",
      detail: cardFieldDetail(fields),
      value: item,
    });
  }
  return makeSection("cards", "Cards", "changed", { added, removed, changed });
}

function resetStepLabel(stepId: string): string {
  return RESET_STEP_LABELS.get(stepId) ?? stepId;
}

function previewReset(local: ResetState, backup: ResetState): BackupPreviewSection {
  const localSteps = new Set(local.done);
  const backupSteps = new Set(backup.done);
  const added: PreviewEntity[] = backup.done
    .filter((stepId) => !localSteps.has(stepId))
    .map((stepId) => ({ id: stepId, label: resetStepLabel(stepId), value: stepId }));
  const removed: PreviewEntity[] = local.done
    .filter((stepId) => !backupSteps.has(stepId))
    .map((stepId) => ({ id: stepId, label: resetStepLabel(stepId), value: stepId }));
  const changed: PreviewEntity[] = [];
  if (local.weekKey !== backup.weekKey) {
    changed.push({
      id: "week",
      label: "Reset week",
      detail: `${local.weekKey} → ${backup.weekKey}`,
      value: backup.weekKey,
    });
  }
  return makeSection("reset", "Sunday Reset checklist", "changed", { added, removed, changed });
}

function shoppingRowDetail(row: ShoppingRowMemory): string {
  const marks: string[] = [];
  if (row.gotAt) marks.push("Got it");
  if (row.notFoundAt) marks.push("Not found");
  if (row.laterUntil) marks.push("Next week");
  if (row.pantryAddedAt) marks.push("Added to Pantry");
  if (row.pantryOfferDismissedAt) marks.push("Offer dismissed");
  const amount = `${row.quantity}`;
  return marks.length > 0 ? `${marks.join(" · ")} · ${amount}` : amount;
}

function sectionEntities(
  id: BackupSectionId,
  value: LocalBackupState[BackupSectionId],
  itemTitles: Map<string, string>,
): PreviewEntity[] {
  switch (id) {
    case "shoppingTripArchive":
      return ((value as LocalBackupState["shoppingTripArchive"])?.entries ?? []).map((entry) => ({
        id: entry.id,
        label: `Shopping trip ${entry.completedAt.slice(0, 10)}`,
        detail: `${entry.count} ${entry.count === 1 ? "row" : "rows"}`,
        value: entry,
      }));
    case "weekDigestArchive":
      return ((value as LocalBackupState["weekDigestArchive"])?.entries ?? []).map((entry) => ({
        id: entry.id,
        label: entry.digest.rangeLabel,
        detail: `Saved ${entry.digest.madeLabel}`,
        value: entry,
      }));
    case "focusHistory":
      return (value as LocalBackupState["focusHistory"]).map((entry) => ({
        id: entry.id,
        label: entry.itemTitle || "Untitled card",
        detail: `${entry.minutes} min`,
        value: entry,
      }));
    case "savedSearches":
      return (value as LocalBackupState["savedSearches"]).map((entry) => ({
        id: entry.id,
        label: entry.name,
        detail: entry.query || undefined,
        value: entry,
      }));
    case "itemHistory":
      return (value as LocalBackupState["itemHistory"]).map((entry) => ({
        id: entry.id,
        label: entry.itemTitle,
        detail: HISTORY_KIND_LABELS[entry.kind],
        value: entry,
      }));
    case "reminderHistory":
      return (value as LocalBackupState["reminderHistory"]).map((entry) => ({
        id: entry.id,
        label: entry.itemTitle,
        detail: reminderOutcomeText(entry),
        value: entry,
      }));
    case "restockState": {
      const state = value as LocalBackupState["restockState"];
      const purchases: PreviewEntity[] = state.purchases.map((purchase) => ({
        id: `purchase:${purchase.id}`,
        label: purchase.title,
        detail: `Bought ${purchase.quantity}${purchase.unit ? ` ${purchase.unit}` : ""}`,
        value: purchase,
      }));
      const hidden: PreviewEntity[] = Object.entries(state.hiddenUntil).map(([itemId, until]) => ({
        id: `hidden:${itemId}`,
        label: itemTitles.get(itemId) ?? itemId,
        detail: "Hidden restock card",
        value: until,
      }));
      return [...purchases, ...hidden];
    }
    case "shoppingState": {
      const state = value as LocalBackupState["shoppingState"];
      return Object.entries(state.rows).map(([itemId, row]) => ({
        id: itemId,
        label: itemTitles.get(itemId) ?? itemId,
        detail: shoppingRowDetail(row),
        value: row,
      }));
    }
    case "shoppingExtras":
      return (value as LocalBackupState["shoppingExtras"]).extras.map((extra) => ({
        id: extra.id,
        label: extra.title,
        detail: `${extra.quantity}${extra.unit ? ` ${extra.unit}` : ""}`,
        value: extra,
      }));
    case "reviewMoveLog":
      return (value as LocalBackupState["reviewMoveLog"]).map((entry) => ({
        id: entry.id,
        label: entry.itemTitle,
        detail: `${entry.fromDate} → ${entry.toDate}`,
        value: entry,
      }));
    case "focusGoalMinutes":
      return [];
    case "heatmapRange":
      return [];
    case "calendarReminderMinutes":
      return [];
    case "weekPlan": {
      const plan = value as PantryWeekPlan;
      const entities: PreviewEntity[] = [];
      const addDays = (prefix: string, source: PantryWeekPlan) => {
        for (const [dayKey, ids] of Object.entries(source.days)) {
          const servings = weekPlanDayServings(source, dayKey);
          entities.push({
            id: `${prefix}${dayKey}`,
            label: dayKey,
            detail: `${prefix ? "Next week · " : ""}${ids.length} ${ids.length === 1 ? "row" : "rows"} · ${servings} ${servings === 1 ? "serving" : "servings"}`,
            value: { ids, servings },
          });
        }
      };
      addDays("", plan);
      if (plan.nextWeek) addDays("next:", { ...plan.nextWeek, version: 1 });
      if (plan.cookedLog?.length) {
        const rows = plan.cookedLog.reduce((total, entry) => total + entry.rows, 0);
        entities.push({
          id: "cooked-log",
          label: "Cooked count",
          detail: `${rows} cooked ${rows === 1 ? "row" : "rows"}`,
          value: plan.cookedLog,
        });
      }
      return entities;
    }
    case "shoppingOrder": {
      const order = value as ShoppingOrderState;
      const entities: PreviewEntity[] = [];
      const sectionNames = order.sections.map(shoppingSectionTitle);
      entities.push({
        id: "order",
        label: "Sections and order",
        detail: `${order.enabled ? "On" : "Off"} · ${sectionNames.slice(0, 4).join(" · ")}${
          sectionNames.length > 4 ? " …" : ""
        }`,
        value: { enabled: order.enabled, sections: order.sections },
      });
      for (const [key, section] of Object.entries(order.assignments)) {
        entities.push({
          id: `section:${key}`,
          label: itemTitles.get(key) ?? key,
          detail: shoppingSectionTitle(section),
          value: section,
        });
      }
      for (const [sectionId, keys] of Object.entries(order.rowOrder ?? {})) {
        if (!keys || keys.length === 0) continue;
        entities.push({
          id: `row-order:${sectionId}`,
          label: `${shoppingSectionTitle(sectionId as ShoppingSectionId)} row order`,
          detail: keys.map((key) => itemTitles.get(key) ?? key).join(" → "),
          value: keys,
        });
      }
      return entities;
    }
  }
}

function settingChange(
  id: string,
  label: string,
  before: unknown,
  after: unknown,
  beforeDetail: string,
  afterDetail: string,
): PreviewDiff {
  if (deepEqual(before, after)) return emptyDiff();
  return {
    added: [],
    removed: [],
    changed: [
      {
        id,
        label,
        detail: `${beforeDetail} → ${afterDetail}`,
        value: after,
      },
    ],
  };
}

function previewSection(
  id: BackupSectionId,
  label: string,
  local: LocalBackupState,
  next: LocalBackupState,
  status: RestoreStatus,
  itemTitles: Map<string, string>,
): BackupPreviewSection {
  if (status === "kept" || status === "absent") {
    return makeSection(id, label, status, emptyDiff());
  }
  let diff: PreviewDiff;
  if (id === "focusGoalMinutes") {
    const before = local.focusGoalMinutes;
    const after = next.focusGoalMinutes;
    diff = settingChange(
      "focus-goal",
      "Daily focus goal",
      before,
      after,
      `${before} min`,
      `${after} min`,
    );
  } else if (id === "heatmapRange") {
    const before = local.heatmapRange;
    const after = next.heatmapRange;
    diff = settingChange(
      "heatmap-range",
      "Heatmap range",
      before,
      after,
      `${before} days`,
      `${after} days`,
    );
  } else if (id === "calendarReminderMinutes") {
    const before = local.calendarReminderMinutes;
    const after = next.calendarReminderMinutes;
    diff = settingChange(
      "calendar-reminder",
      "Calendar reminder",
      before,
      after,
      REMINDER_LABELS[before] ?? "No reminder",
      REMINDER_LABELS[after] ?? "No reminder",
    );
  } else {
    diff = diffEntities(
      sectionEntities(id, local[id], itemTitles),
      sectionEntities(id, next[id], itemTitles),
    );
  }
  return makeSection(id, label, "changed", diff);
}

function finishPreview(sections: BackupPreviewSection[]): BackupRestorePreview {
  const totals: BackupPreviewTotals = { added: 0, removed: 0, changed: 0, total: 0 };
  for (const section of sections) {
    for (const group of section.groups) {
      if (group.kind === "added") totals.added += group.count;
      else if (group.kind === "removed") totals.removed += group.count;
      else totals.changed += group.count;
    }
  }
  totals.total = totals.added + totals.removed + totals.changed;

  return {
    sections,
    totals,
    changedSections: sections.filter((section) => section.total > 0).length,
  };
}

function itemTitlesFor(local: Item[], next: Item[]): Map<string, string> {
  const itemTitles = new Map<string, string>();
  for (const item of local) itemTitles.set(item.id, item.title);
  for (const item of next) itemTitles.set(item.id, item.title);
  return itemTitles;
}

/**
 * Builds a read-only preview of what a backup restore will change. It compares
 * local cards, reset checklist, and sections against the resolved restore plan
 * for the given Replace or Keep choices. It never writes storage or changes
 * local data.
 */
export function buildBackupRestorePreview(
  parsed: ParsedBackup,
  local: BackupPreviewLocal,
  choices: RestoreChoices = {},
): BackupRestorePreview {
  const plan = resolveBackupRestore(parsed, local.sections, choices);
  const labels = new Map(backupSectionSummaries(parsed).map((summary) => [summary.id, summary.label]));
  const itemTitles = itemTitlesFor(local.items, parsed.items);

  return finishPreview([
    previewCards(local.items, parsed.items),
    previewReset(local.reset, parsed.reset),
    ...BACKUP_SECTION_IDS.map((id) =>
      previewSection(
        id,
        labels.get(id) ?? id,
        local.sections,
        plan.sections,
        plan.statuses[id],
        itemTitles,
      ),
    ),
  ]);
}

/**
 * Builds the same read-only section preview between current local data and a
 * full next state, such as the state one kept Undo copy will restore.
 */
export function buildLocalStatePreview(
  local: BackupPreviewLocal,
  next: BackupPreviewLocal,
): BackupRestorePreview {
  const itemTitles = itemTitlesFor(local.items, next.items);
  return finishPreview([
    previewCards(local.items, next.items),
    previewReset(local.reset, next.reset),
    ...BACKUP_SECTION_IDS.map((id) =>
      previewSection(
        id,
        BACKUP_SECTION_LABELS[id],
        local.sections,
        next.sections,
        (id === "weekDigestArchive" && next.sections.weekDigestArchive === undefined) ||
        (id === "shoppingTripArchive" && next.sections.shoppingTripArchive === undefined) ? "absent" : "replaced",
        itemTitles,
      ),
    ),
  ]);
}
