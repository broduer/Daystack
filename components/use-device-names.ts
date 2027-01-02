"use client";

import { useStoredValue } from "@/components/use-stored-value";
import { notifyBrowserStorageKey, readBrowserStorageValue } from "@/lib/browser-storage";
import {
  DEVICE_NAMES_STORAGE_KEY,
  parseDeviceNames,
  readDeviceNames,
  saveDeviceNames,
  withOtherName,
  withOwnName,
  type DeviceNames,
} from "@/lib/device-names";

const NO_NAMES: DeviceNames = { own: "", others: [] };

export function useDeviceNames(): DeviceNames {
  return useStoredValue(DEVICE_NAMES_STORAGE_KEY, parseDeviceNames) ?? NO_NAMES;
}

function change(next: (names: DeviceNames) => DeviceNames): boolean {
  const names = readDeviceNames();
  const changed = next(names);
  if (changed === names) return true;
  if (!saveDeviceNames(changed)) return false;
  notifyBrowserStorageKey(DEVICE_NAMES_STORAGE_KEY, readBrowserStorageValue(DEVICE_NAMES_STORAGE_KEY));
  return true;
}

export const nameThisDevice = (name: string) => change((names) => withOwnName(names, name));
export const nameOtherDevice = (id: string, name: string) => change((names) => withOtherName(names, id, name, true));
/** Keeps the name another device gave itself, unless the person chose one here. */
export const learnDeviceName = (id: string | null | undefined, name: string | undefined) => {
  if (id && name) change((names) => withOtherName(names, id, name, false));
};
