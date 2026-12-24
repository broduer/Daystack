"use client";

import * as React from "react";
import { Bell, CalendarDays, FolderOpen, type LucideIcon } from "lucide-react";
import {
  loadConnectorContext,
  localConnectorInfo,
  type ConnectorId,
  type ConnectorSnapshot,
} from "@/lib/connectors";
import type { Item } from "@/lib/types";

const ICONS: Record<ConnectorId, LucideIcon> = {
  calendar: CalendarDays,
  files: FolderOpen,
  notifications: Bell,
};

const FALLBACK_CONNECTORS = localConnectorInfo();

/**
 * Small read-only view of the connector adapter. Renders instantly with local
 * defaults, then fills in live suggestions after mount. It never blocks the UI.
 */
export function ConnectorHelpers({ now, items }: { now: Date; items: Item[] }) {
  const [snapshot, setSnapshot] = React.useState<ConnectorSnapshot | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void loadConnectorContext({ now, items }).then((next) => {
      if (!cancelled) setSnapshot(next);
    });
    return () => {
      cancelled = true;
    };
  }, [now, items]);

  const connectors = snapshot?.connectors ?? FALLBACK_CONNECTORS;
  const suggestions = snapshot?.suggestions ?? [];
  const live = snapshot?.source === "convio-mcp";

  return (
    <section
      aria-labelledby="helpers-title"
      className="rounded-3xl border border-line bg-surface/60 p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="helpers-title" className="text-[11px] font-bold uppercase tracking-[0.17em] text-faint">
          Helpers
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-muted">
          <span
            className={live ? "h-1.5 w-1.5 rounded-full bg-accent" : "h-1.5 w-1.5 rounded-full bg-faint"}
            aria-hidden="true"
          />
          {live ? "Convio MCP" : "Local mode"}
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-faint">
        {live
          ? "Convio MCP is connected. Helper notes refresh as your stack changes."
          : "Calendar, files, and notifications share one adapter. Local mocks keep everything working offline."}
      </p>
      <ul className="mt-3.5 space-y-2.5">
        {connectors.map((connector) => {
          const Icon = ICONS[connector.id];
          const suggestion = suggestions.find((entry) => entry.connector === connector.id);
          return (
            <li key={connector.id} className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white/[0.045] text-muted">
                <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-ink">
                  {connector.label}
                  <span className="ml-2 text-[10px] font-bold uppercase tracking-[0.08em] text-faint">
                    {connector.mode === "connected" ? "Live" : "Mock"}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-faint">
                  {suggestion?.body ?? "Local helper ready."}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
