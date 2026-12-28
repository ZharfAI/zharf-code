import { RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { ZHARF_REFUSAL_CODES } from "@t3tools/shared/zharfPlan";
import { describe, expect, it, vi } from "vite-plus/test";

import { usageLimitRecoveryBannerItem } from "../components/chat/UsageLimitRecoveryBanner";
import { zharfPlatformOf } from "./ZharfPlan";
import {
  errorPresentation,
  zharfAuthMethodName,
  zharfPayer,
  zharfRefusalDescription,
  zharfRefusalTitle,
  zharfWalletAmount,
  zharfWindowLabel,
} from "./zharfPlanCopy";

const wallet = { available: "12.345678", unit: "ZHARF" } as const;

describe("a Zharf plan's usage", () => {
  it("names the plan's windows by their ids, and leaves others alone", () => {
    expect(zharfWindowLabel({ id: "zharf-plan", label: "پلاس" })).toBe("پلاس plan");
    expect(zharfWindowLabel({ id: "zharf-trial-day", label: "Today" })).toBe("Today");
    expect(zharfWindowLabel({ id: "primary", label: "Session" })).toBeUndefined();
  });

  it("says who pays: the plan then the wallet, the plan alone, or the wallet", () => {
    expect(zharfPayer({ ...wallet, plan: "پلاس", paysAfterLimits: true })).toBe(
      "Paid by your پلاس plan, then your wallet.",
    );
    expect(zharfPayer({ ...wallet, plan: "پلاس", paysAfterLimits: false })).toBe(
      "Paid by your پلاس plan. When it runs out, the agents stop and ask.",
    );
    expect(zharfPayer({ ...wallet, apiKey: true })).toBe("API key, paid from your wallet.");
    expect(zharfPayer({ ...wallet, paysAfterLimits: false })).toBe("Paid from your wallet.");
    expect(zharfWalletAmount(wallet)).toBe(12.35);
    expect(zharfWalletAmount({ available: "n/a" })).toBe(0);
  });

  it("finds the platform behind its usage link", () => {
    const limits = { checkedAt: "2026-12-09T10:00:00.000Z", windows: [] };
    expect(
      zharfPlatformOf({
        ...limits,
        externalUsage: { label: "Zharf plans", url: "https://platform.zharf.ai/plans" },
      }),
    ).toBe("https://platform.zharf.ai");
    expect(zharfPlatformOf(limits)).toBeNull();
  });

  it("names both ways to sign in", () => {
    expect(zharfAuthMethodName("zharf")).toBe("Zharf account");
    expect(zharfAuthMethodName("zharf-api-key")).toBe("API key");
    expect(zharfAuthMethodName("chatgpt")).toBeUndefined();
  });
});

describe("a Zharf plan's refusal", () => {
  it("has a title and a way on for every refusal", () => {
    for (const code of ZHARF_REFUSAL_CODES) {
      expect(zharfRefusalTitle(code)).not.toBe("");
      expect(zharfRefusalDescription(code, null, undefined)).not.toBe("");
    }
    expect(zharfRefusalDescription("zharf_wallet_empty", null, wallet)).toBe(
      "Your wallet has 12.35 ZHARF. Top up to continue.",
    );
    // Once the wallet pays, the way on is to resume.
    expect(
      zharfRefusalDescription("zharf_plan_allowance_used", "tomorrow at 00:00", {
        ...wallet,
        paysAfterLimits: true,
      }),
    ).toBe("Continue from wallet is on. Resume the thread to go on.");
  });

  it("shows on the composer as the plan's own card, with when it opens again", () => {
    const stoppedAt = new Date(2026, 11, 9, 12, 0);
    using _now = vi.spyOn(Date, "now").mockReturnValue(stoppedAt.getTime());
    const provider = {
      instanceId: ProviderInstanceId.make("zharfCodex"),
      auth: { status: "authenticated", endpoint: "https://platform.zharf.ai" },
      usageLimits: {
        checkedAt: stoppedAt.toISOString(),
        windows: [],
        wallet: { ...wallet, plan: "پلاس", paysAfterLimits: false },
      },
    } as unknown as ServerProvider;
    const item = usageLimitRecoveryBannerItem({
      runId: RunId.make("run-1"),
      errorCode: "zharf_trial_daily_used",
      resetAt: new Date(2026, 11, 10, 0, 0).toISOString(),
      isRetry: false,
      stoppedAt: stoppedAt.toISOString(),
      settled: false,
      requestPending: false,
      snoozedUntil: null,
      recovery: null,
      timestampFormat: "24-hour",
      onChange: async () => {},
      zharf: { environmentId: "environment-1" as never, provider },
    });
    expect(item.title).toBe("Today's trial allowance is used up");
    expect(item.description).toBe(
      "It opens again tomorrow at 00:00. Until then, you can continue from your wallet.",
    );
    expect(item.variant).toBe("warning");
  });

  it("titles the timeline row the same way, without the agent's retries", () => {
    const presentation = errorPresentation({
      type: "error",
      status: "failed",
      retry: { attempt: 1, maxAttempts: 1, retryDelayMs: null },
      failure: {
        class: "usage_limit",
        code: "zharf_plan_tier_locked",
        message: "This model is not on your Zharf plan.",
        retryable: false,
        resetAt: null,
      },
    } as never);
    expect(presentation).toEqual({
      label: "This model is not on your plan",
      detail: "Pick a model your plan covers, or continue from your wallet.",
    });
  });
});
