import { describe, expect, it } from "vitest";
import { deepEqual } from "../lib/deep-equal";

describe("deepEqual", () => {
  it("compares nested objects independent of key order and ignores undefined fields", () => {
    expect(
      deepEqual(
        { a: 1, nested: { b: [1, { c: true }] } },
        { nested: { b: [1, { c: true }] }, a: 1, ignored: undefined },
      ),
    ).toBe(true);
    expect(deepEqual({ a: 1, nested: { b: [1, 2] } }, { a: 1, nested: { b: [1, 3] } })).toBe(false);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
  });
});
