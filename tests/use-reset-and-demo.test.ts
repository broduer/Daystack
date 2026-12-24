import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useResetAndDemo } from "../components/use-reset-and-demo";
import { weekKey } from "../lib/dates";
import {
  demoPersistedState,
  emptyPersistedState,
  toggleResetStepState,
} from "../lib/reset-demo";
import { createSeedItems } from "../lib/seed";
import { emptyReset, type PersistedState } from "../lib/storage";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function makeState(overrides: Partial<PersistedState> = {}): PersistedState {
  return { items: [], reset: { weekKey: weekKey(NOW), done: [] }, ...overrides };
}

describe("reset and demo state helpers", () => {
  it("builds empty and demo states for the current week", () => {
    const empty = emptyPersistedState(NOW);
    expect(empty.items).toEqual([]);
    expect(empty.reset).toEqual(emptyReset(NOW));

    const demo = demoPersistedState(NOW);
    expect(demo.items.length).toBeGreaterThan(0);
    expect(demo.items).toEqual(createSeedItems(NOW));
    expect(demo.reset).toEqual(emptyReset(NOW));
  });

  it("toggles Sunday Reset steps and starts fresh when the week changes", () => {
    const state = makeState({ reset: { weekKey: weekKey(NOW), done: ["bills"] } });
    expect(toggleResetStepState(state, "meals", NOW).reset.done).toEqual(["bills", "meals"]);
    expect(toggleResetStepState(state, "bills", NOW).reset.done).toEqual([]);

    const oldWeek = makeState({ reset: { weekKey: "2020-01-05", done: ["bills", "meals"] } });
    const next = toggleResetStepState(oldWeek, "bills", NOW);
    expect(next.reset.weekKey).toBe(weekKey(NOW));
    expect(next.reset.done).toEqual(["bills"]);
    expect(oldWeek.reset.done).toEqual(["bills", "meals"]);
  });
});

describe("useResetAndDemo hook", () => {
  it("wires toggleResetStep, loadDemo, and resetAll to state and local cleanup", () => {
    const captured = { api: null as ReturnType<typeof useResetAndDemo> | null };
    const stateRef = { current: makeState() };
    const commits: PersistedState[] = [];
    let cleared = 0;

    function Probe() {
      const api = useResetAndDemo({
        stateRef,
        commit: (next) => {
          stateRef.current = next;
          commits.push(next);
        },
        clearLocalData: () => {
          cleared += 1;
        },
      });
      captured.api = api;
      return React.createElement("p", null, Object.keys(api).join(","));
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("toggleResetStep,loadDemo,resetAll");
    const api = captured.api;
    if (!api) throw new Error("hook did not render");

    api.toggleResetStep("bills");
    expect(stateRef.current.reset.done).toEqual(["bills"]);
    expect(commits).toHaveLength(1);
    api.toggleResetStep("bills");
    expect(stateRef.current.reset.done).toEqual([]);
    expect(commits).toHaveLength(2);

    const count = api.loadDemo();
    expect(count).toBeGreaterThan(0);
    expect(cleared).toBe(1);
    expect(stateRef.current.items).toHaveLength(count);
    expect(stateRef.current.reset).toEqual(emptyReset(new Date()));

    api.resetAll();
    expect(cleared).toBe(2);
    expect(stateRef.current.items).toEqual([]);
    expect(stateRef.current.reset).toEqual(emptyReset(new Date()));
  });
});
