"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { requestOpenCard } from "@/components/card-deep-link";
import { useFocus } from "@/components/focus-provider";
import { useToast } from "@/components/ui/toast";
import {
  DUE_REMINDER_ACTION_DONE,
  DUE_REMINDER_ACTION_MESSAGE_TYPE,
  DUE_REMINDER_KEYS_STORAGE_KEY,
  DUE_REMINDER_SNOOZE_OPTIONS,
  appendDueReminderKeys,
  buildDueReminderNotificationOptions,
  collectDueReminders,
  dueReminderActionFromLocation,
  dueReminderSnoozeOption,
  dueReminderTime,
  parseDueReminderAction,
  parseDueReminderKeys,
  serializeDueReminderKeys,
  type DueReminder,
  type DueReminderAction,
} from "@/lib/due-reminders";
import { formatDueTime, formatShortDate } from "@/lib/dates";
import { getFocusNotificationPermission } from "@/lib/focus";
import { collectMissedReminderEvents } from "@/lib/reminder-history";

const CHECK_INTERVAL_MS = 10_000;

function readSentKeys(): string[] {
  try {
    return parseDueReminderKeys(window.localStorage.getItem(DUE_REMINDER_KEYS_STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveSentKeys(keys: string[]) {
  try {
    window.localStorage.setItem(DUE_REMINDER_KEYS_STORAGE_KEY, serializeDueReminderKeys(keys));
  } catch (error) {
    console.warn("[daystack] Could not save due reminders.", error);
  }
}

/** How many notification actions this browser can show; 0 means plain only. */
function browserNotificationActionLimit(): number {
  if (typeof Notification === "undefined") return 0;
  const value = (Notification as typeof Notification & { maxActions?: unknown }).maxActions;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Sends one system notification for a timed card when its due time arrives.
 * Uses the service worker on installed PWAs and falls back to the window
 * Notification API while the app is open in a browser tab.
 */
async function showDueReminderNotification(reminder: DueReminder): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === "function") {
        await registration.showNotification(
          reminder.title,
          buildDueReminderNotificationOptions(reminder, browserNotificationActionLimit()),
        );
        return true;
      }
    }
  } catch {
    // Fall through to the window notification below.
  }
  try {
    if (typeof Notification !== "undefined") {
      const notification = new Notification(reminder.title, {
        body: reminder.body,
        tag: reminder.tag,
        icon: "/icons/icon-192.png",
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
        window.location.assign(reminder.url);
      };
      return true;
    }
  } catch {
    // The toggle reports permission problems; the next check will retry if needed.
  }
  return false;
}

/** Watches timed cards while the app is open and alerts once per card and due time. */
export function DueReminderRunner() {
  const {
    items,
    hydrated,
    completeItem,
    undoComplete,
    snoozeDueReminder,
    reminderHistory,
    recordReminderEvents,
  } = useApp();
  const { notify, hydrated: focusHydrated } = useFocus();
  const { toast } = useToast();
  const toastRef = React.useRef(toast);
  toastRef.current = toast;
  const historyRef = React.useRef(reminderHistory);
  historyRef.current = reminderHistory;

  const applyReminderAction = React.useCallback(
    (action: DueReminderAction, itemId: string) => {
      const target = items.find((item) => item.id === itemId) ?? null;
      const now = new Date();
      if (action === DUE_REMINDER_ACTION_DONE) {
        const result = completeItem(itemId);
        if (!result) return;
        const dueAt = target ? dueReminderTime(target) : null;
        if (target && dueAt !== null) {
          recordReminderEvents([
            {
              itemId,
              itemTitle: target.title,
              dueAt: new Date(dueAt).toISOString(),
              outcome: "done",
              occurredAt: now.toISOString(),
            },
          ]);
        }
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
          toastRef.current({
            title: "Done from reminder",
            description:
              result.spawnedId && result.nextDate
                ? `Next one is scheduled for ${formatShortDate(result.nextDate)}.`
                : `“${result.title}” marked done.`,
            tone: "success",
            action: {
              label: "Undo",
              onClick: () => undoComplete(itemId, result.spawnedId),
            },
          });
        }
        return;
      }
      const option = dueReminderSnoozeOption(action);
      const beforeMs = target ? dueReminderTime(target) : null;
      const updated = snoozeDueReminder(itemId, action);
      if (!updated) return;
      const afterMs = dueReminderTime(updated);
      if (target && beforeMs !== null && afterMs !== null) {
        recordReminderEvents([
          {
            itemId,
            itemTitle: target.title,
            dueAt: new Date(beforeMs).toISOString(),
            outcome: "snoozed",
            snoozedTo: new Date(afterMs).toISOString(),
            occurredAt: now.toISOString(),
          },
        ]);
      }
      const timeLabel = formatDueTime(updated.dueTime) ?? updated.dueTime ?? "the new time";
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        toastRef.current({
          title: option?.confirmation ?? "Snoozed",
          description:
            action === "snooze-tomorrow"
              ? `“${updated.title}” will remind again tomorrow at ${timeLabel}.`
              : `“${updated.title}” will remind again at ${timeLabel}.`,
          tone: "default",
        });
      }
    },
    [completeItem, undoComplete, snoozeDueReminder, items, recordReminderEvents],
  );
  const applyActionRef = React.useRef(applyReminderAction);
  applyActionRef.current = applyReminderAction;

  React.useEffect(() => {
    if (!hydrated) return;
    const fromUrl = dueReminderActionFromLocation(window.location.search);
    if (fromUrl) {
      applyActionRef.current(fromUrl.action, fromUrl.itemId);
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("reminderAction");
        url.searchParams.delete("reminderItem");
        window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
      } catch {
        // A failed cleanup leaves the app on Today; the action already ran once.
      }
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; action?: unknown; itemId?: unknown } | null;
      if (!data || data.type !== DUE_REMINDER_ACTION_MESSAGE_TYPE) return;
      const action = parseDueReminderAction(data.action);
      if (!action || typeof data.itemId !== "string" || !data.itemId.trim()) return;
      applyActionRef.current(action, data.itemId);
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onMessage);
    }
    return () => {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onMessage);
      }
    };
  }, [hydrated]);

  React.useEffect(() => {
    if (!hydrated || !focusHydrated || !notify) return;
    let cancelled = false;
    let running = false;

    const run = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        const now = new Date();
        const permission = getFocusNotificationPermission();
        const due = collectDueReminders({
          items,
          now,
          sentKeys: readSentKeys(),
          notify: true,
          permission,
        });
        for (const reminder of due) {
          if (cancelled) return;
          // Claim the card and time before showing, so another tab or the next
          // tick does not send a second reminder while notification work runs.
          const latest = readSentKeys();
          if (latest.includes(reminder.key)) continue;
          saveSentKeys(appendDueReminderKeys(latest, [reminder.key]));
          const shown = await showDueReminderNotification(reminder);
          if (cancelled) return;
          if (!shown) {
            saveSentKeys(readSentKeys().filter((key) => key !== reminder.key));
            continue;
          }
          recordReminderEvents([
            {
              itemId: reminder.itemId,
              itemTitle: reminder.itemTitle,
              dueAt: new Date(reminder.scheduledAt).toISOString(),
              outcome: "shown",
              occurredAt: new Date().toISOString(),
            },
          ]);
          if (typeof document !== "undefined" && document.visibilityState === "visible") {
            toastRef.current({
              title: `Due now · ${reminder.timeLabel}`,
              description: reminder.itemTitle,
              tone: "default",
              duration: 10000,
              actions: [
                ...DUE_REMINDER_SNOOZE_OPTIONS.map((option) => ({
                  label: option.title,
                  onClick: () => applyActionRef.current(option.action, reminder.itemId),
                })),
                {
                  label: "Open card",
                  onClick: () => requestOpenCard(reminder.itemId),
                },
              ],
            });
          }
        }
        if (permission === "granted") {
          const missed = collectMissedReminderEvents(items, new Date(), historyRef.current, readSentKeys());
          if (missed.length > 0) {
            recordReminderEvents(missed);
          }
        }
      } finally {
        running = false;
      }
    };

    void run();
    const timer = window.setInterval(() => void run(), CHECK_INTERVAL_MS);
    const onFocus = () => void run();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void run();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [items, hydrated, focusHydrated, notify, recordReminderEvents]);

  return null;
}
