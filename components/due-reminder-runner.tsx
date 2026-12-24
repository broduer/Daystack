"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { requestOpenCard } from "@/components/card-deep-link";
import { useFocus } from "@/components/focus-provider";
import { useToast } from "@/components/ui/toast";
import {
  DUE_REMINDER_KEYS_STORAGE_KEY,
  DUE_REMINDER_NOTIFICATION_TYPE,
  appendDueReminderKeys,
  collectDueReminders,
  parseDueReminderKeys,
  serializeDueReminderKeys,
  type DueReminder,
} from "@/lib/due-reminders";
import { getFocusNotificationPermission } from "@/lib/focus";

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
        await registration.showNotification(reminder.title, {
          body: reminder.body,
          tag: reminder.tag,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          data: {
            type: DUE_REMINDER_NOTIFICATION_TYPE,
            itemId: reminder.itemId,
            url: reminder.url,
          },
        });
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
  const { items, hydrated } = useApp();
  const { notify, hydrated: focusHydrated } = useFocus();
  const { toast } = useToast();
  const toastRef = React.useRef(toast);
  toastRef.current = toast;

  React.useEffect(() => {
    if (!hydrated || !focusHydrated || !notify) return;
    let cancelled = false;
    let running = false;

    const run = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        const permission = getFocusNotificationPermission();
        const due = collectDueReminders({
          items,
          now: new Date(),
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
          if (typeof document !== "undefined" && document.visibilityState === "visible") {
            toastRef.current({
              title: `Due now · ${reminder.timeLabel}`,
              description: reminder.itemTitle,
              tone: "default",
              action: {
                label: "Open card",
                onClick: () => requestOpenCard(reminder.itemId),
              },
            });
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
  }, [items, hydrated, focusHydrated, notify]);

  return null;
}
