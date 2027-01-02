import type { BackupPreviewLocal } from "./backup-preview";
import { BACKUP_SECTION_IDS, BACKUP_SECTION_LABELS, type BackupSectionId, type RestoreChoices } from "./backup-restore";
import { LIST_SPECS, isReadableRow, listFileText } from "./damaged-data";
import { deepEqual } from "./deep-equal";
import { DEFAULT_FOCUS_GOAL_MINS } from "./focus-goal";
import { DEFAULT_FOCUS_HEATMAP_RANGE } from "./focus-heatmap";
import { emptyParsedBackup, planOriginalFileRestore, scanRows, type OriginalFileRows } from "./original-data-file";
import { emptyRestockState } from "./pantry";
import { emptyPantryWeekPlan } from "./pantry-week-plan";
import { emptyShoppingState } from "./shopping";
import { emptyShoppingOrder } from "./shopping-order";
import { parseBackup, parsePersistedItem, type ParsedBackup } from "./storage";
import type { Item } from "./types";

export type RecoveredSectionId = BackupSectionId | "cards";

/** Lists come back row by row. Everything else is read as a whole or not at all. */
export type RecoveredSection =
  | { id: RecoveredSectionId; kind: "rows"; rows: OriginalFileRows; count: number; broken: number; cutOff: boolean }
  | { id: BackupSectionId; kind: "whole"; value: ParsedBackup };

export interface RecoveredBackup {
  sections: RecoveredSection[];
  /** Sections that are in the file, but with nothing readable. */
  unreadable: RecoveredSectionId[];
  /** Sections the file does not have, usually because it was cut off. */
  absent: RecoveredSectionId[];
}

const FIELD_IDS: Record<string, RecoveredSectionId> = { items: "cards", ...Object.fromEntries(BACKUP_SECTION_IDS.map((id) => [id, id])) };
const FIELDS = Object.keys(FIELD_IDS);
/** Lists that sit inside an object in a backup file. */
const INNER_FIELDS: Partial<Record<RecoveredSectionId, string>> = { shoppingExtras: "extras", shoppingTripArchive: "entries", weekDigestArchive: "entries" };

// Text inside a saved string has escaped quotes, so these never match what a person typed.
const TOP_LEVEL_KEY = /(?<=\n) {2}"([A-Za-z]+)"[ ]*:[ ]*/g;
const ANY_KEY = new RegExp(`(?<!\\\\)"(${FIELDS.join("|")})"\\s*:\\s*`, "g");

const MAX_SECTION_COPIES = 5;

/** The text of each section, each ending where the next begins, so damage cannot spread. */
function splitSections(text: string): Map<string, string[]> {
  // Exports put each section on its own line with two spaces. That also tells
  // a section from a field with the same name inside a saved digest.
  let keys = [...text.matchAll(TOP_LEVEL_KEY)];
  const laidOut = keys.some((match) => Object.hasOwn(FIELD_IDS, match[1]!));
  if (!laidOut) keys = [...text.matchAll(ANY_KEY)];
  const slices = new Map<string, string[]>();
  keys.forEach((match, index) => {
    const field = match[1]!;
    if (!Object.hasOwn(FIELD_IDS, field) && field !== "unreadableSections") return;
    const found = slices.get(field) ?? [];
    // Real files repeat a name a few times at most. More would make reading a crafted file take minutes.
    if (found.length >= MAX_SECTION_COPIES) return;
    found.push(text.slice(match.index + match[0].length, laidOut ? keys[index + 1]?.index : undefined));
    slices.set(field, found);
  });
  return slices;
}

function parseRow(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Rows of a list, and how many more were there but broken. */
function readRows(slice: string, innerField: string | undefined): { rows: unknown[]; broken: number; cutOff: boolean } | null {
  let list = slice;
  if (innerField) {
    const inner = new RegExp(`(?<!\\\\)"${innerField}"\\s*:\\s*`).exec(slice);
    if (!inner) return null;
    list = slice.slice(inner.index + inner[0].length);
  }
  if (!list.startsWith("[")) return null;
  const firstRow = /^\[\s*\n( +)\{/.exec(list);
  if (!firstRow) {
    const rows = scanRows(list)?.rows ?? [];
    return { rows, broken: 0, cutOff: !/\]/.test(list) };
  }
  // Each row starts and ends at the same indent, and strings cannot hold a
  // line break, so one broken row never hides the next.
  const indent = firstRow[1]!;
  const end = list.indexOf(`\n${indent.slice(2)}]`);
  const body = end === -1 ? list : list.slice(0, end);
  const starts = body.split(`\n${indent}{`).length - 1;
  const rows: unknown[] = [];
  const open = `\n${indent}{`;
  const close = `\n${indent}}`;
  // Plain searches read the text once, also when rows never close.
  for (let start = body.indexOf(open); start !== -1;) {
    const stop = body.indexOf(close, start + open.length);
    if (stop === -1) break;
    const row = parseRow(body.slice(start + 1 + indent.length, stop + close.length));
    if (row !== undefined) rows.push(row);
    start = body.indexOf(open, stop + close.length);
  }
  return { rows, broken: Math.max(0, starts - rows.length), cutOff: end === -1 };
}

function readRowsSection(id: RecoveredSectionId, slice: string): RecoveredSection | "empty" | null {
  const found = readRows(slice, INNER_FIELDS[id]);
  if (!found) return null;
  const { rows, cutOff } = found;
  let result: OriginalFileRows;
  let count: number;
  if (id === "cards") {
    const byId = new Map<string, Item>();
    let bad = 0;
    for (const row of rows) {
      const item = parsePersistedItem(row);
      if (!item) bad += 1;
      else if (!byId.has(item.id)) byId.set(item.id, item);
    }
    count = byId.size;
    found.broken += bad;
    result = { id: "cards", items: [...byId.values()] };
  } else {
    const spec = LIST_SPECS.find((entry) => entry.id === id)!;
    const good = rows.filter((row) => isReadableRow(spec, row));
    const rowIds = [...new Set(good.map((row) => (row as { id: string }).id))];
    count = rowIds.length;
    found.broken += rows.length - good.length;
    result = { id: spec.id, text: listFileText(spec, good), rowIds };
  }
  if (count === 0) return found.broken > 0 || cutOff ? null : "empty";
  return { id, kind: "rows", rows: result, count, broken: found.broken, cutOff };
}

/** The value at the start of the text, without what follows it. */
function leadingValue(slice: string): unknown {
  const simple = /^-?\d+(?:\.\d+)?(?=\s*[,}\n])/.exec(slice);
  if (simple) return Number(simple[0]);
  if (!slice.startsWith("{")) return undefined;
  const whole = parseRow(slice.trimEnd().replace(/,$/, ""));
  if (whole !== undefined) return whole;
  let depth = 0;
  let inString = false;
  for (let index = 0; index < slice.length; index += 1) {
    const char = slice[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === "\"") inString = false;
    } else if (char === "\"") inString = true;
    else if (char === "{" || char === "[") depth += 1;
    else if ((char === "}" || char === "]") && (depth -= 1) === 0) return parseRow(slice.slice(0, index + 1));
  }
  return undefined;
}

function readWholeSection(id: BackupSectionId, slice: string, now: Date): RecoveredSection | null {
  const value = leadingValue(slice);
  if (value === undefined) return null;
  // The oldest backup version accepts any one section, so every normal check still runs.
  const parsed = parseBackup(JSON.stringify({ version: 1, items: [], [id]: value }), now);
  return parsed && parsed[id] !== null ? { id, kind: "whole", value: parsed } : null;
}

const LIST_IDS: ReadonlySet<RecoveredSectionId> = new Set<RecoveredSectionId>(["cards", ...LIST_SPECS.map((spec) => spec.id)]);

/**
 * Reads each section of a backup that does not load as a whole. Returns null
 * for text that is not a Daystack backup.
 */
export function readBrokenBackup(text: string, now: Date = new Date()): RecoveredBackup | null {
  let source = text.replace(/\r\n/g, "\n");
  const value = parseRow(source);
  // Valid text with a bad value: give it the normal layout, so both cases use one path.
  if (typeof value === "object" && value !== null && !Array.isArray(value)) source = JSON.stringify(value, null, 2);
  const slices = splitSections(source);
  const isBackup = /(?<!\\)"exportedAt"\s*:/.test(source) || BACKUP_SECTION_IDS.some((id) => source.includes(`\n  "${id}":`));
  if (!isBackup) return null;
  const placeholders = new Set((slices.get("unreadableSections")?.[0]?.split("]")[0]?.match(/"[A-Za-z]+"/g) ?? []).map((name) => name.slice(1, -1)));
  const result: RecoveredBackup = { sections: [], unreadable: [], absent: [] };
  for (const field of FIELDS) {
    const id = FIELD_IDS[field]!;
    const candidates = slices.get(field) ?? [];
    if (candidates.length === 0 || placeholders.has(id)) {
      result.absent.push(id);
      continue;
    }
    let empty = false;
    let section: RecoveredSection | null = null;
    for (const slice of candidates) {
      const read = LIST_IDS.has(id) ? readRowsSection(id, slice) : readWholeSection(id as BackupSectionId, slice, now);
      if (read === "empty") empty = true;
      else if (read) {
        section = read;
        break;
      }
    }
    if (section) result.sections.push(section);
    else if (!empty) result.unreadable.push(id);
  }
  return result.sections.length > 0 || result.unreadable.length > 0 ? result : null;
}

export function recoveredSectionLabel(id: RecoveredSectionId): string {
  return id === "cards" ? "Cards" : BACKUP_SECTION_LABELS[id];
}

const WHOLE_DEFAULTS: Partial<Record<BackupSectionId, () => unknown>> = {
  restockState: emptyRestockState,
  shoppingState: emptyShoppingState,
  weekPlan: emptyPantryWeekPlan,
  shoppingOrder: emptyShoppingOrder,
  focusGoalMinutes: () => DEFAULT_FOCUS_GOAL_MINS,
  heatmapRange: () => DEFAULT_FOCUS_HEATMAP_RANGE,
  calendarReminderMinutes: () => 0,
};

export interface RecoveredSectionPlan {
  section: RecoveredSection;
  /** Rows that would be added; for a whole section, 1 when it differs from this device. */
  changes: number;
  text: string;
  /** True when using it replaces something the person already has on this device. */
  replaces: boolean;
}

function plural(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`;
}

export function planRecoveredSection(section: RecoveredSection, local: BackupPreviewLocal): RecoveredSectionPlan {
  if (section.kind === "whole") {
    const device = local.sections[section.id];
    const same = deepEqual(device, section.value[section.id]);
    const replaces = !same && !deepEqual(device, WHOLE_DEFAULTS[section.id]?.());
    return { section, replaces, changes: same ? 0 : 1, text: same ? "Same as on this device." : replaces ? "Replaces what is on this device." : "Ready to restore." };
  }
  const { added, already, noRoom } = planOriginalFileRestore(section.rows, local);
  const text = [
    `${plural(section.count, "row")} found.`,
    added > 0 ? `${added} can be added.` : "",
    already > 0 ? `${already} already here.` : "",
    noRoom > 0 ? `${noRoom} ${noRoom === 1 ? "does" : "do"} not fit.` : "",
    section.broken > 0 ? `${plural(section.broken, "row")} could not be read.` : "",
    section.cutOff ? "The file stops here, so rows may be missing." : "",
  ].filter(Boolean).join(" ");
  return { section, replaces: false, changes: added, text };
}

/** Adding rows is safe, so it starts on. Replacing something the person has starts off. */
export function defaultRecoveredChoices(plans: readonly RecoveredSectionPlan[]): Set<RecoveredSectionId> {
  return new Set(plans.filter((plan) => plan.changes > 0 && !plan.replaces).map((plan) => plan.section.id));
}

/** The chosen sections in the shape the restore dialog uses. Everything else stays as it is. */
export function buildRecoveredRestore(
  recovered: RecoveredBackup,
  chosen: ReadonlySet<RecoveredSectionId>,
  local: BackupPreviewLocal,
): { parsed: ParsedBackup; choices: RestoreChoices } {
  let parsed = emptyParsedBackup(local.items, local.reset);
  const choices: RestoreChoices = {};
  for (const section of recovered.sections) {
    if (!chosen.has(section.id)) continue;
    if (section.id === "cards") {
      if (section.kind === "rows") parsed = { ...parsed, items: planOriginalFileRestore(section.rows, local).parsed.items };
      continue;
    }
    const source = section.kind === "rows" ? planOriginalFileRestore(section.rows, local).parsed : section.value;
    parsed = { ...parsed, [section.id]: source[section.id] };
    choices[section.id] = "replace";
  }
  return { parsed, choices };
}
