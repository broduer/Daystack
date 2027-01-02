import { describe, expect, it } from "vitest";
import { BACKUP_HEADER_BYTES, parseBackupHeader } from "../lib/backup-folder-files";
import { checkBackupText, isBackupCheckDue, parseBackupCheck, type BackupCheckRecord } from "../lib/backup-check";
import { cleanDeviceName, otherDeviceName, parseDeviceNames, withOtherName, withOwnName } from "../lib/device-names";
import { restoreKeptUndoCopyMeta } from "../lib/kept-undo-catalog";
import { addDays } from "../lib/dates";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2027, 0, 2, 9);
const ID = "bbbbbbbbbbbb";
const none = { own: "", others: [] };

describe("device names", () => {
  it("are one short line without hidden characters", () => {
    expect(cleanDeviceName("  My\n\tphone\u202e\u200b  ")).toBe("My phone");
    expect([...cleanDeviceName("📱".repeat(60))]).toHaveLength(30);
    for (const bad of [null, 5, {}, "\u200b", "   "]) expect(cleanDeviceName(bad)).toBe("");
  });

  it("keep the name chosen here when the other device calls itself something else", () => {
    let names = withOtherName(none, ID, "Pixel", false);
    expect(otherDeviceName(names, ID)).toBe("Pixel");
    names = withOtherName(names, ID, "Phone", true);
    expect(withOtherName(names, ID, "Pixel 9", false)).toBe(names);
    expect(otherDeviceName(names, ID)).toBe("Phone");
    // Removed here, the device's own files do not bring the name back.
    names = withOtherName(names, ID, "", true);
    expect(otherDeviceName(names, ID)).toBe("");
    expect(withOtherName(names, ID, "Pixel 9", false)).toBe(names);
    expect(otherDeviceName(names, null)).toBe("");
    // The mark that a name was removed survives a reload.
    expect(parseDeviceNames(JSON.stringify(names))).toEqual(names);
    expect(withOtherName(names, ID, "", true)).toBe(names);
    // A device that was never named here still learns a name from its files.
    const learned = withOtherName(none, ID, "Pixel", false);
    expect(otherDeviceName(withOtherName(learned, ID, "Pixel 10", false), ID)).toBe("Pixel 10");
    // An empty name that was not chosen here is dropped.
    expect(parseDeviceNames(JSON.stringify({ others: [{ id: ID, name: "", chosen: false }] }))).toEqual(none);
  });

  it("read back safely from damaged storage", () => {
    for (const bad of [null, "", "{", "[]", "null", '{"others":{}}', '{"own":4,"others":[null,{"id":"x","name":"a"},{"id":"__proto__","name":"b"}]}']) expect(parseDeviceNames(bad)).toEqual(none);
    const saved = withOtherName(withOwnName(none, "Laptop"), ID, "Phone", true);
    expect(parseDeviceNames(JSON.stringify(saved))).toEqual(saved);
  });

  it("travel in the file header and do not change what a restore reads", () => {
    for (const deviceName of ["Phone", 'A "quoted" \\ name', "電話電話電話電話電話電話電話電話電話電話電話電話電話電話電話"]) {
      const text = serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { device: ID, deviceName });
      const head = new TextDecoder().decode(new TextEncoder().encode(text).slice(0, BACKUP_HEADER_BYTES));
      expect(parseBackupHeader(head)?.deviceName).toBe(deviceName);
      expect(parseBackup(text, NOW)).toEqual(parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW), NOW));
    }
    // A hand-made file says it without a device mark: a plain export never carries a name.
    expect(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, { deviceName: "Phone" })).not.toContain("Phone");
  });

  it("are used in the words for Undo", () => {
    expect(restoreKeptUndoCopyMeta({ cardCount: 1, holdsOther: true, otherName: "Phone" }).notice.message).toContain("with data from Phone");
    expect(restoreKeptUndoCopyMeta({ cardCount: 1, holdsOther: true }).notice.message).toContain("with data from another device");
  });
});

describe("the monthly check", () => {
  const items = [makeScenarioItem(NOW, { id: "a", title: "Milk" }), makeScenarioItem(NOW, { id: "b", title: "Bread", status: "done", completedAt: NOW.toISOString() })];
  const text = serializeBackup({ items, reset: emptyReset(NOW) }, NOW, { focusHistory: [] });

  it("says what a good file holds", () => {
    expect(checkBackupText(text, NOW)).toMatchObject({ result: "good" });
    expect(checkBackupText(text, NOW).holds).toMatch(/^2 cards \(1 open\) and \d+ other sections\./);
  });

  it("names a section that a good file could not save", () => {
    const part = serializeBackup({ items, reset: emptyReset(NOW) }, NOW, { unreadableSections: ["weekPlan"], weekDigestArchive: { entries: [] } as never, shoppingTripArchive: { entries: [] } as never });
    expect(checkBackupText(part, NOW).holds).toMatch(/Not in it: .*week plan/i);
  });

  it("does not call a cut off or foreign file good", () => {
    expect(checkBackupText(text.slice(0, text.length - 20), NOW)).toMatchObject({ result: "partial" });
    expect(checkBackupText(text.slice(0, text.length - 20), NOW).holds).toContain("2 cards");
    for (const bad of ["", "{}", "hello", "[1,2]"]) expect(checkBackupText(bad, NOW).result).toBe("bad");
  });

  it("is due after 30 days, and right away when the last file was not good", () => {
    const record: BackupCheckRecord = { checkedAt: NOW.toISOString(), result: "good", holds: "2 cards", file: "This device" };
    expect(isBackupCheckDue(null, NOW)).toBe(true);
    expect(isBackupCheckDue(record, addDays(NOW, 29))).toBe(false);
    expect(isBackupCheckDue(record, addDays(NOW, 31))).toBe(true);
    expect(isBackupCheckDue(record, addDays(NOW, -1))).toBe(true);
    expect(isBackupCheckDue({ ...record, result: "bad" }, NOW)).toBe(true);
    expect(parseBackupCheck(JSON.stringify(record))).toEqual(record);
    for (const bad of [null, "{", "{}", JSON.stringify({ ...record, result: "great" }), JSON.stringify({ ...record, checkedAt: "x" })]) expect(parseBackupCheck(bad)).toBeNull();
  });
});
