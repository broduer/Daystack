"use client";

import { CalendarPlus } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useCalendarSettings } from "@/components/calendar-settings";
import { useToast } from "@/components/ui/toast";
import {
  REMINDER_LABELS,
  buildIcsForScope,
  normalizeReminderMinutes,
  type IcsScope,
  type ReminderOffset,
} from "@/lib/ics";
import type { Item } from "@/lib/types";

interface CalendarExportButtonProps {
  /** Needed for day and week scopes. Card exports work with no list. */
  items?: Item[];
  scope: IcsScope;
  now: Date;
  label?: string;
  ariaLabel?: string;
  title?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  /** Shows only the calendar icon. The aria-label still describes the action. */
  iconOnly?: boolean;
  reminderMinutes?: ReminderOffset;
}

export function CalendarExportButton({
  items,
  scope,
  now,
  label = "Export .ics",
  ariaLabel,
  title,
  variant = "secondary",
  size = "sm",
  className,
  iconOnly = false,
  reminderMinutes,
}: CalendarExportButtonProps) {
  const { toast } = useToast();
  const { reminderMinutes: savedReminder } = useCalendarSettings();
  const reminder = normalizeReminderMinutes(reminderMinutes ?? savedReminder);
  const { filename, content, eventCount } = buildIcsForScope(items ?? [], scope, now, reminder);
  const disabled = eventCount === 0;

  const handleClick = () => {
    if (disabled) return;
    try {
      const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.rel = "noopener";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({
        title: "Calendar file ready",
        description: `${eventCount} ${eventCount === 1 ? "event" : "events"} in ${filename}.${
          reminder > 0 ? ` Includes a "${REMINDER_LABELS[reminder]}" reminder.` : ""
        } Open it to add it to your calendar.`,
        tone: "success",
      });
    } catch {
      toast({
        title: "Could not create the calendar file",
        description: "Try again, or add the card to your calendar by hand.",
        tone: "danger",
      });
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={handleClick}
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      title={disabled ? "Add a due or expiry date to export a calendar file" : (title ?? "Download .ics")}
    >
      <CalendarPlus className="h-4 w-4" strokeWidth={1.9} />
      {iconOnly ? null : label}
    </Button>
  );
}
