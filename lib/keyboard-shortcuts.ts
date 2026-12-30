export interface PaletteCommand {
  id: string;
  label: string;
  hint: string;
  href: string;
  keywords: string;
}

/** Every command shown in the palette. Each one is a tap target in the list. */
export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  { id: "today", label: "Go to Today", hint: "Today’s stack", href: "/", keywords: "home stack cards today" },
  { id: "dump", label: "Add or dump a card", hint: "Dump text, photo, or voice", href: "/dump", keywords: "new card add dump capture" },
  { id: "pantry", label: "Open Pantry", hint: "Food, shopping list, and stock", href: "/pantry", keywords: "food shopping pantry fridge" },
  { id: "vault", label: "Open Vault", hint: "Bills and renewals", href: "/vault", keywords: "bills renewals money vault" },
  { id: "week", label: "Open Week", hint: "Review, loops, and savings", href: "/week", keywords: "review week saved" },
  { id: "search", label: "Search everything", hint: "Find cards, Pantry, and Vault", href: "/search", keywords: "find filter search" },
  { id: "settings", label: "Open Settings", hint: "Backup, recovery, and data", href: "/settings", keywords: "backup restore settings recovery" },
];

export const NAV_SHORTCUTS: readonly { key: string; label: string; href: string }[] = [
  { key: "t", label: "Today", href: "/" },
  { key: "d", label: "Dump", href: "/dump" },
  { key: "p", label: "Pantry", href: "/pantry" },
  { key: "v", label: "Vault", href: "/vault" },
  { key: "w", label: "Week", href: "/week" },
  { key: "s", label: "Search", href: "/search" },
];

export function filterPaletteCommands(query: string): PaletteCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...PALETTE_COMMANDS];
  const words = needle.split(/\s+/);
  return PALETTE_COMMANDS.filter((command) => {
    const haystack = `${command.label} ${command.hint} ${command.keywords}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** True when a key event came from a field where the user is typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const element = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  if (element.isContentEditable) return true;
  const tag = element.tagName?.toLowerCase() ?? "";
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  const role = element.getAttribute?.("role");
  return role === "textbox" || role === "combobox" || role === "searchbox";
}

/** Resolves the second key of a "g then key" navigation shortcut. */
export function navigationShortcutHref(key: string): string | null {
  const match = NAV_SHORTCUTS.find((shortcut) => shortcut.key === key.toLowerCase());
  return match?.href ?? null;
}

export const PALETTE_SHORTCUTS: readonly { keys: string; label: string }[] = [
  { keys: "Ctrl or ⌘ + K", label: "Open commands" },
  { keys: "g then t / d / p / v / w / s", label: "Go to Today, Dump, Pantry, Vault, Week, or Search" },
  { keys: "?", label: "Show keyboard shortcuts" },
  { keys: "Esc", label: "Close the palette or a dialog" },
];
