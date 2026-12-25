"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { requestOpenCard } from "@/components/card-deep-link";
import { useFocus } from "@/components/focus-provider";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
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
import {
  collectFiredDueScheduleEntries,
  firedDueScheduleEvents,
} from "@/lib/due-schedule";
import { getFocusNotificationPermission, type FocusNotificationPermission } from "@/lib/focus";
import {
  getNativeReminderPlatform,
  subscribeNativeReminderActions,
  syncNativeDueReminders,
  type NativeReminderActionEvent,
  type NativeReminderPlatform,
} from "@/lib/native-reminders";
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

/**
 * Watches timed cards and alerts once per card and due time. On the web it
 * alerts while the app is open. In the phone app, the same cards are also
 * scheduled with the OS so they fire while the app is closed.
 */
export function DueReminderRunner() {
  const {
    items,
    hydrated,
    completeItem,
    undoKeptAction,
    getKeptActionToken,
    snoozeDueReminder,
    reminderHistory,
    recordReminderEvents,
  } = useApp();
  const { notify, hydrated: focusHydrated } = useFocus();
  const { toast } = useToast();
  const { runUndo, previewAction } = useKeptActionToast();
  const toastRef = React.useRef(toast);
  toastRef.current = toast;
  const historyRef = React.useRef(reminderHistory);
  historyRef.current = reminderHistory;
  const hydratedRef = React.useRef(false);
  const focusHydratedRef = React.useRef(false);
  const pendingNativeEventsRef = React.useRef<NativeReminderActionEvent[]>([]);
  const [nativePlatform, setNativePlatform] = React.useState<
    NativeReminderPlatform | null | undefined
  >(undefined);
  const [nativeReady, setNativeReady] = React.useState(false);

  const applyReminderAction = React.useCallback(
    (action: DueReminderAction, itemId: string) => {
      const target = items.find((item) => item.id === itemId) ?? null;
      const now = new Date();
      if (action === DUE_REMINDER_ACTION_DONE) {
        const result = completeItem(itemId);
        if (!result) return;
        const undoToken = getKeptActionToken("cardComplete") ?? undefined;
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
            preview: previewAction("cardComplete"),
            action: {
              label: "Undo",
              onClick: () => {
                runUndo(() => undoKeptAction("cardComplete", undoToken), {
                  success: {
                    title: "Complete undone",
                    description: `“${result.title}” is back on your stack.`,
                    tone: "success",
                  },
                  failure: {
                    title: "Could not undo complete",
                    description:
                      "The 24-hour Undo copy has expired, a newer complete replaced it, or the card or its repeat changed.",
                  },
                });
              },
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
    [
      completeItem,
      undoKeptAction,
      getKeptActionToken,
      runUndo,
      previewAction,
      snoozeDueReminder,
      items,
      recordReminderEvents,
    ],
  );
  const applyActionRef = React.useRef(applyReminderAction);
  applyActionRef.current = applyReminderAction;

  const handleNativeEvent = React.useCallback(
    (event: NativeReminderActionEvent) => {
      if (event.reminderKey) {
        saveSentKeys(appendDueReminderKeys(readSentKeys(), [event.reminderKey]));
      }
      if (event.action) {
        applyActionRef.current(event.action, event.itemId);
        return;
      }
      if (event.itemTitle && event.dueAt) {
        recordReminderEvents([
          {
            itemId: event.itemId,
            itemTitle: event.itemTitle,
            dueAt: event.dueAt,
            outcome: "shown",
            occurredAt: new Date().toISOString(),
          },
        ]);
      }
      requestOpenCard(event.itemId);
    },
    [recordReminderEvents],
  );
  const handleNativeEventRef = React.useRef(handleNativeEvent);
  handleNativeEventRef.current = handleNativeEvent;

  React.useEffect(() => {
    setNativePlatform(getNativeReminderPlatform());
  }, []);

  React.useEffect(() => {
    if (!nativePlatform) return;
    return subscribeNativeReminderActions((event) => {
      if (hydratedRef.current && focusHydratedRef.current) {
        handleNativeEventRef.current(event);
      } else {
        pendingNativeEventsRef.current.push(event);
      }
    });
  }, [nativePlatform]);

  React.useEffect(() => {
    hydratedRef.current = hydrated;
    focusHydratedRef.current = focusHydrated;
    if (!hydrated || !focusHydrated) return;
    const queued = pendingNativeEventsRef.current.splice(0);
    for (const event of queued) handleNativeEventRef.current(event);
  }, [hydrated, focusHydrated]);

  // In the phone app, hand future timed cards to the OS scheduler. When the
  // app opens or returns, mark reminders that fired while closed as shown.
  React.useEffect(() => {
    if (!hydrated || !focusHydrated || !nativePlatform) return;
    let cancelled = false;
    let running = false;

    const sync = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        setNativeReady(false);
        const now = new Date();
        const result = await syncNativeDueReminders({
          items,
          now,
          notify,
          sentKeys: readSentKeys(),
        });
        if (cancelled) return;
        const fired = collectFiredDueScheduleEntries(
          result.fired,
          now,
          historyRef.current,
          readSentKeys(),
        );
        if (fired.length > 0) {
          saveSentKeys(appendDueReminderKeys(readSentKeys(), fired.map((entry) => entry.key)));
          recordReminderEvents(firedDueScheduleEvents(fired));
        }
        setNativeReady(result.ready);
      } catch (error) {
        console.warn("[daystack] Could not sync background reminders.", error);
        if (!cancelled) setNativeReady(false);
      } finally {
        running = false;
      }
    };

    void sync();
    const onFocus = () => void sync();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void sync();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [items, notify, hydrated, focusHydrated, nativePlatform, recordReminderEvents]);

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
    if (nativePlatform === undefined) return;
    // On a phone, wait for the OS schedule to sync before the open-app runner
    // takes over the same reminders.
    if (nativePlatform !== null && !nativeReady) return;
    let cancelled = false;
    let running = false;

    const run = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        const now = new Date();
        const permission: FocusNotificationPermission =
          nativePlatform !== null ? "granted" : getFocusNotificationPermission();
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
          // The phone notification is already scheduled with the OS.
          const shown =
            nativePlatform !== null ? true : await showDueReminderNotification(reminder);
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
  }, [items, hydrated, focusHydrated, notify, recordReminderEvents, nativePlatform, nativeReady]);

  return null;
}
