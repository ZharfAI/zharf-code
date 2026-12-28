import { describe, expect, it } from "vite-plus/test";

import type { ServerProvider } from "@t3tools/contracts/server";

import { isZharfAgent, zharfAgentInstallCommand, zharfSignInProvider } from "./zharfAgents";

const agent = (instanceId: string, enabled: boolean, installed: boolean) =>
  ({ instanceId, enabled, installed }) as Pick<
    ServerProvider,
    "instanceId" | "enabled" | "installed"
  >;

describe("Zharf agents", () => {
  it("installs Codex from the platform's mirror", () => {
    expect(zharfAgentInstallCommand({ instanceId: "zharfCodex" } as never, "darwin")).toBe(
      "curl -fsSL https://platform.zharf.ai/code/agents/codex/install.sh | sh",
    );
    expect(zharfAgentInstallCommand({ instanceId: "zharfCodex" } as never, "windows")).toBe(
      "irm https://platform.zharf.ai/code/agents/codex/install.ps1 | iex",
    );
  });

  it("installs Claude Code from its official npm package", () => {
    expect(zharfAgentInstallCommand({ instanceId: "zharfClaude" } as never, "linux")).toBe(
      "npm install -g @anthropic-ai/claude-code",
    );
  });

  it("offers the sign-in of a Zharf agent that is on, preferring an installed one", () => {
    const claude = agent("zharfClaude", true, false);
    const codex = agent("zharfCodex", true, true);
    expect(zharfSignInProvider([agent("codex", true, true), claude, codex])).toBe(codex);
    expect(zharfSignInProvider([claude, agent("zharfCodex", false, true)])).toBe(claude);
    expect(zharfSignInProvider([agent("zharfClaude", false, true)])).toBeUndefined();
    expect(zharfSignInProvider(null)).toBeUndefined();
  });

  it("leaves other agents to upstream's installers", () => {
    expect(zharfAgentInstallCommand({ instanceId: "codex" } as never, "darwin")).toBeUndefined();
    expect(isZharfAgent({ instanceId: "codex" } as never)).toBe(false);
    expect(isZharfAgent({ instanceId: "zharfClaude" } as never)).toBe(true);
  });
});
