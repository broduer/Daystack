import { z } from "zod";
import { addDays, endOfDay, parseIso, startOfDay } from "./dates";
import type { Item } from "./types";

/**
 * Connector adapter layer.
 *
 * Calendar, files, and notifications all go through one small interface. Convio MCP
 * can be plugged in at runtime through `window.daystackConnectors` (for example a
 * native FreeMilk host or an MCP bridge). When that bridge is absent or fails, a
 * deterministic local mock answers instead so the UI never waits on a connector.
 */

export const CONNECTOR_IDS = ["calendar", "files", "notifications"] as const;
export type ConnectorId = (typeof CONNECTOR_IDS)[number];

export type ConnectorSource = "convio-mcp" | "local-mock";

export interface ConnectorInfo {
  id: ConnectorId;
  label: string;
  mode: "connected" | "local";
}

export interface ConnectorSuggestion {
  id: string;
  connector: ConnectorId;
  title: string;
  body: string;
}

export interface ConnectorSnapshot {
  source: ConnectorSource;
  connectors: ConnectorInfo[];
  suggestions: ConnectorSuggestion[];
}

export interface ConnectorContextInput {
  now: Date;
  items: Item[];
}

export interface ConnectorEvent {
  type: "item.created" | "item.completed" | "item.snoozed";
  item: Pick<Item, "id" | "title" | "category" | "status">;
  at: string;
}

/** A Convio MCP transport. Provide `call` for any MCP client, bridge, or native host. */
export interface ConvioMcpBridge {
  isConnected(): boolean;
  call(tool: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface ConnectorAdapter {
  readonly source: ConnectorSource;
  connectors(): ConnectorInfo[];
  snapshot(input: ConnectorContextInput): Promise<ConnectorSnapshot>;
  notify(event: ConnectorEvent): Promise<void>;
}

declare global {
  interface Window {
    daystackConnectors?: ConvioMcpBridge;
  }
}

const CONNECTOR_LABELS: Record<ConnectorId, string> = {
  calendar: "Calendar",
  files: "Files",
  notifications: "Notifications",
};

const bridgeSnapshotSchema = z.object({
  suggestions: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        connector: z.enum(CONNECTOR_IDS),
        title: z.string().min(1).max(80),
        body: z.string().min(1).max(240),
      }),
    )
    .max(6),
});

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function localConnectorInfo(): ConnectorInfo[] {
  return CONNECTOR_IDS.map((id) => ({ id, label: CONNECTOR_LABELS[id], mode: "local" as const }));
}

function localSnapshot(input: ConnectorContextInput): ConnectorSnapshot {
  const active = input.items.filter((item) => item.status === "open");
  const dayStart = startOfDay(input.now).getTime();
  const weekEnd = endOfDay(addDays(input.now, 7)).getTime();
  const soonEnd = endOfDay(addDays(input.now, 3)).getTime();

  let weekCount = 0;
  let attentionCount = 0;
  for (const item of active) {
    const due = parseIso(item.dueAt);
    const expires = parseIso(item.expiresAt);
    const stamps = [due?.getTime(), expires?.getTime()].filter((value): value is number => typeof value === "number");
    if (stamps.length === 0) continue;
    const earliest = Math.min(...stamps);
    // Overdue items count as landing this week too, so the helper never hides them.
    if (earliest <= weekEnd && Math.max(...stamps) >= dayStart) weekCount += 1;
    else if (earliest < dayStart) weekCount += 1;
    if (earliest <= soonEnd) attentionCount += 1;
  }

  const photoCount = input.items.filter((item) => item.source === "photo" && item.category === "Food").length;

  const suggestions: ConnectorSuggestion[] = [
    {
      id: "local-calendar",
      connector: "calendar",
      title: "Calendar helper",
      body:
        weekCount === 0
          ? "Nothing is dated in the next seven days. Live events need Convio MCP."
          : `${plural(weekCount, "item lands", "items land")} in the next seven days. Live events need Convio MCP.`,
    },
    {
      id: "local-files",
      connector: "files",
      title: "Files helper",
      body:
        photoCount === 0
          ? "No receipt photos parsed yet. Files stay in this browser in local mode."
          : `${plural(photoCount, "receipt photo", "receipt photos")} parsed on this device. Files stay local in mock mode.`,
    },
    {
      id: "local-notifications",
      connector: "notifications",
      title: "Notifications helper",
      body:
        attentionCount === 0
          ? "Nothing needs attention in the next three days. Nudges stay inside Daystack."
          : `${plural(attentionCount, "item needs", "items need")} attention in the next three days. Nudges stay inside Daystack.`,
    },
  ];

  return { source: "local-mock", connectors: localConnectorInfo(), suggestions };
}

export class LocalMockConnector implements ConnectorAdapter {
  readonly source = "local-mock" as const;

  connectors(): ConnectorInfo[] {
    return localConnectorInfo();
  }

  async snapshot(input: ConnectorContextInput): Promise<ConnectorSnapshot> {
    return localSnapshot(input);
  }

  async notify(): Promise<void> {
    // Local mocks have nothing external to notify.
  }
}

export class ConvioMcpConnector implements ConnectorAdapter {
  readonly source = "convio-mcp" as const;

  constructor(
    private readonly bridge: ConvioMcpBridge,
    private readonly timeoutMs = 1200,
  ) {}

  connectors(): ConnectorInfo[] {
    return CONNECTOR_IDS.map((id) => ({ id, label: CONNECTOR_LABELS[id], mode: "connected" as const }));
  }

  async snapshot(input: ConnectorContextInput): Promise<ConnectorSnapshot> {
    try {
      const open = input.items.filter((item) => item.status === "open").slice(0, 60);
      const raw = await withTimeout(
        this.bridge.call("daystack.context", {
          now: input.now.toISOString(),
          openCount: open.length,
          items: open.map((item) => ({
            title: item.title,
            category: item.category,
            dueAt: item.dueAt,
            expiresAt: item.expiresAt,
            amount: item.amount,
          })),
        }),
        this.timeoutMs,
      );
      const parsed = bridgeSnapshotSchema.safeParse(raw);
      if (!parsed.success) return localSnapshot(input);
      return {
        source: "convio-mcp",
        connectors: this.connectors(),
        suggestions: parsed.data.suggestions.map((suggestion) => ({ ...suggestion })),
      };
    } catch {
      return localSnapshot(input);
    }
  }

  async notify(event: ConnectorEvent): Promise<void> {
    try {
      await withTimeout(this.bridge.call("daystack.notify", { event }), this.timeoutMs);
    } catch {
      // Connectors must never interrupt the core loop.
    }
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Connector timed out")), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function getConnectorBridge(): ConvioMcpBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.daystackConnectors;
  if (!bridge || typeof bridge.isConnected !== "function" || typeof bridge.call !== "function") return null;
  return bridge;
}

export function createConnectorAdapter(
  bridge: ConvioMcpBridge | null = getConnectorBridge(),
  options: { timeoutMs?: number } = {},
): ConnectorAdapter {
  if (bridge) {
    try {
      if (bridge.isConnected()) return new ConvioMcpConnector(bridge, options.timeoutMs ?? 1200);
    } catch {
      // Fall through to local mocks.
    }
  }
  return new LocalMockConnector();
}

/** Loads connector context and never throws or blocks: failures return local mock data. */
export async function loadConnectorContext(
  input: ConnectorContextInput,
  adapter: ConnectorAdapter = createConnectorAdapter(),
): Promise<ConnectorSnapshot> {
  try {
    return await adapter.snapshot(input);
  } catch {
    return new LocalMockConnector().snapshot(input);
  }
}

/** Fire-and-forget notification to connected tools. Never awaited by the UI. */
export function notifyConnectorEvent(type: ConnectorEvent["type"], item: Item, now = new Date()): void {
  try {
    const adapter = createConnectorAdapter();
    const event: ConnectorEvent = {
      type,
      item: { id: item.id, title: item.title, category: item.category, status: item.status },
      at: now.toISOString(),
    };
    void adapter.notify(event).catch(() => undefined);
  } catch {
    // Ignore connector errors completely.
  }
}
