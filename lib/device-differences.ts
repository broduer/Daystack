import { formatDueTime, formatMoney, parseIso } from "./dates";
import { REPEAT_LABELS, type Item } from "./types";

export interface DeviceDifference {
  id: string;
  here: Item;
  there: Item;
  /** Only the details that differ. */
  details: { label: string; here: string; there: string }[];
}

const NONE = "None";
const date = (value: string | null | undefined) => {
  const at = parseIso(value);
  return at ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(at) : NONE;
};
const text = (value: string | null | undefined) => value?.trim() || NONE;
const amount = (value: number | null | undefined) => (value == null ? NONE : formatMoney(value));

function status(item: Item, now: Date): string {
  if (item.status === "done") return "Done";
  const until = item.status === "snoozed" ? parseIso(item.snoozedUntil) : null;
  // A snooze that is over is an open card.
  return until && until > now ? `Snoozed until ${date(item.snoozedUntil)}` : "Open";
}

const DETAILS: [string, (item: Item, now: Date) => string][] = [
  ["Name", (item) => text(item.title)],
  ["Status", status],
  ["Type", (item) => item.category],
  ["Next step", (item) => text(item.nextAction)],
  ["Due", (item) => date(item.dueAt)],
  ["Due time", (item) => formatDueTime(item.dueTime) ?? NONE],
  ["Expires", (item) => date(item.expiresAt)],
  ["Amount", (item) => amount(item.amount)],
  ["Quantity", (item) => `${item.quantity}${item.unit ? ` ${item.unit}` : ""}`],
  ["Low stock at", (item) => (item.lowStockThreshold == null ? NONE : String(item.lowStockThreshold))],
  ["Value", (item) => amount(item.estimatedValue)],
  ["Repeats", (item) => `${REPEAT_LABELS[item.repeatCycle]}${item.repeatPaused ? " (paused)" : ""}`],
  ["Place", (item) => text(item.locationHint)],
  ["Time needed", (item) => `${item.effortMins} min`],
];

/** What a person would see as different. Internal times, such as when a card was made, do not count. */
export function cardDetails(here: Item, there: Item, now: Date): DeviceDifference["details"] {
  return DETAILS.flatMap(([label, show]) => {
    const values = { label, here: show(here, now), there: show(there, now) };
    return values.here === values.there ? [] : [values];
  });
}

/** Cards that are on both devices with different details, in this device's order. */
export function findDeviceDifferences(here: readonly Item[], there: readonly Item[], now: Date): DeviceDifference[] {
  const other = new Map(there.filter((item) => item.source !== "demo").map((item) => [item.id, item]));
  return here.flatMap((item) => {
    const match = other.get(item.id);
    const details = match ? cardDetails(item, match, now) : [];
    return match && details.length > 0 ? [{ id: item.id, here: item, there: match, details }] : [];
  });
}
