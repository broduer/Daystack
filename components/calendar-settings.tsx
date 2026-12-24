"use client";

import * as React from "react";
import { Bell } from "lucide-react";
import { Select } from "@/components/ui/input";
import {
  REMINDER_LABELS,
  REMINDER_OFFSETS,
  normalizeReminderMinutes,
  type ReminderOffset,
} from "@/lib/ics";
import {
  CALENDAR_STORAGE_KEY,
  defaultCalendarSettings,
  parseCalendarSettings,
  serializeCalendarSettings,
} from "@/lib/ics-settings";

interface CalendarSettingsValue {
  hydrated: boolean;
  reminderMinutes: ReminderOffset;
  setReminderMinutes: (minutes: number) => void;
}

const CalendarSettingsContext = React.createContext<CalendarSettingsValue | null>(null);

export function useCalendarSettings(): CalendarSettingsValue {
  const context = React.useContext(CalendarSettingsContext);
  if (!context) throw new Error("useCalendarSettings must be used inside CalendarSettingsProvider");
  return context;
}

export function CalendarSettingsProvider({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = React.useState(false);
  const [reminderMinutes, setReminderState] = React.useState<ReminderOffset>(0);
  const valueRef = React.useRef<ReminderOffset>(reminderMinutes);

  const commit = React.useCallback((next: ReminderOffset) => {
    valueRef.current = next;
    setReminderState(next);
  }, []);

  // Load the saved reminder offset once after mount.
  React.useEffect(() => {
    let loaded = defaultCalendarSettings();
    try {
      loaded = parseCalendarSettings(window.localStorage.getItem(CALENDAR_STORAGE_KEY));
    } catch {
      loaded = defaultCalendarSettings();
    }
    valueRef.current = loaded.reminderMinutes;
    setReminderState(loaded.reminderMinutes);
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        CALENDAR_STORAGE_KEY,
        serializeCalendarSettings({ version: 1, reminderMinutes }),
      );
    } catch (error) {
      console.warn("[daystack] Could not save calendar settings.", error);
    }
  }, [reminderMinutes, hydrated]);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CALENDAR_STORAGE_KEY) return;
      commit(parseCalendarSettings(event.newValue).reminderMinutes);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit]);

  const setReminderMinutes = React.useCallback(
    (value: number) => {
      const next = normalizeReminderMinutes(value, valueRef.current);
      if (next === valueRef.current) return;
      commit(next);
    },
    [commit],
  );

  const value = React.useMemo<CalendarSettingsValue>(
    () => ({ hydrated, reminderMinutes, setReminderMinutes }),
    [hydrated, reminderMinutes, setReminderMinutes],
  );

  return <CalendarSettingsContext.Provider value={value}>{children}</CalendarSettingsContext.Provider>;
}

export function CalendarReminderCard() {
  const { reminderMinutes, setReminderMinutes } = useCalendarSettings();
  return (
    <section
      aria-labelledby="calendar-reminder-title"
      className="rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink">
          <Bell className="h-4 w-4" strokeWidth={1.9} />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Calendar reminders</p>
          <h2
            id="calendar-reminder-title"
            className="mt-2 font-display text-xl font-semibold leading-tight tracking-[-0.02em] text-ink"
          >
            Get a nudge before it is due.
          </h2>
        </div>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Adds an alarm to every event in your .ics exports, for due dates and expiry dates alike. Off by default.
      </p>
      <label htmlFor="calendar-reminder-select" className="mt-4 block text-xs font-semibold tracking-wide text-muted">
        Remind me
      </label>
      <Select
        id="calendar-reminder-select"
        value={reminderMinutes}
        onChange={(event) => setReminderMinutes(Number(event.target.value))}
        className="mt-1.5 h-11 rounded-2xl py-0 text-sm"
      >
        {REMINDER_OFFSETS.map((offset) => (
          <option key={offset} value={offset}>
            {REMINDER_LABELS[offset]}
          </option>
        ))}
      </Select>
      <p className="mt-2 text-[11px] leading-relaxed text-faint">
        Reminders live inside the downloaded file. Your calendar app shows the alarm once you import it.
      </p>
    </section>
  );
}
