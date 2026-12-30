import { formatShortDate } from "./dates";
import { quantityLabel, type ShoppingItem, type ShoppingGroup } from "./pantry";
import {
  buildShoppingSectionGroups,
  emptyShoppingOrder,
  type ShoppingOrderState,
} from "./shopping-order";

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

export interface ShoppingShareSectionView {
  id: string;
  title: string;
  items: ShoppingItem[];
}

/** Groups share text and print rows the same way as the live list. */
export function shoppingShareSections(
  list: readonly ShoppingItem[],
  order: ShoppingOrderState = emptyShoppingOrder(),
): ShoppingShareSectionView[] {
  if (order.enabled) {
    return buildShoppingSectionGroups(list, order).map((section) => ({
      id: `section-${section.id}`,
      title: section.title,
      items: section.items,
    }));
  }
  return groupShoppingForShare(list).map((group) => ({
    id: `group-${group.group}`,
    title: group.title,
    items: group.items,
  }));
}

export function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Builds plain checklist text from the on-device shopping list only. It makes
 * no network calls and adds no links, device names, or outside data.
 */
export function buildShoppingShareText(
  list: readonly ShoppingItem[],
  now: Date,
  order: ShoppingOrderState = emptyShoppingOrder(),
): string {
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
  for (const group of shoppingShareSections(list, order)) {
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
