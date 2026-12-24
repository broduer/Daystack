import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useReminderStore } from "../components/use-reminder-store";
import { createReminderStore, type ReminderStore } from "../lib/reminder-store";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
} from "../lib/reminder-history";

const DUE_AT = new Date(2026, 11, 24, 17, 0, 0).toISOString();
const RAW = serializeReminderHistory([
  {
    id: reminderOccurrenceId("bill-1", DUE_AT),
    itemId: "bill-1",
    itemTitle: "Electric bill",
    dueAt: DUE_AT,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(2026, 11, 24, 17, 0, 5).toISOString(),
  },
]);

function Probe({ store }: { store: ReminderStore }) {
  const reminders = useReminderStore(store);
  return React.createElement(
    "p",
    null,
    `${reminders.hydrated}:${reminders.entries.length}:${reminders.entries[0]?.itemTitle ?? ""}:${typeof reminders.setEntries}:${typeof reminders.clearLocal}`,
  );
}

describe("useReminderStore hook", () => {
  it("renders the provided store snapshot and its actions", () => {
    const data = new Map<string, string>([[REMINDER_HISTORY_STORAGE_KEY, RAW]]);
    const store = createReminderStore({
      storage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => {
          data.set(key, value);
        },
      },
    });
    store.hydrate();
    const html = renderToStaticMarkup(React.createElement(Probe, { store }));
    expect(html).toContain("true:1:Electric bill:function:function");
  });

  it("renders empty reminder history before hydration", () => {
    const store = createReminderStore({ storage: null });
    const html = renderToStaticMarkup(React.createElement(Probe, { store }));
    expect(html).toContain("false:0::function:function");
  });
});
