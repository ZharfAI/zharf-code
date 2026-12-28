import type { ExecutionEnvironmentPlatformOs } from "@t3tools/contracts/environment";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

/**
 * The Zharf agents: Claude Code and Codex instances that run on platform.zharf.ai and sign in
 * with a Zharf account (apps/server/src/zharf/ZharfAgents.ts holds the same two, and fills in
 * the rest of their settings). They never use the agent's own login command or Codex's ChatGPT
 * setup.
 */
export const ZHARF_INSTANCES = [
  {
    instanceId: ProviderInstanceId.make("zharfClaude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude Code (Zharf)",
  },
  {
    instanceId: ProviderInstanceId.make("zharfCodex"),
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex (Zharf)",
  },
] as const;

const ZHARF_INSTANCE_IDS: ReadonlySet<string> = new Set(
  ZHARF_INSTANCES.map((agent) => agent.instanceId),
);

export const isZharfAgent = (provider: Pick<ServerProvider, "instanceId">): boolean =>
  ZHARF_INSTANCE_IDS.has(provider.instanceId);

/** A list position: Claude Code (Zharf), then Codex (Zharf), then every other agent. */
export const zharfAgentRank = (provider: Pick<ServerProvider, "instanceId">): number => {
  const index = ZHARF_INSTANCES.findIndex((agent) => agent.instanceId === provider.instanceId);
  return index === -1 ? ZHARF_INSTANCES.length : index;
};

/**
 * The Zharf agent whose sign-in the welcome page offers. Either one signs in both, so: one that
 * is on, the one whose CLI is installed first.
 */
export function zharfSignInProvider<
  P extends Pick<ServerProvider, "instanceId" | "enabled" | "installed">,
>(providers: ReadonlyArray<P> | null | undefined): P | undefined {
  const agents = (providers ?? []).filter((provider) => isZharfAgent(provider) && provider.enabled);
  return agents.find((provider) => provider.installed) ?? agents[0];
}

/**
 * How a Zharf agent is installed where OpenAI's and Anthropic's download hosts do not answer.
 * Codex: OpenAI's own installer from the platform's mirror of Codex releases (Apache-2.0).
 * Claude Code may not be redistributed, so it comes from its official npm package.
 */
const INSTALL_COMMANDS: Readonly<Record<string, { windows: string; posix: string }>> = {
  zharfCodex: {
    windows: "irm https://platform.zharf.ai/code/agents/codex/install.ps1 | iex",
    posix: "curl -fsSL https://platform.zharf.ai/code/agents/codex/install.sh | sh",
  },
  zharfClaude: {
    windows: "npm install -g @anthropic-ai/claude-code",
    posix: "npm install -g @anthropic-ai/claude-code",
  },
};

export function zharfAgentInstallCommand(
  provider: Pick<ServerProvider, "instanceId">,
  platform: ExecutionEnvironmentPlatformOs,
): string | undefined {
  const commands = INSTALL_COMMANDS[provider.instanceId];
  if (commands === undefined) return undefined;
  return platform === "windows" ? commands.windows : commands.posix;
}
