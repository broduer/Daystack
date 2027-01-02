import { writeLocalStorageValue } from "./storage-write";
import { readBrowserStorageValue } from "./browser-storage";
import { uid } from "./utils";

export const DEVICE_ID_STORAGE_KEY = "daystack:device-id:v1";

/**
 * A random mark for this browser. It only goes into files saved to the backup
 * folder, and says nothing about the person or the device. Null when it cannot
 * be remembered, because a mark that changes would make own files look foreign.
 */
export function getDeviceId(): string | null {
  const saved = readBrowserStorageValue(DEVICE_ID_STORAGE_KEY);
  if (saved && /^[a-z0-9]{8,40}$/.test(saved)) return saved;
  const id = uid().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return writeLocalStorageValue(DEVICE_ID_STORAGE_KEY, id, { warnLabel: "[daystack] Could not save the device mark." }) ? id : null;
}
