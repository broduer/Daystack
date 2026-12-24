"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Repeat2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { repeatPausedByLabel, repeatStatusLine, type QuickRepeatAction } from "@/lib/repeat-actions";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 208;

interface MenuPosition {
  left: number;
  top?: number;
  bottom?: number;
}

/** Small repeat menu shared by Today, Week, and Search cards. */
export function RepeatQuickMenu({
  item,
  now,
  className,
}: {
  item: Item;
  now: Date;
  className?: string;
}) {
  const { quickRepeatAction } = useApp();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [position, setPosition] = React.useState<MenuPosition | null>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const menuId = `repeat-menu-${React.useId().replace(/:/g, "")}`;
  const repeating = item.repeatCycle !== "none";

  const placeMenu = React.useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const left = Math.max(8, Math.min(viewportWidth - MENU_WIDTH - 8, rect.right - MENU_WIDTH));
    const openUp =
      viewportHeight - rect.bottom < 190 && rect.top > 190 && rect.top <= viewportHeight;
    const top = Math.max(8, Math.min(viewportHeight - 190, rect.bottom + 6));
    setPosition(openUp ? { left, bottom: viewportHeight - rect.top + 6 } : { left, top });
  }, []);

  const openMenu = () => {
    placeMenu();
    setOpen(true);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (buttonRef.current?.contains(target) || menuRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onViewportChange = () => setOpen(false);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
    firstEnabled?.focus();
  }, [open]);

  if (!repeating) return null;

  const paused = Boolean(item.repeatPaused);

  const handleAction = (action: QuickRepeatAction) => {
    const result = quickRepeatAction(item.id, action);
    setOpen(false);
    buttonRef.current?.focus();
    if (!result || !result.changed) {
      toast({
        title: "Could not change repeat",
        description: result?.reason ?? "The card may have changed. Try again.",
        tone: "danger",
      });
      return;
    }
    const line = repeatStatusLine(result.item, now);
    const copy: Record<QuickRepeatAction, { title: string; description: string }> = {
      pause: {
        title: "Repeat paused",
        description: `“${item.title}” is paused by ${repeatPausedByLabel(result.item) ?? "you"}.`,
      },
      resume: {
        title: "Repeat resumed",
        description: `“${item.title}” repeats again.`,
      },
      skip: {
        title: "Skipped to next repeat",
        description: `“${item.title}” moved to its next date.`,
      },
    };
    toast({ ...copy[action], description: line ?? copy[action].description, tone: "success" });
  };

  const moveFocus = (direction: 1 | -1 | "first" | "last") => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])') ?? [],
    );
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = 0;
    if (direction === "last") nextIndex = items.length - 1;
    else if (direction === "first") nextIndex = 0;
    else if (direction === 1) nextIndex = current < 0 ? 0 : (current + 1) % items.length;
    else nextIndex = current <= 0 ? items.length - 1 : current - 1;
    items[nextIndex]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    const directions: Record<string, 1 | -1 | "first" | "last"> = {
      ArrowDown: 1,
      ArrowUp: -1,
      Home: "first",
      End: "last",
    };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    moveFocus(direction);
  };

  const handleMenuBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && (menuRef.current?.contains(next) || buttonRef.current?.contains(next))) return;
    setOpen(false);
  };

  const itemClass =
    "flex h-11 w-full items-center rounded-xl px-2.5 text-left text-xs font-semibold text-ink transition hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Repeat options for ${item.title}`}
        title="Repeat options"
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-white/[0.06] hover:text-ink",
          open && "bg-white/[0.06] text-ink",
          className,
        )}
      >
        <Repeat2 className="h-4 w-4" strokeWidth={1.9} />
      </button>
      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={`Repeat options for ${item.title}`}
              onKeyDown={handleMenuKeyDown}
              onBlur={handleMenuBlur}
              style={{
                position: "fixed",
                left: position.left,
                width: MENU_WIDTH,
                zIndex: 90,
                ...(position.top !== undefined ? { top: position.top } : { bottom: position.bottom }),
              }}
              className="rounded-2xl border border-line-strong bg-surface p-1.5 shadow-[0_24px_70px_-16px_rgba(0,0,0,0.9)]"
            >
              <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-faint">
                Repeat
              </p>
              <button
                type="button"
                role="menuitem"
                disabled={paused}
                onClick={() => handleAction("pause")}
                className={itemClass}
              >
                Pause repeat
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!paused}
                onClick={() => handleAction("resume")}
                className={itemClass}
              >
                Resume repeat
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={paused}
                onClick={() => handleAction("skip")}
                title={paused ? "Resume the repeat before skipping" : undefined}
                className={itemClass}
              >
                Skip next
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Short line under a repeating card: who paused it and the next date. */
export function RepeatSummaryLine({
  item,
  now,
  className,
}: {
  item: Item;
  now: Date;
  className?: string;
}) {
  const line = repeatStatusLine(item, now);
  if (!line) return null;
  return (
    <p
      data-repeat-summary
      className={cn(
        "text-[11px] font-semibold leading-relaxed",
        item.repeatPaused ? "text-warn" : "text-muted",
        className,
      )}
    >
      {line}
    </p>
  );
}
