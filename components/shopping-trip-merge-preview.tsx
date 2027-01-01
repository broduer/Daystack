import { formatShortDate } from "@/lib/dates";
import {
  SHOPPING_TRIP_ARCHIVE_LIMIT,
  mergeShoppingTripArchives,
  shoppingTripArchiveEntryLine,
  type ShoppingTripArchive,
  type ShoppingTripMergeRow,
} from "@/lib/shopping-trip-archive";

const SOURCE_LABELS: Record<ShoppingTripMergeRow["source"], string> = {
  device: "This device",
  backup: "Backup",
  both: "In both",
};

function TripRows({ rows }: { rows: ShoppingTripMergeRow[] }) {
  return (
    <ul className="mt-1 space-y-1">
      {rows.map(({ entry, source }) => (
        <li key={entry.id} className="text-[11px] leading-snug text-ink">
          <span className="font-semibold">{formatShortDate(new Date(entry.completedAt))}</span>
          <span className="text-muted"> · {shoppingTripArchiveEntryLine(entry)} · {SOURCE_LABELS[source]}</span>
        </li>
      ))}
    </ul>
  );
}

/** Shows which trips a merge keeps and which older ones do not fit. Writes nothing. */
export function ShoppingTripMergePreview({ device, backup }: { device: ShoppingTripArchive; backup: ShoppingTripArchive }) {
  const { kept, dropped } = mergeShoppingTripArchives(device, backup);
  const total = kept.length + dropped.length;
  return (
    <div role="group" aria-label="Trips after merge" className="mt-2.5 border-t border-line/70 pt-2.5">
      <p role="status" className="text-[11px] font-bold text-ink">
        {dropped.length === 0
          ? `All ${total} ${total === 1 ? "trip fits" : "trips fit"}.`
          : `${kept.length} of ${total} trips fit. The ${SHOPPING_TRIP_ARCHIVE_LIMIT} newest stay.`}
      </p>
      {kept.length > 0 ? <TripRows rows={kept} /> : null}
      {dropped.length > 0 ? (
        <>
          <p className="mt-2 text-[11px] font-bold text-warn">Will not be kept ({dropped.length})</p>
          <TripRows rows={dropped} />
        </>
      ) : null}
    </div>
  );
}
