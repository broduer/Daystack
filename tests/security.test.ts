import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POST } from "../app/api/parse/route";
import { readBrokenBackup } from "../lib/broken-backup";
import { coversIngredient } from "../lib/cook-first";
import { EMPTY_RESTORE_KEPT_UNDOS, parseRestoreUndo, serializeRestoreUndo } from "../lib/restore-undo";
import { restoreKeptUndoCopyMeta } from "../lib/kept-undo-catalog";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import nextConfig from "../next.config";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2027, 0, 2, 9);
const state = { items: [makeScenarioItem(NOW, { id: "a", title: "Milk" })], reset: emptyReset(NOW) };

describe("a hostile backup file", () => {
  it("cannot change built-in objects or carry Undo copies", () => {
    const file = JSON.parse(serializeBackup(state, NOW)) as Record<string, unknown>;
    const text = JSON.stringify({
      ...file,
      shoppingOrder: { version: 1, enabled: true, assignments: { a: "dairy" } },
      undo: { "daystack:restore-undo:v1": "x" },
      "daystack:item-delete-undo:v1": "x",
    }).replace('"assignments":{', '"assignments":{"__proto__":{"polluted":true},"constructor":"dairy",').replace("{", '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},');
    const parsed = parseBackup(text, NOW);
    readBrokenBackup(text, NOW);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(JSON.stringify(parsed ?? {})).not.toContain("undo:v1");
  });

  it("never holds this device's Undo copies", () => {
    expect(serializeBackup(state, NOW, { device: "aaaaaaaaaaaa" })).not.toContain("-undo:");
  });

  it("is read in a moment, however it is built", () => {
    const head = '{\n  "version": 6,\n  "exportedAt": "x",';
    for (const text of [
      `${head}\n  "items": [${"\n    {".repeat(200_000)}`,
      `{"exportedAt":"x",${'"items":[{"a":1},'.repeat(100_000)}`,
      `${head}${'\n  "items": [],'.repeat(100_000)}`,
      `{"exportedAt"${" ".repeat(1_000_000)}`,
    ]) {
      const started = performance.now();
      readBrokenBackup(text, NOW);
      expect(performance.now() - started).toBeLessThan(3000);
    }
  }, 20_000);
});

describe("the Undo copy of a restore", () => {
  const record = {
    savedAt: NOW.toISOString(),
    snapshot: { ...state, sections: null as never },
    keptUndos: EMPTY_RESTORE_KEPT_UNDOS,
  };
  const sections = (() => {
    const p = parseBackup(serializeBackup(state, NOW), NOW)!;
    const { version: _version, items: _items, reset: _reset, ...rest } = p;
    void [_version, _items, _reset];
    return rest;
  })();

  it("remembers and says that it holds another device's data", () => {
    const full = { ...record, snapshot: { ...state, sections: sections as never }, holdsOther: true };
    const loaded = parseRestoreUndo(serializeRestoreUndo(full), NOW)!;
    expect(loaded.holdsOther).toBe(true);
    expect(loaded.replacedByOther).toBeUndefined();
    expect(restoreKeptUndoCopyMeta({ cardCount: 1, holdsOther: true }).notice.message).toContain("with data from another device");
    expect(restoreKeptUndoCopyMeta({ cardCount: 1 }).notice.message).toBe("Restore backup (1 card) is kept for Undo for 24 hours.");
  });
});

describe("the web server", () => {
  it("sends a policy that keeps outside code, connections, and frames out", async () => {
    const [rule] = await nextConfig.headers!();
    const policy = rule!.headers.find((header) => header.key === "Content-Security-Policy")!.value;
    expect(rule!.source).toBe("/:path*");
    for (const part of ["default-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-src 'none'", "form-action 'self'"]) expect(policy.split("; ")).toContain(part);
    expect(policy).not.toContain("unsafe-eval");
  });

  it("refuses a parse request that another site could send without asking", async () => {
    const send = (type: string) => POST(new Request("http://localhost/api/parse", { method: "POST", headers: { "Content-Type": type }, body: '{"text":"Milk"}' }));
    expect((await send("text/plain")).status).toBe(415);
    expect((await send("application/json")).status).toBe(200);
  });

  it("opens only its own pages from a notification and keeps no shared text in saved pages", () => {
    const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    const rule = /\/\^.*?\/(?=\.test\(data\.url\))/.exec(source)![0];
    const own = new RegExp(rule.slice(1, -1));
    expect(["/?card=a", "/week", "//evil.example", "/\\evil.example", "https://evil.example"].map((url) => own.test(url))).toEqual([true, true, false, false, false]);
    expect(source).toContain("cache.put(url.pathname, copy)");
  });
});

describe("a missing ingredient", () => {
  it("is already covered by a matching food on the list", () => {
    expect(coversIngredient("Spinach", "Greens")).toBe(true);
    expect(coversIngredient(" greens ", "Greens")).toBe(true);
    expect(coversIngredient("Coconut milk", "Milk")).toBe(false);
    expect(coversIngredient("Soap", "Greens")).toBe(false);
  });
});
