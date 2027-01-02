import { afterEach, describe, expect, it, vi } from "vitest";
import { createDailyCopyStore, parseDailyCopy, shouldSaveDailyCopy, type DailyCopyStorage } from "../lib/daily-copy";

const TODAY = new Date(2027, 0, 2, 9);
const YESTERDAY = new Date(2027, 0, 1, 23, 59);
const mine = [{ source: "text" as const }];
const copy = (savedAt: Date, held = false) => ({ savedAt: savedAt.toISOString(), cards: 3, ...(held ? { held: true } : {}) });

function memoryStorage(initial: unknown = undefined): DailyCopyStorage & { value: unknown } {
  const storage = {
    value: initial,
    get: async () => storage.value,
    put: async (next: unknown) => { storage.value = next; },
    remove: async () => { storage.value = undefined; },
  };
  return storage;
}

afterEach(() => { vi.restoreAllMocks(); });

describe("the daily copy", () => {
  it("is due once each calendar day", () => {
    expect(shouldSaveDailyCopy(null, mine, false, TODAY)).toBe(true);
    expect(shouldSaveDailyCopy(copy(YESTERDAY), mine, false, TODAY)).toBe(true);
    expect(shouldSaveDailyCopy(copy(new Date(2027, 0, 2, 0, 1)), mine, false, TODAY)).toBe(false);
  });

  it("never replaces a copy with damaged, empty, or demo data, or while it is held", () => {
    expect(shouldSaveDailyCopy(copy(YESTERDAY), mine, true, TODAY)).toBe(false);
    expect(shouldSaveDailyCopy(copy(YESTERDAY), [], false, TODAY)).toBe(false);
    expect(shouldSaveDailyCopy(null, [{ source: "demo" }], false, TODAY)).toBe(false);
    expect(shouldSaveDailyCopy(copy(YESTERDAY, true), mine, false, TODAY)).toBe(false);
  });

  it("holds the old copy until it is released", async () => {
    const storage = memoryStorage({ ...copy(YESTERDAY), text: "old" });
    const changed = vi.fn();
    const store = createDailyCopyStore(() => storage, changed);
    expect(await store.hold()).toBe(true);
    const save = () => store.saveIfDue({ items: mine, damaged: false, now: TODAY, build: () => "new" });
    expect(await save()).toBe(false);
    expect((await store.read())?.text).toBe("old");
    await store.release();
    expect(await save()).toBe(true);
    expect(await store.read()).toEqual({ savedAt: TODAY.toISOString(), cards: 1, text: "new" });
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("does not let a save bring data back after a clear", async () => {
    const storage = memoryStorage();
    const store = createDailyCopyStore(() => storage);
    void store.saveIfDue({ items: mine, damaged: false, now: TODAY, build: () => "private" });
    await store.clear();
    expect(storage.value).toBeUndefined();
  });

  it("carries on when storage fails or the build is skipped", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const storage = memoryStorage({ ...copy(YESTERDAY), text: "old" });
    const store = createDailyCopyStore(() => storage);
    expect(await store.saveIfDue({ items: mine, damaged: false, now: TODAY, build: () => null })).toBe(false);
    expect(await store.saveIfDue({ items: mine, damaged: false, now: TODAY, build: () => { throw new Error("Blocked"); } })).toBe(false);
    expect((await store.read())?.text).toBe("old");
    expect(await createDailyCopyStore(() => null).read()).toBeNull();
  });

  it("rejects a copy it cannot trust", () => {
    for (const value of [undefined, null, "x", {}, { savedAt: "nope", cards: 1, text: "x" }, { ...copy(TODAY), text: "" }]) expect(parseDailyCopy(value)).toBeNull();
  });
});
