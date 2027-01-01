// @vitest-environment jsdom

import * as React from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { WeekDigestComparison } from "../components/week-digest-comparison";
import { buildWeekDigest } from "../lib/week-digest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("week digest comparison", () => {
  it("labels both periods and gives direction in text, with a keyboard-focusable summary", async () => {
    const digest = buildWeekDigest([], [], new Date(2027, 0, 5));
    const current = { ...digest, counts: { overdue: 2, dueThisWeek: 0, loopsClosed: 1, moveLog: 0 }, savings: 0.3 };
    const entry = {
      id: "saved",
      savedAt: "2027-01-04T12:00:00.000Z",
      digest: { ...digest, rangeLabel: "Dec 28 – Jan 3", madeLabel: "Jan 3", counts: { overdue: 1, dueThisWeek: 2, loopsClosed: 1, moveLog: 0 }, savings: 0.1 },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await React.act(async () => { root.render(React.createElement(WeekDigestComparison, { current, saved: entry })); });
    const details = container.querySelector("details")!;
    const summary = details.querySelector("summary")!;
    expect(summary.textContent).toContain("Compare with current digest");
    expect(summary.className).toContain("min-h-11");
    summary.focus();
    expect(document.activeElement).toBe(summary);
    await React.act(async () => { summary.click(); });
    expect(details.open).toBe(true);
    expect(details.textContent).toContain(`Current: ${current.rangeLabel} · made ${current.madeLabel}`);
    expect(details.textContent).toContain("Saved: Dec 28 – Jan 3 · made Jan 3");
    expect(details.textContent).toContain("Up 1");
    expect(details.textContent).toContain("Down 2");
    expect(details.textContent).toContain("Same");
    expect(details.textContent).toContain("Up $0.20");
    expect(details.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
    await React.act(async () => { root.unmount(); });
    container.remove();
  });
});
