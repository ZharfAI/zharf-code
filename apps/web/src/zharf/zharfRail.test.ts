import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { railCaption, railLineAfter } from "./zharfRail";

const entry = (instanceId: string, displayName: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  displayName,
});

describe("the model picker's left column", () => {
  it("names a Zharf agent by the agent it runs, since its logo is Zharf's", () => {
    expect(railCaption(entry("zharfClaude", "Claude Code (Zharf)"))).toEqual({
      title: "Claude Code",
    });
    expect(railCaption(entry("zharfCodex", "Codex (Zharf)"))).toEqual({ title: "Codex" });
  });

  it("names each claude-swap login by its email, so logins that share CS read apart", () => {
    expect(railCaption(entry("claudeSwap5", "Claude (sina@polyzig.com)"))).toEqual({
      title: "sina",
      detail: "polyzig",
    });
    expect(railCaption(entry("claudeSwap8", "Claude (sina@zharf.ai)"))).toEqual({
      title: "sina",
      detail: "zharf.ai",
    });
  });

  it("keeps any other agent's own name", () => {
    expect(railCaption(entry("claudeAgent", "Claude"))).toEqual({ title: "Claude" });
    expect(railCaption(entry("codex", "Codex"))).toEqual({ title: "Codex" });
  });

  it("draws one line, after the last Zharf agent, only when the person's own follow", () => {
    const entries = [
      entry("zharfClaude", "Claude Code (Zharf)"),
      entry("zharfCodex", "Codex (Zharf)"),
      entry("claudeAgent", "Claude"),
      entry("codex", "Codex"),
    ];
    expect(entries.map((_, index) => railLineAfter(entries, index))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(railLineAfter(entries.slice(0, 2), 1)).toBe(false);
  });
});
