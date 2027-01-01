"use client";

import * as React from "react";
import { notifyBrowserStorageKey, readBrowserStorageValue } from "@/lib/browser-storage";
import { writeLocalStorageValue } from "@/lib/storage-write";
import { uid } from "@/lib/utils";
import { deepEqual } from "@/lib/deep-equal";
import type { WeekDigest } from "@/lib/week-digest";
import {
  emptyWeekDigestArchive,
  normalizeWeekDigestArchive,
  parseWeekDigestArchive,
  removeWeekDigestFromArchive,
  saveWeekDigestToArchive,
  serializeWeekDigestArchive,
  WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
  type WeekDigestArchive,
} from "@/lib/week-digest-archive";

/**
 * Local archive of the last four weekly digests. It stays in this browser,
 * syncs across tabs, and never makes a network call.
 */
export function useWeekDigestArchive() {
  const [archive, setArchive] = React.useState<WeekDigestArchive>(() => emptyWeekDigestArchive());
  const archiveRef = React.useRef(archive);

  const apply = React.useCallback((next: WeekDigestArchive) => {
    archiveRef.current = next;
    setArchive(next);
  }, []);

  React.useEffect(() => {
    apply(parseWeekDigestArchive(readBrowserStorageValue(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== WEEK_DIGEST_ARCHIVE_STORAGE_KEY) return;
      apply(parseWeekDigestArchive(readBrowserStorageValue(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [apply]);

  const persist = React.useCallback(
    (next: WeekDigestArchive): boolean => {
      const normalized = normalizeWeekDigestArchive(next);
      if (!deepEqual(normalized, next)) return false;
      const raw = serializeWeekDigestArchive(normalized);
      const ok = writeLocalStorageValue(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, raw, {
        warnLabel: "[daystack] Could not save the week digest archive.",
      });
      if (!ok) return false;
      apply(next);
      notifyBrowserStorageKey(WEEK_DIGEST_ARCHIVE_STORAGE_KEY, raw);
      return true;
    },
    [apply],
  );

  const saveDigest = React.useCallback(
    (digest: WeekDigest, now: Date) => {
      const outcome = saveWeekDigestToArchive(archiveRef.current, digest, now, uid());
      if (!persist(outcome.archive)) return null;
      return {
        entry: outcome.entry,
        replaced: outcome.replaced,
        count: outcome.archive.entries.length,
      };
    },
    [persist],
  );

  const removeDigest = React.useCallback(
    (id: string): boolean => persist(removeWeekDigestFromArchive(archiveRef.current, id)),
    [persist],
  );

  const restoreArchive = React.useCallback(
    (previous: WeekDigestArchive, expected: WeekDigestArchive): boolean => {
      const current = parseWeekDigestArchive(readBrowserStorageValue(WEEK_DIGEST_ARCHIVE_STORAGE_KEY));
      if (!deepEqual(current, expected)) return false;
      return persist(normalizeWeekDigestArchive(previous));
    },
    [persist],
  );

  return { archive, saveDigest, removeDigest, restoreArchive };
}
