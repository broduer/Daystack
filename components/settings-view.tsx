"use client";

import * as React from "react";
import { BellRing, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { ReminderHistoryList } from "@/components/reminder-history-list";
import { REMINDER_HISTORY_LIMIT } from "@/lib/reminder-history";

export function SettingsView() {
  const { hydrated, reminderHistory, clearReminderHistory, undoClearReminderHistory } = useApp();
  const { toast } = useToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  if (!hydrated) return null;

  const handleConfirm = () => {
    const count = reminderHistory.length;
    clearReminderHistory(true);
    setConfirmOpen(false);
    toast({
      title: "Reminder history cleared",
      description: `${count === 1 ? "1 reminder is" : `${count} reminders are`} hidden for now. Undo is open for a few seconds.`,
      tone: "success",
      duration: 7000,
      action: {
        label: "Undo",
        onClick: () => {
          undoClearReminderHistory();
          toast({
            title: "Reminder history restored",
            description: "The cleared reminders are back. Newer ones stay too.",
            tone: "success",
          });
        },
      },
    });
  };

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow="Settings"
        title={
          <>
            Reminders<span className="text-accent">, sorted.</span>
          </>
        }
        description="See what Daystack reminded you about, and when. The last 20 reminders on this device, newest first."
      />

      <section
        aria-labelledby="settings-reminder-history-title"
        className="mt-7 rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-faint">
              <BellRing className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
              Reminder history
            </p>
            <h2
              id="settings-reminder-history-title"
              className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
            >
              Last {REMINDER_HISTORY_LIMIT} reminders
            </h2>
          </div>
          <span className="rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">
            {reminderHistory.length} of {REMINDER_HISTORY_LIMIT}
          </span>
        </div>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Each row shows the card, the due time, and what happened: shown, done, snoozed to a time, or missed.
        </p>
        <div className="mt-4">
          <ReminderHistoryList
            entries={reminderHistory}
            emptyText="No reminders yet. A timed card shows here when its due time arrives."
            ariaLabel="Reminder history"
          />
        </div>
        {reminderHistory.length > 0 ? (
          <div className="mt-4 rounded-2xl border border-line/70 bg-canvas/30 p-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmOpen(true)}
              className="h-11 px-3 text-xs text-danger hover:bg-danger/10 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
              Clear history
            </Button>
            <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
              Removes the list on this device. It asks first, and Undo lasts a few seconds.
            </p>
          </div>
        ) : null}
      </section>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Clear reminder history?"
        description={`This removes ${reminderHistory.length === 1 ? "1 reminder" : `${reminderHistory.length} reminders`} from this device. Your cards stay as they are.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirm}>
              Clear history
            </Button>
          </>
        }
      />
    </div>
  );
}
