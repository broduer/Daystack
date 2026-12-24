import { Capacitor, type PermissionState, type PluginListenerHandle } from "@capacitor/core";
import type {
  ActionPerformed,
  ActionType,
  LocalNotificationSchema,
  PendingLocalNotificationSchema,
  ScheduleOptions,
} from "@capacitor/local-notifications";
import {
  DUE_REMINDER_NOTIFICATION_TYPE,
  buildDueReminder,
} from "./due-reminders";
import {
  DUE_SCHEDULE_LIMIT,
  buildDueScheduleEntry,
  buildNativeReminderActionType,
  buildNativeReminderNotification,
  parseNativeReminderActionEvent,
  planDueNowSchedule,
  planDueSchedule,
  planNativeScheduleSync,
  readDueScheduleState,
  saveDueScheduleState,
  type DueScheduleEntry,
  type NativePendingReminder,
  type NativeReminderActionEvent,
} from "./due-schedule";
import type { FocusNotificationPermission } from "./focus";
import type { Item } from "./types";

export type { NativeReminderActionEvent } from "./due-schedule";

export type NativeReminderPlatform = "ios" | "android";

export interface NativeLocalNotificationsAdapter {
  checkPermissions(): Promise<{ display: PermissionState }>;
  requestPermissions(): Promise<{ display: PermissionState }>;
  registerActionTypes(options: { types: ActionType[] }): Promise<void>;
  getPending(): Promise<{ notifications: PendingLocalNotificationSchema[] }>;
  cancel(options: { notifications: { id: number }[] }): Promise<void>;
  schedule(options: ScheduleOptions): Promise<unknown>;
  addListener(
    eventName: "localNotificationActionPerformed",
    listenerFunc: (notificationAction: ActionPerformed) => void,
  ): Promise<PluginListenerHandle>;
}

export interface NativeReminderSyncResult {
  platform: NativeReminderPlatform | null;
  ready: boolean;
  permission: FocusNotificationPermission;
  /** Previous schedules whose due time passed since the last sync. */
  fired: DueScheduleEntry[];
}

const unsupportedResult = (): NativeReminderSyncResult => ({
  platform: null,
  ready: false,
  permission: "unsupported",
  fired: [],
});

/** The native platforms where local notifications can fire with the app closed. */
export function getNativeReminderPlatform(): NativeReminderPlatform | null {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    const platform = Capacitor.getPlatform();
    return platform === "ios" || platform === "android" ? platform : null;
  } catch {
    return null;
  }
}

export function nativePermissionToFocusPermission(state: unknown): FocusNotificationPermission {
  if (state === "granted") return "granted";
  if (state === "denied") return "denied";
  if (state === "prompt" || state === "prompt-with-rationale") return "default";
  return "unsupported";
}

async function loadNativeLocalNotifications(): Promise<NativeLocalNotificationsAdapter> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  return LocalNotifications as unknown as NativeLocalNotificationsAdapter;
}

export async function getNativeReminderPermission(
  pluginOverride?: NativeLocalNotificationsAdapter,
): Promise<FocusNotificationPermission> {
  if (!pluginOverride && !getNativeReminderPlatform()) return "unsupported";
  try {
    const plugin = pluginOverride ?? (await loadNativeLocalNotifications());
    const current = await plugin.checkPermissions();
    return nativePermissionToFocusPermission(current.display);
  } catch (error) {
    console.warn("[daystack] Could not check notification permission.", error);
    return "unsupported";
  }
}

export async function requestNativeReminderPermission(
  pluginOverride?: NativeLocalNotificationsAdapter,
): Promise<FocusNotificationPermission> {
  if (!pluginOverride && !getNativeReminderPlatform()) return "unsupported";
  try {
    const plugin = pluginOverride ?? (await loadNativeLocalNotifications());
    const current = await plugin.checkPermissions();
    if (current.display === "granted" || current.display === "denied") {
      return nativePermissionToFocusPermission(current.display);
    }
    const requested = await plugin.requestPermissions();
    return nativePermissionToFocusPermission(requested.display);
  } catch (error) {
    console.warn("[daystack] Could not request notification permission.", error);
    return "unsupported";
  }
}

let registeredPlugin: NativeLocalNotificationsAdapter | null = null;

async function ensureActionTypes(plugin: NativeLocalNotificationsAdapter): Promise<void> {
  if (registeredPlugin === plugin) return;
  await plugin.registerActionTypes({ types: [buildNativeReminderActionType()] });
  registeredPlugin = plugin;
}

function pendingExtra(notification: PendingLocalNotificationSchema): Record<string, unknown> | null {
  const extra = notification.extra;
  if (!extra || typeof extra !== "object") return null;
  return extra as Record<string, unknown>;
}

function isDaystackPending(notification: PendingLocalNotificationSchema): boolean {
  return pendingExtra(notification)?.type === DUE_REMINDER_NOTIFICATION_TYPE;
}

function toPendingReminder(notification: PendingLocalNotificationSchema): NativePendingReminder {
  const extra = pendingExtra(notification);
  const key = typeof extra?.reminderKey === "string" && extra.reminderKey ? extra.reminderKey : null;
  return { id: notification.id, title: notification.title, body: notification.body, key };
}

async function cancelDaystackPending(plugin: NativeLocalNotificationsAdapter): Promise<number> {
  const pending = await plugin.getPending();
  const ids = pending.notifications.filter(isDaystackPending).map((notification) => notification.id);
  if (ids.length === 0) return 0;
  await plugin.cancel({ notifications: ids.map((id) => ({ id })) });
  return ids.length;
}

/**
 * Reconciles the phone's pending due reminders with the current timed cards.
 * Registers Done and the three snooze choices, schedules only the soonest
 * future cards, and cancels reminders for cards that changed or closed.
 */
export async function syncNativeDueReminders(input: {
  items: Item[];
  now: Date;
  notify: boolean;
  sentKeys?: string[];
  /** Test overrides; production uses the running platform and plugin. */
  platform?: NativeReminderPlatform | null;
  plugin?: NativeLocalNotificationsAdapter;
}): Promise<NativeReminderSyncResult> {
  const platform = input.platform !== undefined ? input.platform : getNativeReminderPlatform();
  if (!platform) return unsupportedResult();
  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) {
    return { platform, ready: false, permission: "unsupported", fired: [] };
  }

  let plugin: NativeLocalNotificationsAdapter;
  if (input.plugin) {
    plugin = input.plugin;
  } else {
    try {
      plugin = await loadNativeLocalNotifications();
    } catch (error) {
      console.warn("[daystack] Could not load local notifications.", error);
      return { platform, ready: false, permission: "unsupported", fired: [] };
    }
  }

  const previous = readDueScheduleState();
  if (!input.notify) {
    try {
      await cancelDaystackPending(plugin);
    } catch (error) {
      console.warn("[daystack] Could not cancel background reminders.", error);
    }
    saveDueScheduleState({ version: 1, entries: [] });
    return { platform, ready: false, permission: "unsupported", fired: [] };
  }

  let permission: FocusNotificationPermission = "unsupported";
  try {
    const status = await plugin.checkPermissions();
    permission = nativePermissionToFocusPermission(status.display);
  } catch (error) {
    console.warn("[daystack] Could not check notification permission.", error);
    return { platform, ready: false, permission, fired: [] };
  }

  if (permission !== "granted") {
    try {
      await cancelDaystackPending(plugin);
    } catch (error) {
      console.warn("[daystack] Could not cancel background reminders.", error);
    }
    // Nothing is left scheduled, so old entries must not look fired later.
    saveDueScheduleState({ version: 1, entries: [] });
    return { platform, ready: false, permission, fired: [] };
  }

  const sentKeys = input.sentKeys ?? [];
  const sent = new Set(sentKeys);

  let pending: NativePendingReminder[];
  try {
    const pendingResult = await plugin.getPending();
    pending = pendingResult.notifications.filter(isDaystackPending).map(toPendingReminder);
  } catch (error) {
    console.warn("[daystack] Could not read pending background reminders.", error);
    return { platform, ready: false, permission, fired: [] };
  }
  const pendingById = new Map(pending.map((entry) => [entry.id, entry]));
  const matchesPending = (entry: DueScheduleEntry) => pendingById.get(entry.id)?.key === entry.key;

  const activeEntries: DueScheduleEntry[] = [];
  for (const item of input.items) {
    const reminder = buildDueReminder(item);
    if (reminder) activeEntries.push(buildDueScheduleEntry(reminder));
  }
  const activeKeys = new Set(activeEntries.map((entry) => entry.key));
  const previousKeys = new Set(previous.entries.map((entry) => entry.key));

  // A due reminder that the OS still holds is waiting to deliver. Keep it and
  // do not record it as shown until it leaves the OS pending list.
  const pendingDue = activeEntries.filter(
    (entry) =>
      entry.scheduledAt <= nowMs && !sent.has(entry.key) && matchesPending(entry),
  );
  const pendingDueKeys = new Set(pendingDue.map((entry) => entry.key));
  // A card due inside the grace window that was never scheduled (for example,
  // added or edited after its due time) gets an immediate notification.
  const dueNow = planDueNowSchedule(input.items, input.now, {
    sentKeys,
    limit: Math.max(0, DUE_SCHEDULE_LIMIT - pendingDue.length),
  }).filter((entry) => !pendingDueKeys.has(entry.key) && !previousKeys.has(entry.key));
  const future = planDueSchedule(input.items, input.now, {
    notify: true,
    limit: Math.max(0, DUE_SCHEDULE_LIMIT - pendingDue.length - dueNow.length),
    sentKeys,
  });
  const desired = [...pendingDue, ...dueNow, ...future].sort(
    (a, b) => a.scheduledAt - b.scheduledAt || a.key.localeCompare(b.key),
  );
  // Due cards no longer held by the OS fired while the app was closed.
  const fired = previous.entries.filter(
    (entry) =>
      entry.scheduledAt <= nowMs &&
      activeKeys.has(entry.key) &&
      !matchesPending(entry),
  );
  const canceledIds = new Set<number>();

  try {
    await ensureActionTypes(plugin);
    const plan = planNativeScheduleSync(desired, pending);
    if (plan.toCancelIds.length > 0) {
      await plugin.cancel({ notifications: plan.toCancelIds.map((id) => ({ id })) });
      for (const id of plan.toCancelIds) canceledIds.add(id);
    }
    if (plan.toSchedule.length > 0) {
      await plugin.schedule({
        notifications: plan.toSchedule.map(buildNativeReminderNotification) as unknown as LocalNotificationSchema[],
      });
    }
    saveDueScheduleState({ version: 1, entries: desired });
    return { platform, ready: true, permission, fired };
  } catch (error) {
    console.warn("[daystack] Could not schedule background reminders.", error);
    saveDueScheduleState({
      version: 1,
      entries: previous.entries.filter(
        (entry) =>
          !canceledIds.has(entry.id) &&
          (entry.scheduledAt > nowMs || matchesPending(entry)),
      ),
    });
    return { platform, ready: false, permission, fired };
  }
}

/**
 * Subscribes to OS notification taps and actions. The Capacitor listener retains
 * cold-start actions until this listener is attached.
 */
export function subscribeNativeReminderActions(
  handler: (event: NativeReminderActionEvent) => void,
): () => void {
  if (!getNativeReminderPlatform()) return () => undefined;
  let disposed = false;
  let handle: PluginListenerHandle | null = null;
  void (async () => {
    try {
      const plugin = await loadNativeLocalNotifications();
      const attached = await plugin.addListener("localNotificationActionPerformed", (event) => {
        const parsed = parseNativeReminderActionEvent(event.actionId, event.notification?.extra);
        if (parsed) handler(parsed);
      });
      if (disposed) {
        void Promise.resolve(attached.remove()).catch(() => undefined);
        return;
      }
      handle = attached;
    } catch (error) {
      console.warn("[daystack] Could not listen for reminder actions.", error);
    }
  })();
  return () => {
    disposed = true;
    if (handle) {
      void Promise.resolve(handle.remove()).catch(() => undefined);
      handle = null;
    }
  };
}
