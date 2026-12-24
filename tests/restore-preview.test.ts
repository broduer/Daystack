import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RestorePreview } from "@/components/restore-preview";
import type { BackupRestorePreview } from "../lib/backup-preview";

const PREVIEW: BackupRestorePreview = {
  sections: [
    {
      id: "cards",
      label: "Cards",
      status: "changed",
      total: 4,
      groups: [
        {
          kind: "added",
          count: 2,
          items: [
            { id: "eggs", label: "Eggs", detail: "Food · open" },
            { id: "soap", label: "Soap" },
          ],
        },
        { kind: "removed", count: 1, items: [{ id: "bread", label: "Bread" }] },
        {
          kind: "changed",
          count: 1,
          items: [{ id: "milk", label: "Milk", detail: "Changed quantity" }],
        },
      ],
    },
    {
      id: "itemHistory",
      label: "Item history",
      status: "kept",
      total: 0,
      groups: [
        { kind: "added", count: 0, items: [] },
        { kind: "removed", count: 0, items: [] },
        { kind: "changed", count: 0, items: [] },
      ],
    },
    {
      id: "focusGoalMinutes",
      label: "Focus goal",
      status: "changed",
      total: 1,
      groups: [
        { kind: "added", count: 0, items: [] },
        { kind: "removed", count: 0, items: [] },
        {
          kind: "changed",
          count: 1,
          items: [{ id: "focus-goal", label: "Daily focus goal", detail: "25 min → 45 min" }],
        },
      ],
    },
  ],
  totals: { added: 2, removed: 1, changed: 2, total: 5 },
  changedSections: 2,
};

describe("RestorePreview component", () => {
  it("shows each changed section, group count, and item", () => {
    const markup = renderToStaticMarkup(React.createElement(RestorePreview, { preview: PREVIEW }));
    expect(markup).toContain("What will change");
    expect(markup).toContain("5 changes");
    expect(markup).toContain("Nothing is written until you press Restore backup");
    expect(markup).toContain("Cards");
    expect(markup).toContain("4 changes");
    expect(markup).toContain("Added (2)");
    expect(markup).toContain("Removed (1)");
    expect(markup).toContain("Changed (1)");
    expect(markup).toContain("Eggs");
    expect(markup).toContain("Food · open");
    expect(markup).toContain("Soap");
    expect(markup).toContain("Bread");
    expect(markup).toContain("Milk");
    expect(markup).toContain("Changed quantity");
    expect(markup).toContain("Focus goal");
    expect(markup).toContain("Daily focus goal");
    expect(markup).toContain("25 min → 45 min");
    // Kept sections are not listed as changes.
    expect(markup).not.toContain("Item history");
  });

  it("says when the file matches local data", () => {
    const markup = renderToStaticMarkup(
      React.createElement(RestorePreview, {
        preview: {
          sections: [
            {
              id: "cards",
              label: "Cards",
              status: "same",
              total: 0,
              groups: [
                { kind: "added", count: 0, items: [] },
                { kind: "removed", count: 0, items: [] },
                { kind: "changed", count: 0, items: [] },
              ],
            },
          ],
          totals: { added: 0, removed: 0, changed: 0, total: 0 },
          changedSections: 0,
        },
      }),
    );
    expect(markup).toContain("0 changes");
    expect(markup).toContain("No changes. The file matches what is already here.");
  });
});
