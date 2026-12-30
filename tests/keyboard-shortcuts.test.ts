import { describe, expect, it } from "vitest";
import {
  NAV_SHORTCUTS,
  PALETTE_COMMANDS,
  PALETTE_SHORTCUTS,
  filterPaletteCommands,
  isTypingTarget,
  navigationShortcutHref,
} from "../lib/keyboard-shortcuts";

describe("keyboard shortcuts and command palette", () => {
  it("lists every screen command with a tap target and filters by words", () => {
    expect(PALETTE_COMMANDS.map((command) => command.href)).toEqual([
      "/",
      "/dump",
      "/pantry",
      "/vault",
      "/week",
      "/search",
      "/settings",
    ]);
    expect(PALETTE_COMMANDS.every((command) => command.label.length > 0 && command.hint.length > 0)).toBe(true);
    expect(filterPaletteCommands("")).toEqual([...PALETTE_COMMANDS]);
    expect(filterPaletteCommands("pantry").map((command) => command.id)).toEqual(["pantry", "search"]);
    expect(filterPaletteCommands("  FOOD ").map((command) => command.id)).toEqual(["pantry"]);
    expect(filterPaletteCommands("backup").map((command) => command.id)).toEqual(["settings"]);
    expect(filterPaletteCommands("nothing matches")).toEqual([]);
  });

  it("maps g-then-key navigation and ignores keys typed into fields", () => {
    for (const shortcut of NAV_SHORTCUTS) {
      expect(navigationShortcutHref(shortcut.key)).toBe(shortcut.href);
      expect(navigationShortcutHref(shortcut.key.toUpperCase())).toBe(shortcut.href);
    }
    expect(navigationShortcutHref("x")).toBeNull();
    expect(NAV_SHORTCUTS.map((shortcut) => shortcut.key).join("")).toBe("tdpvws");

    const fakeElement = (tagName: string, extra: { isContentEditable?: boolean; role?: string } = {}) =>
      ({
        tagName,
        isContentEditable: extra.isContentEditable ?? false,
        getAttribute: (name: string) => (name === "role" ? extra.role ?? null : null),
      }) as unknown as EventTarget;
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(fakeElement("DIV"))).toBe(false);
    expect(isTypingTarget(fakeElement("INPUT"))).toBe(true);
    expect(isTypingTarget(fakeElement("TEXTAREA"))).toBe(true);
    expect(isTypingTarget(fakeElement("SELECT"))).toBe(true);
    expect(isTypingTarget(fakeElement("DIV", { isContentEditable: true }))).toBe(true);
    expect(isTypingTarget(fakeElement("DIV", { role: "textbox" }))).toBe(true);
    expect(isTypingTarget(fakeElement("DIV", { role: "combobox" }))).toBe(true);
  });

  it("documents the small shortcut set in the palette help", () => {
    const keys = PALETTE_SHORTCUTS.map((shortcut) => shortcut.keys);
    expect(keys[0]).toContain("K");
    expect(keys[1]).toContain("g then t / d / p / v / w / s");
    expect(keys).toContain("?");
    expect(keys).toContain("Esc");
  });
});
