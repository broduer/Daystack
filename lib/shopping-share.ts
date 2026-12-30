import { formatShortDate } from "./dates";
import { quantityLabel, type ShoppingItem, type ShoppingGroup } from "./pantry";

const SHARE_GROUP_ORDER: readonly { group: ShoppingGroup; title: string }[] = [
  { group: "restock", title: "Restock" },
  { group: "low", title: "Running low" },
  { group: "use-first", title: "Use first, or replace" },
  { group: "manual", title: "Added by you" },
];

export interface ShoppingShareGroup {
  group: ShoppingGroup;
  title: string;
  items: ShoppingItem[];
}

/** Groups local shopping rows in the same order as the Pantry shopping panel. */
export function groupShoppingForShare(list: readonly ShoppingItem[]): ShoppingShareGroup[] {
  const groups: ShoppingShareGroup[] = [];
  for (const entry of SHARE_GROUP_ORDER) {
    const items = list.filter((item) => item.group === entry.group);
    if (items.length > 0) groups.push({ group: entry.group, title: entry.title, items });
  }
  return groups;
}

export function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Builds plain checklist text from the on-device shopping list only. It makes
 * no network calls and adds no links, device names, or outside data.
 */
export function buildShoppingShareText(list: readonly ShoppingItem[], now: Date): string {
  const date = formatShortDate(now);
  const count = list.length;
  if (count === 0) {
    return `Daystack shopping list\n${date}\n\nNothing to buy right now.`;
  }
  const lines = [
    "Daystack shopping list",
    `${date} · ${count} ${count === 1 ? "item" : "items"}`,
    "",
  ];
  for (const group of groupShoppingForShare(list)) {
    lines.push(group.title);
    for (const item of group.items) {
      const stock = quantityLabel({ quantity: item.quantity, unit: item.unit });
      const mark = item.notFound ? " — Not found" : "";
      lines.push(`[ ] ${oneLine(item.title)} — ${stock}${mark}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}
