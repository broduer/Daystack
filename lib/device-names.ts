import { readBrowserStorageValue } from "./browser-storage";
import { writeLocalStorageValue } from "./storage-write";

export const DEVICE_NAMES_STORAGE_KEY = "daystack:device-names:v1";
export const DEVICE_NAME_MAX_LENGTH = 30;
const MAX_OTHERS = 20;
const DEVICE_MARK = /^[a-z0-9]{8,40}$/;

export interface DeviceNames {
  /** This device's own name, which its folder files carry. */
  own: string;
  others: { id: string; name: string; /** True when the person chose the name on this device. */ chosen: boolean }[];
}

/** One line of plain text. Invisible and direction characters go, because names also come from files. */
export function cleanDeviceName(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.slice(0, 200).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, " ").replace(/\s+/g, " ").trim();
  return [...text].slice(0, DEVICE_NAME_MAX_LENGTH).join("").trim();
}

export function parseDeviceNames(raw: string | null): DeviceNames {
  try {
    const value = JSON.parse(raw ?? "") as { own?: unknown; others?: unknown } | null;
    const seen = new Set<string>();
    const others = (Array.isArray(value?.others) ? value.others : []).flatMap((entry: { id?: unknown; name?: unknown; chosen?: unknown } | null) => {
      const name = cleanDeviceName(entry?.name);
      if (!name || typeof entry?.id !== "string" || !DEVICE_MARK.test(entry.id) || seen.has(entry.id)) return [];
      seen.add(entry.id);
      return [{ id: entry.id, name, chosen: entry.chosen === true }];
    });
    return { own: cleanDeviceName(value?.own), others: others.slice(0, MAX_OTHERS) };
  } catch {
    return { own: "", others: [] };
  }
}

/** Names this device. An empty name removes it. */
export function withOwnName(names: DeviceNames, name: string): DeviceNames {
  return { ...names, own: cleanDeviceName(name) };
}

/** A name the person chose here stays when the other device calls itself something else. An empty name removes it. */
export function withOtherName(names: DeviceNames, id: string, name: string, chosen: boolean): DeviceNames {
  const clean = cleanDeviceName(name);
  const current = names.others.find((entry) => entry.id === id);
  if (!DEVICE_MARK.test(id) || (!chosen && (!clean || current?.chosen || current?.name === clean))) return names;
  const rest = names.others.filter((entry) => entry.id !== id);
  return { ...names, others: clean ? [{ id, name: clean, chosen }, ...rest].slice(0, MAX_OTHERS) : rest };
}

/** The saved name of another device, or an empty text. */
export function otherDeviceName(names: DeviceNames, id: string | null | undefined): string {
  return names.others.find((entry) => entry.id === id)?.name ?? "";
}

export function readDeviceNames(): DeviceNames {
  return parseDeviceNames(readBrowserStorageValue(DEVICE_NAMES_STORAGE_KEY));
}

export function saveDeviceNames(names: DeviceNames): boolean {
  return writeLocalStorageValue(DEVICE_NAMES_STORAGE_KEY, JSON.stringify({ version: 1, ...names }), { warnLabel: "[daystack] Could not save the device name." });
}
