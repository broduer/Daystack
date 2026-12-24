import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useReviewStore } from "../components/use-review-store";
import { createReviewStore, type ReviewStore } from "../lib/review-store";
import { REVIEW_MOVE_LOG_STORAGE_KEY } from "../lib/review-log";
import { serializeReviewMoveLog } from "../lib/review-log";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const RAW = serializeReviewMoveLog([
  {
    id: "move-1",
    movedAt: NOW.toISOString(),
    itemId: "bill",
    itemTitle: "Electric bill",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  },
]);

function Probe({ store }: { store: ReviewStore }) {
  const review = useReviewStore(store);
  return React.createElement(
    "p",
    null,
    `${review.hydrated}:${review.entries.length}:${review.entries[0]?.itemTitle ?? ""}:${typeof review.setEntries}:${typeof review.clearLocal}`,
  );
}

describe("useReviewStore hook", () => {
  it("renders the provided store snapshot and its actions", () => {
    const data = new Map<string, string>([[REVIEW_MOVE_LOG_STORAGE_KEY, RAW]]);
    const store = createReviewStore({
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

  it("renders an empty review log before hydration", () => {
    const store = createReviewStore({ storage: null });
    const html = renderToStaticMarkup(React.createElement(Probe, { store }));
    expect(html).toContain("false:0::function:function");
  });
});
