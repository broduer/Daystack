"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command, Keyboard } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  PALETTE_SHORTCUTS,
  filterPaletteCommands,
  type PaletteCommand,
} from "@/lib/keyboard-shortcuts";

interface CommandPaletteProps {
  open: boolean;
  showShortcuts: boolean;
  onOpen: () => void;
  onClose: () => void;
  onShowShortcuts: (value: boolean) => void;
}

/** Small command palette with a search list. Every command is a button. */
export function CommandPalette({
  open,
  showShortcuts,
  onOpen,
  onClose,
  onShowShortcuts,
}: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const commands = React.useMemo(() => filterPaletteCommands(query), [query]);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      onShowShortcuts(false);
      return;
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open, onShowShortcuts]);

  const go = (command: PaletteCommand) => {
    onClose();
    router.push(command.href);
  };

  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        aria-label="Open commands"
        title="Open commands (Ctrl or ⌘ + K)"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-2 text-muted transition hover:border-line-strong hover:text-ink active:scale-95"
      >
        <Command className="h-4 w-4" strokeWidth={1.9} />
      </button>
      <Modal
        open={open}
        onClose={onClose}
        title={showShortcuts ? "Keyboard shortcuts" : "Commands"}
        description={
          showShortcuts
            ? "These keys work when you are not typing in a field. Every command also works by tap."
            : "Jump to a screen or start a task. Type to narrow the list."
        }
      >
        {showShortcuts ? (
          <div className="space-y-3">
            <ul className="space-y-2">
              {PALETTE_SHORTCUTS.map((shortcut) => (
                <li
                  key={shortcut.keys}
                  className="flex flex-col gap-1 rounded-2xl border border-line bg-canvas/45 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="text-xs font-semibold text-ink">{shortcut.label}</span>
                  <kbd className="w-fit rounded-lg border border-line-strong bg-surface-2 px-2 py-1 font-mono text-[11px] text-muted">
                    {shortcut.keys}
                  </kbd>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="secondary"
              onClick={() => onShowShortcuts(false)}
              className="h-11 w-full text-xs"
            >
              Back to commands
            </Button>
          </div>
        ) : (
          <>
            <label htmlFor="command-palette-search" className="sr-only">
              Search commands
            </label>
            <Input
              ref={inputRef}
              id="command-palette-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search commands"
              className="h-11 rounded-2xl py-0 text-sm"
            />
            <ul className="mt-3 space-y-1.5" aria-label="Commands">
              {commands.map((command) => (
                <li key={command.id}>
                  <button
                    type="button"
                    onClick={() => go(command)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-line bg-canvas/45 px-3.5 py-2.5 text-left transition hover:border-line-strong hover:bg-surface-2 active:scale-[0.99]"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink">{command.label}</span>
                      <span className="mt-0.5 block text-[11px] text-faint">{command.hint}</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-semibold text-muted">
                      {command.kind === "action" ? "Run" : "Open"}
                    </span>
                  </button>
                </li>
              ))}
              {commands.length === 0 ? (
                <li className="rounded-2xl border border-dashed border-line-strong px-3.5 py-6 text-center text-xs text-muted">
                  No commands match. Try “Pantry” or “search”.
                </li>
              ) : null}
            </ul>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onShowShortcuts(true)}
              className="mt-3 h-11 w-full text-xs"
            >
              <Keyboard className="h-4 w-4" strokeWidth={1.9} />
              Keyboard shortcuts
            </Button>
          </>
        )}
      </Modal>
    </>
  );
}
