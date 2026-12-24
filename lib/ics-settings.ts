import { z } from "zod";
import { normalizeReminderMinutes, type ReminderOffset } from "./ics";

export const CALENDAR_STORAGE_KEY = "daystack:ics:v1";

export interface CalendarSettings {
  version: 1;
  reminderMinutes: ReminderOffset;
}

export function defaultCalendarSettings(): CalendarSettings {
  return { version: 1, reminderMinutes: 0 };
}

export const calendarReminderBackupSchema = z.union([
  z.literal(0),
  z.literal(60),
  z.literal(1440),
  z.literal(4320),
  z.literal(10080),
]);

const calendarSettingsSchema = z.object({
  version: z.literal(1),
  reminderMinutes: z.number().finite(),
});

/** Restores saved calendar export settings. Unknown or broken values fall back to no reminder. */
export function parseCalendarSettings(raw: string | null): CalendarSettings {
  if (!raw) return defaultCalendarSettings();
  try {
    const parsed = calendarSettingsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return defaultCalendarSettings();
    return { version: 1, reminderMinutes: normalizeReminderMinutes(parsed.data.reminderMinutes) };
  } catch {
    return defaultCalendarSettings();
  }
}

export function serializeCalendarSettings(settings: CalendarSettings): string {
  return JSON.stringify({
    version: 1,
    reminderMinutes: normalizeReminderMinutes(settings.reminderMinutes),
  });
}
