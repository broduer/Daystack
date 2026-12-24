"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import {
  buildFocusPlan,
  createFocusSession,
  focusSessionKey,
  getFocusNotificationPermission,
  normalizeFocusMinutes,
  shouldFireFocusNotification,
  syncFocusSession,
  toggleFocusNotification,
  toggleFocusPause,
  type FocusNotificationPermission,
  type FocusSession,
} from "@/lib/focus";
import {
  FOCUS_STORAGE_KEY,
  defaultFocusState,
  parseFocusState,
  serializeFocusState,
  type FocusState,
} from "@/lib/focus-state";
import {
  FOCUS_LOG_STORAGE_KEY,
  appendFocusLogEntry,
  clearFocusHistory,
  focusLogEntryForSession,
  parseFocusLog,
  serializeFocusLog,
  type FocusLogEntry,
} from "@/lib/focus-log";
import type { KeptClearUndoInfo, KeptUndoOutcome } from "@/lib/kept-undo";
import {
  DEFAULT_FOCUS_GOAL_MINS,
  FOCUS_GOAL_STORAGE_KEY,
  normalizeFocusGoal,
  parseFocusGoal,
  serializeFocusGoal,
} from "@/lib/focus-goal";
import {
  getNativeReminderPlatform,
  requestNativeReminderPermission,
} from "@/lib/native-reminders";

interface FocusContextValue {
  hydrated: boolean;
  minutes: number;
  notify: boolean;
  active: boolean;
  session: FocusSession | null;
  cleared: boolean;
  /** Finished focus sessions, newest first. */
  history: FocusLogEntry[];
  /** Daily focus goal in minutes, saved on this device. */
  goalMinutes: number;
  setMinutes: (minutes: number) => void;
  setGoalMinutes: (minutes: number) => void;
  /** The last cleared focus history is kept for Undo for up to 24 hours. */
  focusHistoryUndo: KeptClearUndoInfo | null;
  clearHistory: () => void;
  /** Brings back the last cleared history and keeps newer sessions. */
  undoClearHistory: (expectedSavedAt?: string) => KeptUndoOutcome;
  /** Cleared time of the active focus-history copy, for its own toast Undo. */
  getFocusHistoryUndoToken: () => string | null;
  startFocus: (itemId: string, minutes?: number) => void;
  pauseOrResume: () => void;
  restartTimer: () => void;
  exitFocus: () => void;
  advanceFocus: (nextItemId: string | null) => void;
  toggleNotify: () => Promise<void>;
}

const FocusContext = React.createContext<FocusContextValue | null>(null);

export function useFocus(): FocusContextValue {
  const context = React.useContext(FocusContext);
  if (!context) throw new Error("useFocus must be used inside FocusProvider");
  return context;
}

export function FocusProvider({ children }: { children: React.ReactNode }) {
  const {
    items,
    hydrated: appHydrated,
    focusHistoryUndo,
    recordFocusHistoryClear,
    undoKeptCopy,
    getFocusHistoryUndoToken,
  } = useApp();
  const { toast } = useToast();
  const [state, setState] = React.useState<FocusState>(defaultFocusState);
  const [history, setHistory] = React.useState<FocusLogEntry[]>([]);
  const [goalMinutes, setGoalMinutesState] = React.useState(DEFAULT_FOCUS_GOAL_MINS);
  const [hydrated, setHydrated] = React.useState(false);
  const stateRef = React.useRef<FocusState>(state);
  const historyRef = React.useRef<FocusLogEntry[]>([]);
  const itemsRef = React.useRef(items);
  itemsRef.current = items;

  const replaceHistory = React.useCallback((next: FocusLogEntry[]) => {
    historyRef.current = next;
    setHistory(next);
  }, []);

  const commit = React.useCallback((next: FocusState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  // Records a finished session once. Early exits credit elapsed minutes and stamp now;
  // timer completions keep their real wall-clock deadline and full length.
  const recordFocusSession = React.useCallback(
    (session: FocusSession, options: { early?: boolean } = {}) => {
      const elapsedSec = Math.max(0, session.durationSec - session.secondsLeft);
      if (options.early && elapsedSec <= 0) return;
      const itemTitle = itemsRef.current.find((item) => item.id === session.itemId)?.title ?? null;
      const entry = focusLogEntryForSession(
        options.early ? { ...session, completedAt: Date.now() } : session,
        itemTitle,
      );
      replaceHistory(appendFocusLogEntry(historyRef.current, entry));
    },
    [replaceHistory],
  );

  // Load the saved focus session and preferences once after mount.
  React.useEffect(() => {
    let loaded = defaultFocusState();
    try {
      loaded = parseFocusState(window.localStorage.getItem(FOCUS_STORAGE_KEY), Date.now());
    } catch {
      loaded = defaultFocusState();
    }
    stateRef.current = loaded;
    setState(loaded);
    let loadedHistory: FocusLogEntry[] = [];
    try {
      loadedHistory = parseFocusLog(window.localStorage.getItem(FOCUS_LOG_STORAGE_KEY));
    } catch {
      loadedHistory = [];
    }
    replaceHistory(loadedHistory);
    let loadedGoal = DEFAULT_FOCUS_GOAL_MINS;
    try {
      loadedGoal = parseFocusGoal(window.localStorage.getItem(FOCUS_GOAL_STORAGE_KEY));
    } catch {
      loadedGoal = DEFAULT_FOCUS_GOAL_MINS;
    }
    setGoalMinutesState(loadedGoal);
    setHydrated(true);
  }, [replaceHistory]);

  // Persist on every change after hydration so navigation and reloads keep the session.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(FOCUS_STORAGE_KEY, serializeFocusState(state));
    } catch (error) {
      console.warn("[daystack] Could not save focus state.", error);
    }
  }, [state, hydrated]);

  // Persist the focus history after hydration so finished sessions survive reloads.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(FOCUS_LOG_STORAGE_KEY, serializeFocusLog(history));
    } catch (error) {
      console.warn("[daystack] Could not save focus history.", error);
    }
  }, [history, hydrated]);

  // Persist the daily goal after hydration, defaulting to 30 minutes.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal(goalMinutes));
    } catch (error) {
      console.warn("[daystack] Could not save focus goal.", error);
    }
  }, [goalMinutes, hydrated]);

  // Keep multiple tabs in sync.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === FOCUS_LOG_STORAGE_KEY) {
        replaceHistory(parseFocusLog(event.newValue));
        return;
      }
      if (event.key === FOCUS_GOAL_STORAGE_KEY) {
        setGoalMinutesState(parseFocusGoal(event.newValue));
        return;
      }
      if (event.key !== FOCUS_STORAGE_KEY) return;
      const parsed = parseFocusState(event.newValue, Date.now());
      stateRef.current = parsed;
      setState(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [replaceHistory]);

  // Keep the running timer synced with the wall clock across the whole app.
  React.useEffect(() => {
    if (!hydrated || !state.active || state.session?.status !== "running") return;
    const sync = () => {
      const current = stateRef.current;
      if (!current.active || !current.session || current.session.status !== "running") return;
      const nextSession = syncFocusSession(current.session, Date.now());
      if (nextSession !== current.session) commit({ ...current, session: nextSession });
    };
    sync();
    const timer = window.setInterval(sync, 250);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [hydrated, state.active, state.session?.status, commit]);

  const sessionKey =
    state.session && state.active ? focusSessionKey(state.session) : null;
  const sessionStatus = state.session?.status ?? null;

  // Completion alert: one in-app toast and, when the user turned it on, one system notification.
  React.useEffect(() => {
    if (!hydrated || !state.active || !sessionKey || sessionStatus !== "complete") return;
    const current = stateRef.current;
    if (current.notifiedSessionKey === sessionKey) return;
    const focusItem = items.find((item) => item.id === current.session?.itemId) ?? null;
    if (current.session) recordFocusSession(current.session);
    const permission = getFocusNotificationPermission();
    const body = focusItem
      ? `Finish ${focusItem.title} or snooze it for tomorrow.`
      : "Your focus timer is done.";
    if (
      shouldFireFocusNotification({
        notify: current.notify,
        permission,
        status: "complete",
        sessionKey,
        notifiedKey: current.notifiedSessionKey,
      })
    ) {
      try {
        const notification = new Notification("Time's up · Daystack", {
          body,
          tag: `daystack-focus-${sessionKey}`,
        });
        notification.onclick = () => {
          window.focus();
          notification.close();
        };
      } catch {
        // Some browsers block notifications here; the in-app toast still shows.
      }
    }
    commit({ ...current, notifiedSessionKey: sessionKey });
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      toast({ title: "Time's up", description: body, tone: "default" });
    }
  }, [hydrated, state.active, sessionKey, sessionStatus, state.notify, items, commit, toast, recordFocusSession]);

  // If the focused card disappears (for example, another tab closes or snoozes it),
  // move the timer to the next fitting card, or end the session when none remain.
  React.useEffect(() => {
    if (!hydrated || !appHydrated || !state.active || !state.session) return;
    const current = stateRef.current;
    if (!current.active || !current.session) return;
    const plan = buildFocusPlan(items, current.minutes, new Date());
    if (plan.eligible.some((entry) => entry.item.id === current.session?.itemId)) return;
    const next = plan.eligible[0] ?? null;
    if (next) {
      commit({
        ...current,
        session: createFocusSession(next.item.id, current.minutes),
        notifiedSessionKey: null,
      });
    } else {
      commit({
        ...current,
        active: false,
        session: null,
        cleared: true,
        notifiedSessionKey: null,
      });
    }
  }, [hydrated, appHydrated, items, state.active, state.session?.itemId, state.minutes, commit]);

  const setMinutes = React.useCallback(
    (value: number) => {
      const current = stateRef.current;
      const minutes = normalizeFocusMinutes(value, current.minutes);
      if (minutes === current.minutes) return;
      commit({ ...current, minutes, cleared: false });
    },
    [commit],
  );

  const setGoalMinutes = React.useCallback((value: number) => {
    setGoalMinutesState((current) => normalizeFocusGoal(value, current));
  }, []);

  const clearHistory = React.useCallback(() => {
    const snapshot = historyRef.current;
    if (snapshot.length === 0) return;
    recordFocusHistoryClear(snapshot);
    replaceHistory(clearFocusHistory(snapshot, true));
  }, [recordFocusHistoryClear, replaceHistory]);

  const undoClearHistory = React.useCallback(
    (expectedSavedAt?: string) => undoKeptCopy("focusHistory", expectedSavedAt),
    [undoKeptCopy],
  );

  const startFocus = React.useCallback(
    (itemId: string, overrideMinutes?: number) => {
      const current = stateRef.current;
      const minutes =
        overrideMinutes === undefined ? current.minutes : normalizeFocusMinutes(overrideMinutes, current.minutes);
      if (current.active && current.session) recordFocusSession(current.session, { early: true });
      commit({
        ...current,
        minutes,
        active: true,
        session: createFocusSession(itemId, minutes),
        cleared: false,
        notifiedSessionKey: null,
      });
    },
    [commit, recordFocusSession],
  );

  const pauseOrResume = React.useCallback(() => {
    const current = stateRef.current;
    if (!current.session) return;
    const nowMs = Date.now();
    const synced = syncFocusSession(current.session, nowMs);
    const nextSession = toggleFocusPause(synced, nowMs);
    if (nextSession === current.session) return;
    commit({ ...current, session: nextSession });
  }, [commit]);

  const restartTimer = React.useCallback(() => {
    const current = stateRef.current;
    if (!current.session) return;
    const minutes = Math.max(1, Math.round(current.session.durationSec / 60));
    commit({
      ...current,
      active: true,
      session: createFocusSession(current.session.itemId, minutes),
      notifiedSessionKey: null,
    });
  }, [commit]);

  const exitFocus = React.useCallback(() => {
    const current = stateRef.current;
    if (current.active && current.session) recordFocusSession(current.session, { early: true });
    commit({ ...current, active: false, session: null, cleared: false, notifiedSessionKey: null });
  }, [commit, recordFocusSession]);

  const advanceFocus = React.useCallback(
    (nextItemId: string | null) => {
      const current = stateRef.current;
      if (current.active && current.session) recordFocusSession(current.session, { early: true });
      if (nextItemId) {
        commit({
          ...current,
          active: true,
          session: createFocusSession(nextItemId, current.minutes),
          cleared: false,
          notifiedSessionKey: null,
        });
      } else {
        commit({ ...current, active: false, session: null, cleared: true, notifiedSessionKey: null });
      }
    },
    [commit, recordFocusSession],
  );

  const toggleNotify = React.useCallback(async () => {
    const current = stateRef.current;
    const native = getNativeReminderPlatform() !== null;
    if (current.notify) {
      commit({ ...current, notify: false });
      toast({
        title: "Reminders off",
        description: native
          ? "Timed card notifications are off. In-app reminders still show."
          : "Timed card notifications and the timer alert are off. The in-app focus reminder still shows.",
        tone: "default",
      });
      return;
    }
    if (native) {
      const nativePermission = await requestNativeReminderPermission();
      if (nativePermission === "granted") {
        commit({ ...stateRef.current, notify: true });
        toast({
          title: "Reminders on",
          description: "Daystack will alert you when a timed card is due, even when the app is closed.",
          tone: "success",
        });
      } else if (nativePermission === "denied") {
        toast({
          title: "Notifications are blocked",
          description: "Allow notifications for Daystack in your phone settings, or keep the in-app reminder.",
          tone: "danger",
        });
      } else if (nativePermission === "default") {
        toast({
          title: "Notification prompt dismissed",
          description:
            "Turn the switch on again and choose Allow to get due-time reminders, even when Daystack is closed.",
          tone: "default",
        });
      } else {
        toast({
          title: "Notifications are not supported",
          description: "This device did not allow local notifications. In-app reminders still show.",
          tone: "danger",
        });
      }
      return;
    }
    const permission: FocusNotificationPermission = getFocusNotificationPermission();
    const decision = toggleFocusNotification(false, permission);
    if (decision.notify) {
      commit({ ...current, notify: true });
      toast({
        title: "Reminders on",
        description: "Daystack will alert you when a timed card is due or a focus timer ends while the app is open.",
        tone: "success",
      });
      return;
    }
    if (
      decision.requestPermission &&
      typeof Notification !== "undefined" &&
      typeof Notification.requestPermission === "function"
    ) {
      try {
        const result = await Notification.requestPermission();
        if (result === "granted") {
          commit({ ...stateRef.current, notify: true });
          toast({
            title: "Reminders on",
            description: "Daystack will alert you when a timed card is due or a focus timer ends while the app is open.",
            tone: "success",
          });
        } else if (result === "denied") {
          toast({
            title: "Notifications are blocked",
            description: "Allow notifications for this site in your browser settings, or keep the in-app reminder.",
            tone: "danger",
          });
        } else {
          toast({
            title: "Notification prompt dismissed",
            description: "Turn the switch on again and choose Allow to get due-time and timer alerts. The in-app reminder still shows.",
            tone: "default",
          });
        }
      } catch {
        toast({
          title: "Could not turn on notifications",
          description: "This browser did not allow the request. Keep the in-app reminder instead.",
          tone: "danger",
        });
      }
      return;
    }
    toast({
      title: permission === "denied" ? "Notifications are blocked" : "Notifications are not supported",
      description:
        permission === "denied"
          ? "Allow notifications for this site in your browser settings, or keep the in-app reminder."
          : "This browser does not offer notifications. The in-app reminder still shows.",
      tone: "danger",
    });
  }, [commit, toast]);

  const value = React.useMemo<FocusContextValue>(
    () => ({
      hydrated,
      minutes: state.minutes,
      notify: state.notify,
      active: state.active,
      session: state.session,
      cleared: state.cleared,
      history,
      focusHistoryUndo,
      goalMinutes,
      setMinutes,
      setGoalMinutes,
      clearHistory,
      undoClearHistory,
      getFocusHistoryUndoToken,
      startFocus,
      pauseOrResume,
      restartTimer,
      exitFocus,
      advanceFocus,
      toggleNotify,
    }),
    [
      hydrated,
      state.minutes,
      state.notify,
      state.active,
      state.session,
      state.cleared,
      history,
      focusHistoryUndo,
      goalMinutes,
      setMinutes,
      setGoalMinutes,
      clearHistory,
      undoClearHistory,
      getFocusHistoryUndoToken,
      startFocus,
      pauseOrResume,
      restartTimer,
      exitFocus,
      advanceFocus,
      toggleNotify,
    ],
  );

  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}
