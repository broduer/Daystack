"use client";

import * as React from "react";
import { BellRing, Smartphone, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { useFocus } from "@/components/focus-provider";
import { ReminderHistoryList } from "@/components/reminder-history-list";
import { KeptUndoNotice } from "@/components/kept-undo-notice";
import { KeptUndoRecoveryCard } from "@/components/kept-undo-recovery-card";
import type { FocusNotificationPermission } from "@/lib/focus";
import {
  getNativeReminderPermission,
  getNativeReminderPlatform,
  type NativeReminderPlatform,
} from "@/lib/native-reminders";
import { REMINDER_HISTORY_LIMIT } from "@/lib/reminder-history";

export function SettingsView() {
  const {
    hydrated,
    reminderHistory,
    reminderHistoryUndo,
    clearReminderHistory,
    undoClearReminderHistory,
    getReminderHistoryUndoToken,
    restoreUndo,
    undoRestore,
  } = useApp();
  const { notify, toggleNotify } = useFocus();
  const { toast } = useToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [nativePlatform] = React.useState<NativeReminderPlatform | null>(() =>
    getNativeReminderPlatform(),
  );
  const [nativePermission, setNativePermission] =
    React.useState<FocusNotificationPermission | null>(null);

  React.useEffect(() => {
    if (!nativePlatform) return;
    let cancelled = false;
    const refresh = () => {
      void getNativeReminderPermission().then((permission) => {
        if (!cancelled) setNativePermission(permission);
      });
    };
    setNativePermission(null);
    refresh();
    const onFocus = () => refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [nativePlatform, notify]);

  if (!hydrated) return null;

  const backgroundStatus = !nativePlatform
    ? "Phone app only"
    : !notify
      ? "Off"
      : nativePermission === null
        ? "Checking…"
        : nativePermission === "denied"
          ? "Not allowed"
          : nativePermission === "default"
            ? "Needs permission"
            : nativePermission === "unsupported"
              ? "Unavailable"
              : "On";

  const handleUndoClearReminderHistory = (expectedSavedAt?: string) => {
    const restored = undoClearReminderHistory(expectedSavedAt);
    toast(
      restored
        ? {
            title: "Reminder history restored",
            description: "The cleared reminders are back. Newer ones stay too.",
            tone: "success",
          }
        : {
            title: "Could not undo clear",
            description:
              "The 24-hour Undo copy has expired or a newer clear replaced it. Reminder history stays as it is.",
            tone: "danger",
          },
    );
  };

  const handleUndoRestore = () => {
    const undone = undoRestore();
    toast(
      undone
        ? {
            title: "Restore undone",
            description:
              "Your cards, checklist, and saved sections are back as they were before the restore.",
            tone: "success",
          }
        : {
            title: "Could not undo restore",
            description: "The 24-hour Undo copy has expired or is no longer available.",
            tone: "danger",
          },
    );
  };

  const handleConfirm = () => {
    const count = reminderHistory.length;
    clearReminderHistory(true);
    const undoToken = getReminderHistoryUndoToken() ?? undefined;
    setConfirmOpen(false);
    toast({
      title: "Reminder history cleared",
      description: `${count === 1 ? "1 reminder is" : `${count} reminders are`} hidden for now. Undo is kept for 24 hours in Settings.`,
      tone: "success",
      duration: 7000,
      action: {
        label: "Undo",
        onClick: () => handleUndoClearReminderHistory(undoToken),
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
        description="Turn on background reminders and see what Daystack reminded you about, and when. The last 20 reminders on this device, newest first."
      />

      {restoreUndo ? (
        <section
          aria-labelledby="settings-restore-undo-title"
          className="mt-7 rounded-[2rem] border border-accent/25 bg-surface/80 p-4 shadow-card sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">
                Restore undo
              </p>
              <h2
                id="settings-restore-undo-title"
                className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
              >
                Undo the last restore.
              </h2>
            </div>
            <span className="rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">
              {restoreUndo.cardCount} {restoreUndo.cardCount === 1 ? "card" : "cards"}
            </span>
          </div>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            The cards, Sunday Reset checklist, and every saved section from before the last restore are
            kept for 24 hours. Undo works once and clears the saved copy.
          </p>
          <div className="mt-4 rounded-2xl border border-line/70 bg-canvas/30 p-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleUndoRestore}
              className="h-11 px-3.5 text-xs"
            >
              Undo restore
            </Button>
            <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
              A second restore replaces this saved copy.
            </p>
          </div>
        </section>
      ) : null}

      <KeptUndoRecoveryCard />

      <section
        aria-labelledby="settings-background-reminders-title"
        className="mt-7 rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-faint">
              <Smartphone className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
              Background reminders
            </p>
            <h2
              id="settings-background-reminders-title"
              className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
            >
              Reminders while the app is closed
            </h2>
          </div>
          <span className="rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">
            {backgroundStatus}
          </span>
        </div>
        {nativePlatform ? (
          <>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
              Your phone schedules timed cards with the system, so due reminders still fire when
              Daystack is closed. Done and the three snooze choices in the notification open
              Daystack and update the card and history.
            </p>
            {notify && nativePermission && nativePermission !== "granted" ? (
              <p className="mt-2 max-w-xl text-xs leading-relaxed text-danger">
                {nativePermission === "denied"
                  ? "Notifications are blocked for Daystack. Allow them in your phone settings so reminders can fire."
                  : nativePermission === "default"
                    ? "Notification permission is missing. Turn background reminders off, then on again to allow it."
                    : "This device did not allow local notifications. In-app reminders still show."}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line/70 bg-canvas/30 p-3">
              <Button
                type="button"
                variant={notify ? "secondary" : "primary"}
                size="sm"
                onClick={() => void toggleNotify()}
                className="h-11 px-3.5 text-xs"
              >
                {notify ? "Turn off background reminders" : "Turn on background reminders"}
              </Button>
              <p className="text-[11px] leading-relaxed text-faint">
                Daystack schedules up to 60 upcoming timers. Your phone must allow notifications
                for Daystack.
              </p>
            </div>
          </>
        ) : (
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Browsers cannot schedule local notifications, so closed-app reminders need the Daystack
            phone app. While Daystack is open, timed cards still alert when alerts are on.
          </p>
        )}
      </section>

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
        {reminderHistoryUndo ? (
          <div className="mt-4">
            <KeptUndoNotice
              message={
                <>
                  {reminderHistoryUndo.count === 1
                    ? "1 cleared reminder is"
                    : `${reminderHistoryUndo.count} cleared reminders are`}{" "}
                  kept for Undo for 24 hours.
                </>
              }
              onUndo={() => handleUndoClearReminderHistory()}
            />
          </div>
        ) : null}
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
              Removes the list on this device. It asks first, and Undo is kept for 24 hours.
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
