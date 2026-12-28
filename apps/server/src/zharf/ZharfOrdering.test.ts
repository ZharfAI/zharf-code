import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { orderProviderSnapshots } from "../provider/providerStatusCache.ts";

const provider = (instanceId: string, driver: string, displayName: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  displayName,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-28T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});

describe("orderProviderSnapshots", () => {
  it("sends the Zharf agents to every client first, then upstream's order", () => {
    const ordered = orderProviderSnapshots([
      provider("cursor", "cursor", "Cursor"),
      provider("claudeAgent", "claudeAgent", "Claude"),
      provider("zharfCodex", "codex", "Codex (Zharf)"),
      provider("codex", "codex", "Codex"),
      provider("zharfClaude", "claudeAgent", "Claude Code (Zharf)"),
    ]);

    expect(ordered.map((entry) => entry.instanceId)).toEqual([
      "zharfClaude",
      "zharfCodex",
      "codex",
      "claudeAgent",
      "cursor",
    ]);
  });
});
