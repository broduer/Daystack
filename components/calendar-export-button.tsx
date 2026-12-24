"use client";

import { CalendarPlus } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { buildIcsForScope, type IcsScope } from "@/lib/ics";
import type { Item } from "@/lib/types";

interface CalendarExportButtonProps {
  items: Item[];
  scope: IcsScope;
  now: Date;
  label: string;
  ariaLabel?: string;
  title?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}

export function CalendarExportButton({
  items,
  scope,
  now,
  label,
  ariaLabel,
  title,
  variant = "secondary",
  size = "sm",
  className,
}: CalendarExportButtonProps) {
  const { toast } = useToast();
  const { filename, content, eventCount } = buildIcsForScope(items, scope, now);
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
        description: `${eventCount} ${eventCount === 1 ? "event" : "events"} in ${filename}. Open it to add it to your calendar.`,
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
      {label}
    </Button>
  );
}
