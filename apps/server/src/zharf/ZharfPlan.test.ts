import { nextTehranMidnight } from "@t3tools/shared/zharfPlan";
import { describe, expect, it } from "vite-plus/test";

import {
  needsModelTier,
  parseZharfRefusal,
  zharfRefusalCode,
  zharfRefusalFailure,
  zharfUsageLimits,
} from "./ZharfPlan.ts";
import type { ZharfBalance, ZharfPlan } from "./ZharfPlatform.ts";

const PLATFORM = "https://platform.zharf.ai";
const CHECKED_AT = "2026-12-09T10:00:00.000Z";

const PLUS: ZharfPlan = {
  id: "plus",
  name: "پلاس",
  kind: "paid",
  covers_key: true,
  tiers: ["fast", "everyday", "advanced"],
  allowance: "450",
  spent: "112.5",
  left: "337.5",
  starts_at: "2026-12-01T00:00:00.000Z",
  ends_at: "2026-12-31T00:00:00.000Z",
  today: null,
};

const TRIAL: ZharfPlan = {
  ...PLUS,
  kind: "trial",
  allowance: "48",
  spent: "16",
  left: "32",
  starts_at: "2026-12-08T00:00:00.000Z",
  ends_at: "2026-12-11T00:00:00.000Z",
  today: { limit: "16", spent: "16", left: "0" },
};

const balance = (patch: Partial<ZharfBalance> = {}): ZharfBalance => ({
  currency: "ZHARF",
  available: "12",
  balance: "12",
  key: { spent: "84.5", spend_limit: null, client: "zharf-code" },
  plan: PLUS,
  wallet_after_plan: false,
  ...patch,
});

describe("zharfUsageLimits", () => {
  it("shows a plan like a subscription: its allowance as a bar, the wallet beside it", () => {
    expect(zharfUsageLimits(balance(), CHECKED_AT, PLATFORM)).toEqual({
      checkedAt: CHECKED_AT,
      windows: [
        {
          id: "zharf-plan",
          kind: "monthly",
          label: "پلاس",
          usedPercent: 25,
          resetsAt: "2026-12-31T00:00:00.000Z",
          windowDurationMins: 30 * 24 * 60,
        },
      ],
      wallet: { available: "12", unit: "ZHARF", plan: "پلاس", paysAfterLimits: false },
      externalUsage: { label: "Zharf plans", url: `${PLATFORM}/plans` },
    });
  });

  it("adds a trial's day, which opens again at midnight in Tehran", () => {
    const limits = zharfUsageLimits(balance({ plan: TRIAL }), CHECKED_AT, PLATFORM);
    expect(limits.windows.map((window) => [window.id, window.usedPercent])).toEqual([
      ["zharf-plan", (16 / 48) * 100],
      ["zharf-trial-day", 100],
    ]);
    expect(limits.windows[1]).toMatchObject({
      kind: "session",
      resetsAt: "2026-12-09T20:30:00.000Z",
      windowDurationMins: 1440,
    });
  });

  it("never shows an empty wallet as a spent plan", () => {
    const limits = zharfUsageLimits(
      balance({ available: "0", balance: "0", wallet_after_plan: true }),
      CHECKED_AT,
      PLATFORM,
    );
    expect(limits.windows.map((window) => window.id)).toEqual(["zharf-plan"]);
    expect(limits.wallet).toEqual({
      available: "0",
      unit: "ZHARF",
      plan: "پلاس",
      paysAfterLimits: true,
    });
  });

  it("says an API key is paid from the wallet, plan or not", () => {
    const limits = zharfUsageLimits(
      balance({
        key: { spent: "3", spend_limit: null, client: null },
        plan: { ...PLUS, covers_key: false },
      }),
      CHECKED_AT,
      PLATFORM,
    );
    expect(limits.windows).toEqual([]);
    expect(limits.wallet).toEqual({ available: "12", unit: "ZHARF", apiKey: true });
    expect(limits.unavailable?.message).toBe(
      "API key, paid from your Zharf wallet: 12 ZHARF left.",
    );
    expect(limits.externalUsage?.url).toBe(`${PLATFORM}/wallet`);
  });

  it("pays from the wallet without a plan, with the switch shown", () => {
    const limits = zharfUsageLimits(balance({ plan: null }), CHECKED_AT, PLATFORM);
    expect(limits.windows).toEqual([]);
    expect(limits.wallet).toEqual({ available: "12", unit: "ZHARF", paysAfterLimits: false });
    expect(limits.unavailable?.message).toBe("Paid from your Zharf wallet: 12 ZHARF left.");
  });

  it("shows an older platform's balance as it always did", () => {
    const limits = zharfUsageLimits(
      { currency: "ZHARF", available: "25", balance: "25", key: { spent: "0", spend_limit: null } },
      CHECKED_AT,
      PLATFORM,
    );
    expect(limits).toEqual({
      checkedAt: CHECKED_AT,
      windows: [],
      unavailable: {
        reason: "unsupported",
        message: "Pay per use from your Zharf balance: 25 ZHARF left.",
      },
      externalUsage: { label: "Zharf wallet", url: `${PLATFORM}/wallet` },
    });
  });
});

describe("nextTehranMidnight", () => {
  it("is 20:30 UTC, the same day before it and the next day from it", () => {
    expect(nextTehranMidnight(Date.parse("2026-12-09T20:29:59.000Z"))).toBe(
      Date.parse("2026-12-09T20:30:00.000Z"),
    );
    expect(nextTehranMidnight(Date.parse("2026-12-09T20:30:00.000Z"))).toBe(
      Date.parse("2026-12-10T20:30:00.000Z"),
    );
    expect(nextTehranMidnight(Date.parse("2026-12-09T01:00:00.000Z"))).toBe(
      Date.parse("2026-12-09T20:30:00.000Z"),
    );
  });
});

// The platform's own words (zharf-platform src/plans/funding.ts, src/gateway.ts).
const WORDS = {
  allowance:
    'Your plan\'s allowance for this month is used up. Take a bigger plan at platform.zharf.ai/plans, or to keep going from your wallet run `zharf wallet on`, or turn on "Continue from wallet" at platform.zharf.ai/plans.',
  trialDay:
    'Today\'s trial allowance is used up; it opens again tomorrow. To keep going from your wallet, run `zharf wallet on`, or turn on "Continue from wallet" at platform.zharf.ai/plans.',
  trial:
    "The trial allowance is used up. Buy a plan at platform.zharf.ai/plans, or to keep going from your wallet run `zharf wallet on`.",
  tier: "claude-opus-5.5 is on the pro plan and up; your plus plan does not cover it. Pick a model your plan covers (zharf models --plan), or to pay for this one from your wallet run `zharf wallet on`.",
  wallet:
    "This call is paid from your wallet and may cost up to 0.932779 ZHARF, more than your wallet has. Top up at https://platform.zharf.ai/wallet.",
  oldWallet:
    "This call may cost up to 0.932779 ZHARF, more than your available balance. Top up, or lower max_tokens.",
};

const codexFailure = (status: string, words: string, url = `${PLATFORM}/v1/responses`) => ({
  message: `unexpected status ${status}: ${words}, url: ${url}`,
  code: "responseTooManyFailedAttempts",
});

const claudeFailure = (status: number, body: unknown) => ({
  message: `API Error: ${status} ${JSON.stringify(body)}`.slice(0, 500),
  code: `api_error_${status}`,
});

describe("parseZharfRefusal", () => {
  it("reads Codex's words for a refusal from the platform", () => {
    expect(
      parseZharfRefusal(codexFailure("402 Payment Required", WORDS.allowance), PLATFORM),
    ).toEqual({
      status: 402,
      code: null,
      message: WORDS.allowance,
    });
    expect(parseZharfRefusal(codexFailure("403 Forbidden", WORDS.tier), PLATFORM)?.status).toBe(
      403,
    );
  });

  it("leaves a refusal from somewhere else, and every other failure, alone", () => {
    expect(
      parseZharfRefusal(
        codexFailure("402 Payment Required", WORDS.wallet, "https://api.openai.com/v1/responses"),
        PLATFORM,
      ),
    ).toBeNull();
    expect(
      parseZharfRefusal(
        { message: "unexpected status 401 Unauthorized: bad key", code: null },
        PLATFORM,
      ),
    ).toBeNull();
    expect(
      parseZharfRefusal({ message: "Claude API overloaded.", code: "api_error_529" }, PLATFORM),
    ).toBeNull();
  });

  it("reads Claude Code's body, even cut to 500 characters after the English words", () => {
    const body = {
      type: "error",
      request_id: "req_1",
      error: {
        message: WORDS.trialDay,
        message_fa:
          "سهمیه امروز دوره آزمایشی تمام شد و فردا دوباره پر می‌شود. اگر می‌خواهید تا آن موقع با کیف پول ادامه دهید، دستور zharf wallet on را بزنید یا «ادامه با کیف پول» را در platform.zharf.ai/plans روشن کنید.",
        type: "billing_error",
        code: "trial_daily_used",
      },
      plan: { opens: "plus", wallet: true },
    };
    const cut = parseZharfRefusal(claudeFailure(402, body), PLATFORM);
    expect(cut).toEqual({ status: 402, code: null, message: WORDS.trialDay });
    const short = parseZharfRefusal(
      claudeFailure(403, {
        type: "error",
        error: { message: "m", code: "plan_model_not_covered" },
      }),
      PLATFORM,
    );
    expect(short).toEqual({ status: 403, code: "plan_model_not_covered", message: "m" });
  });
});

describe("zharfRefusalCode", () => {
  const refusal = (status: 402 | 403, message: string, code: string | null = null) => ({
    status,
    code,
    message,
  });

  it("takes the platform's code when the agent passed it on", () => {
    for (const [code, expected] of [
      ["plan_tier_locked", "zharf_plan_tier_locked"],
      ["plan_model_not_covered", "zharf_plan_model_not_covered"],
      ["plan_allowance_used", "zharf_plan_allowance_used"],
      ["trial_daily_used", "zharf_trial_daily_used"],
      ["trial_allowance_used", "zharf_trial_allowance_used"],
      ["insufficient_balance", "zharf_wallet_empty"],
      ["key_spend_limit", null],
      ["suspended", null],
      // Another refusal the platform names keeps its own words.
      ["phone_required", null],
    ] as const) {
      expect(zharfRefusalCode({ refusal: refusal(402, "", code), balance: null })).toBe(expected);
    }
  });

  it("knows each refusal by the platform's words", () => {
    expect(zharfRefusalCode({ refusal: refusal(402, WORDS.allowance), balance: null })).toBe(
      "zharf_plan_allowance_used",
    );
    expect(zharfRefusalCode({ refusal: refusal(402, WORDS.trialDay), balance: null })).toBe(
      "zharf_trial_daily_used",
    );
    expect(zharfRefusalCode({ refusal: refusal(402, WORDS.trial), balance: null })).toBe(
      "zharf_trial_allowance_used",
    );
    expect(zharfRefusalCode({ refusal: refusal(403, WORDS.tier), balance: null })).toBe(
      "zharf_plan_tier_locked",
    );
    expect(zharfRefusalCode({ refusal: refusal(402, WORDS.wallet), balance: null })).toBe(
      "zharf_wallet_empty",
    );
    expect(zharfRefusalCode({ refusal: refusal(402, WORDS.oldWallet), balance: null })).toBe(
      "zharf_wallet_empty",
    );
    expect(
      zharfRefusalCode({ refusal: refusal(403, "This account is suspended."), balance: balance() }),
    ).toBeNull();
    expect(needsModelTier(refusal(402, WORDS.allowance))).toBe(false);
    expect(needsModelTier(refusal(403, "Something new about plans."))).toBe(true);
  });

  it("otherwise reads who pays from the balance, as the platform decides", () => {
    const unknown = (status: 402 | 403) => refusal(status, "Something new.");
    // 402: the wallet, unless a plan that covers the model pays with the switch off.
    expect(zharfRefusalCode({ refusal: unknown(402), balance: balance({ plan: null }) })).toBe(
      "zharf_wallet_empty",
    );
    expect(
      zharfRefusalCode({ refusal: unknown(402), balance: balance({ wallet_after_plan: true }) }),
    ).toBe("zharf_wallet_empty");
    expect(zharfRefusalCode({ refusal: unknown(402), balance: balance(), modelTier: null })).toBe(
      "zharf_wallet_empty",
    );
    expect(
      zharfRefusalCode({ refusal: unknown(402), balance: balance(), modelTier: "everyday" }),
    ).toBe("zharf_plan_allowance_used");
    // A trial's day that holds less than the trial is the one used up, even with some left.
    expect(
      zharfRefusalCode({
        refusal: unknown(402),
        balance: balance({
          plan: { ...TRIAL, today: { limit: "16", spent: "15.5", left: "0.5" } },
        }),
      }),
    ).toBe("zharf_trial_daily_used");
    expect(
      zharfRefusalCode({
        refusal: unknown(402),
        balance: balance({
          plan: { ...TRIAL, left: "0.2", today: { limit: "16", spent: "1", left: "15" } },
        }),
      }),
    ).toBe("zharf_trial_allowance_used");
    // 403: the plan's only when its tiers say so.
    expect(zharfRefusalCode({ refusal: unknown(403), balance: balance(), modelTier: null })).toBe(
      "zharf_plan_model_not_covered",
    );
    expect(zharfRefusalCode({ refusal: unknown(403), balance: balance(), modelTier: "top" })).toBe(
      "zharf_plan_tier_locked",
    );
    expect(
      zharfRefusalCode({ refusal: unknown(403), balance: balance(), modelTier: "fast" }),
    ).toBeNull();
    expect(zharfRefusalCode({ refusal: unknown(403), balance: balance() })).toBeNull();
    expect(zharfRefusalCode({ refusal: unknown(403), balance: null, modelTier: null })).toBeNull();
  });
});

describe("zharfRefusalFailure", () => {
  const now = Date.parse(CHECKED_AT);

  it("stops the thread on a usage limit, with when it opens again where that is known", () => {
    expect(
      zharfRefusalFailure({ code: "zharf_trial_daily_used", balance: balance(), now }),
    ).toEqual({
      class: "usage_limit",
      code: "zharf_trial_daily_used",
      message: "Today's Zharf trial allowance is used up. It opens again at midnight, Tehran time.",
      retryable: false,
      resetAt: "2026-12-09T20:30:00.000Z",
    });
    expect(
      zharfRefusalFailure({ code: "zharf_plan_allowance_used", balance: balance(), now }).resetAt,
    ).toBe("2026-12-31T00:00:00.000Z");
    for (const code of [
      "zharf_plan_tier_locked",
      "zharf_plan_model_not_covered",
      "zharf_trial_allowance_used",
      "zharf_wallet_empty",
    ] as const) {
      expect(zharfRefusalFailure({ code, balance: balance(), now })).toMatchObject({
        class: "usage_limit",
        code,
        resetAt: null,
      });
    }
  });
});
