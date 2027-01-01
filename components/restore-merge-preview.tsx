import { formatShortDate } from "@/lib/dates";
import {
  SHOPPING_TRIP_ARCHIVE_LIMIT,
  mergeShoppingTripArchives,
  shoppingTripArchiveEntryLine,
  type ShoppingTripArchive,
  type ShoppingTripMergeRow,
} from "@/lib/shopping-trip-archive";
import {
  WEEK_DIGEST_ARCHIVE_LIMIT,
  mergeWeekDigestArchives,
  type WeekDigestArchive,
  type WeekDigestMergeRow,
} from "@/lib/week-digest-archive";

interface MergeRow {
  id: string;
  title: string;
  detail: string;
}

const SOURCE_LABELS = { device: "This device", backup: "Backup", both: "In both" } as const;

function Rows({ rows }: { rows: MergeRow[] }) {
  return (
    <ul className="mt-1 space-y-1">
      {rows.map((row) => (
        <li key={row.id} className="break-words text-[11px] leading-snug text-ink">
          <span className="font-semibold">{row.title}</span>
          <span className="text-muted"> · {row.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** Shows which saved rows a merge keeps and which older ones do not fit. Writes nothing. */
function MergePreview({ noun, limit, kept, dropped }: { noun: string; limit: number; kept: MergeRow[]; dropped: MergeRow[] }) {
  const total = kept.length + dropped.length;
  return (
    <div role="group" aria-label={`${noun[0]!.toUpperCase()}${noun.slice(1)}s after merge`} className="mt-2.5 border-t border-line/70 pt-2.5">
      <p role="status" className="text-[11px] font-bold text-ink">
        {total === 0
          ? `No ${noun}s to merge.`
          : dropped.length === 0
            ? `All ${total} ${total === 1 ? `${noun} fits` : `${noun}s fit`}.`
            : `${kept.length} of ${total} ${noun}s fit. The ${limit} newest stay.`}
      </p>
      {kept.length > 0 ? <Rows rows={kept} /> : null}
      {dropped.length > 0 ? (
        <>
          <p className="mt-2 text-[11px] font-bold text-warn">Will not be kept ({dropped.length})</p>
          <Rows rows={dropped} />
        </>
      ) : null}
    </div>
  );
}

function tripRow({ entry, source }: ShoppingTripMergeRow): MergeRow {
  return {
    id: entry.id,
    title: formatShortDate(new Date(entry.completedAt)),
    detail: `${shoppingTripArchiveEntryLine(entry)} · ${SOURCE_LABELS[source]}`,
  };
}

function digestRow({ entry, source, copy }: WeekDigestMergeRow): MergeRow {
  const chosen = copy ? `, using the ${copy === "device" ? "copy on this device" : "backup copy"}` : "";
  return {
    id: entry.id,
    title: entry.digest.rangeLabel,
    detail: `saved ${formatShortDate(new Date(entry.savedAt))} · ${SOURCE_LABELS[source]}${chosen}`,
  };
}

export function ShoppingTripMergePreview({ device, backup }: { device: ShoppingTripArchive; backup: ShoppingTripArchive }) {
  const { kept, dropped } = mergeShoppingTripArchives(device, backup);
  return <MergePreview noun="trip" limit={SHOPPING_TRIP_ARCHIVE_LIMIT} kept={kept.map(tripRow)} dropped={dropped.map(tripRow)} />;
}

export function WeekDigestMergePreview({ device, backup }: { device: WeekDigestArchive; backup: WeekDigestArchive }) {
  const { kept, dropped } = mergeWeekDigestArchives(device, backup);
  return <MergePreview noun="digest" limit={WEEK_DIGEST_ARCHIVE_LIMIT} kept={kept.map(digestRow)} dropped={dropped.map(digestRow)} />;
}
