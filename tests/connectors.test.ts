import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConvioMcpConnector,
  LocalMockConnector,
  createConnectorAdapter,
  loadConnectorContext,
  notifyConnectorEvent,
  type ConnectorContextInput,
  type ConvioMcpBridge,
} from "@/lib/connectors";
import { createSeedItems } from "@/lib/seed";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const INPUT: ConnectorContextInput = { now: NOW, items: createSeedItems(NOW) };

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
});

describe("connector adapter with no Convio bridge", () => {
  it("uses local mocks and builds useful suggestions from the stack", async () => {
    const adapter = createConnectorAdapter(null);
    expect(adapter.source).toBe("local-mock");
    expect(adapter).toBeInstanceOf(LocalMockConnector);
    const snapshot = await adapter.snapshot(INPUT);
    expect(snapshot.source).toBe("local-mock");
    expect(snapshot.connectors.map((connector) => connector.id)).toEqual(["calendar", "files", "notifications"]);
    expect(snapshot.connectors.every((connector) => connector.mode === "local")).toBe(true);
    expect(snapshot.suggestions.map((entry) => entry.connector)).toEqual(["calendar", "files", "notifications"]);
    const calendar = snapshot.suggestions.find((entry) => entry.connector === "calendar");
    expect(calendar?.body).toMatch(/items land in the next seven days/);
    const notifications = snapshot.suggestions.find((entry) => entry.connector === "notifications");
    expect(notifications?.body).toMatch(/attention in the next three days/);
  });

  it("says when nothing needs attention instead of using empty counts", async () => {
    const snapshot = await new LocalMockConnector().snapshot({ now: NOW, items: [] });
    expect(snapshot.suggestions.find((entry) => entry.connector === "calendar")?.body).toContain(
      "Nothing is dated in the next seven days",
    );
    expect(snapshot.suggestions.find((entry) => entry.connector === "notifications")?.body).toContain(
      "Nothing needs attention in the next three days",
    );
    expect(snapshot.suggestions.find((entry) => entry.connector === "files")?.body).toContain(
      "No receipt photos parsed yet",
    );
  });

  it("never throws from loadConnectorContext, even if an adapter rejects", async () => {
    const broken = {
      source: "convio-mcp" as const,
      connectors: () => [],
      snapshot: async () => {
        throw new Error("boom");
      },
      notify: async () => undefined,
    };
    const snapshot = await loadConnectorContext(INPUT, broken);
    expect(snapshot.source).toBe("local-mock");
    expect(snapshot.suggestions).toHaveLength(3);
  });

  it("ignores an unconnected bridge and selects Convio when connected", () => {
    const off: ConvioMcpBridge = { isConnected: () => false, call: vi.fn() };
    expect(createConnectorAdapter(off).source).toBe("local-mock");
    const on: ConvioMcpBridge = { isConnected: () => true, call: vi.fn() };
    expect(createConnectorAdapter(on).source).toBe("convio-mcp");
    const throwing: ConvioMcpBridge = {
      isConnected: () => {
        throw new Error("no bridge");
      },
      call: vi.fn(),
    };
    expect(createConnectorAdapter(throwing).source).toBe("local-mock");
  });
});

describe("Convio MCP connector", () => {
  it("pulls validated suggestions through the bridge", async () => {
    const call = vi.fn().mockResolvedValue({
      suggestions: [
        { id: "cal-1", connector: "calendar", title: "Dentist", body: "Tomorrow at 9:00 AM." },
        { id: "files-1", connector: "files", title: "Receipt folder", body: "3 new receipts are ready to sort." },
      ],
    });
    const bridge: ConvioMcpBridge = { isConnected: () => true, call };
    const adapter = createConnectorAdapter(bridge);
    expect(adapter).toBeInstanceOf(ConvioMcpConnector);
    const snapshot = await adapter.snapshot(INPUT);
    expect(snapshot.source).toBe("convio-mcp");
    expect(snapshot.connectors.every((connector) => connector.mode === "connected")).toBe(true);
    expect(snapshot.suggestions).toHaveLength(2);
    expect(snapshot.suggestions[0].connector).toBe("calendar");
    expect(call).toHaveBeenCalledWith(
      "daystack.context",
      expect.objectContaining({ now: NOW.toISOString(), openCount: expect.any(Number) }),
    );
  });

  it("falls back to local mocks when the bridge rejects or returns junk", async () => {
    const input = { now: NOW, items: [] };
    const rejecting: ConvioMcpBridge = {
      isConnected: () => true,
      call: vi.fn().mockRejectedValue(new Error("offline")),
    };
    expect((await new ConvioMcpConnector(rejecting).snapshot(input)).source).toBe("local-mock");

    const junk: ConvioMcpBridge = { isConnected: () => true, call: vi.fn().mockResolvedValue({ nope: true }) };
    expect((await new ConvioMcpConnector(junk).snapshot(input)).source).toBe("local-mock");
  });

  it("times out a slow bridge so the UI is never blocked", async () => {
    vi.useFakeTimers();
    const slow: ConvioMcpBridge = {
      isConnected: () => true,
      call: () => new Promise(() => undefined),
    };
    const pending = new ConvioMcpConnector(slow, 50).snapshot({ now: NOW, items: [] });
    await vi.advanceTimersByTimeAsync(60);
    const snapshot = await pending;
    expect(snapshot.source).toBe("local-mock");
  });

  it("sends fire-and-forget notifications and swallows failures", async () => {
    const call = vi.fn().mockRejectedValue(new Error("server off"));
    const bridge: ConvioMcpBridge = { isConnected: () => true, call };
    const adapter = new ConvioMcpConnector(bridge, 20);
    await expect(
      adapter.notify({
        type: "item.completed",
        item: { id: "1", title: "Milk", category: "Food", status: "done" },
        at: NOW.toISOString(),
      }),
    ).resolves.toBeUndefined();
    expect(call).toHaveBeenCalledWith("daystack.notify", expect.objectContaining({ event: expect.any(Object) }));
  });

  it("reads an injected window bridge when present", async () => {
    const call = vi.fn().mockResolvedValue({ suggestions: [] });
    (globalThis as { window?: unknown }).window = {
      daystackConnectors: { isConnected: () => true, call },
    };
    const adapter = createConnectorAdapter();
    expect(adapter.source).toBe("convio-mcp");
    const snapshot = await loadConnectorContext(INPUT, adapter);
    expect(snapshot.source).toBe("convio-mcp");
    expect(snapshot.suggestions).toEqual([]);
  });
});

describe("notifyConnectorEvent", () => {
  it("does not throw when there is no bridge", () => {
    const item = createSeedItems(NOW)[0];
    expect(() => notifyConnectorEvent("item.created", item, NOW)).not.toThrow();
  });
});
