/**
 * A Zharf agent's plan and wallet as the app shows them (GET /v1/balance), and what a refused
 * turn means: the platform refuses a call its plan cannot pay with a 402 or 403, which reaches the
 * app as the agent's own error text. zharf/README.md, "Plans", says why each rule is here.
 */
import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWallet,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import {
  nextTehranMidnight,
  ZHARF_PLAN_WINDOW_ID,
  ZHARF_TRIAL_DAY_WINDOW_ID,
  type ZharfRefusalCode,
} from "@t3tools/shared/zharfPlan";
import * as DateTime from "effect/DateTime";

import type { ZharfBalance, ZharfPlan } from "./ZharfPlatform.ts";

const amount = (value: string | undefined): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const usedPercent = (spent: string, of: string): number => {
  const total = amount(of);
  return total > 0 ? Math.min(100, Math.max(0, (amount(spent) / total) * 100)) : 100;
};

const isoOf = (millis: number): string | undefined =>
  Number.isFinite(millis) ? DateTime.formatIso(DateTime.makeUnsafe(millis)) : undefined;

/** The plan this key's calls spend; null when there is none, or the wallet pays (an API key). */
const coveringPlan = (balance: ZharfBalance): ZharfPlan | null =>
  balance.plan?.covers_key === true ? balance.plan : null;

/** A platform from before plans paid for the tools says nothing of them: show what it did. */
const knowsPlans = (balance: ZharfBalance): boolean =>
  balance.plan !== undefined || balance.wallet_after_plan !== undefined;

/** A key made by hand on the keys page, which only the wallet pays for. */
const isApiKey = (balance: ZharfBalance): boolean => balance.key.client === null;

function planWindow(plan: ZharfPlan): ServerProviderUsageWindow {
  const starts = Date.parse(plan.starts_at);
  const ends = Date.parse(plan.ends_at);
  const resetsAt = isoOf(ends);
  return {
    id: ZHARF_PLAN_WINDOW_ID,
    kind: "monthly",
    // Clients name the window by its id in their own language; this is for the rest.
    label: plan.name.trim() || "Plan",
    usedPercent: usedPercent(plan.spent, plan.allowance),
    ...(resetsAt ? { resetsAt } : {}),
    ...(ends > starts ? { windowDurationMins: Math.round((ends - starts) / 60_000) } : {}),
  };
}

function trialDayWindow(
  today: NonNullable<ZharfPlan["today"]>,
  checkedAt: string,
): ServerProviderUsageWindow {
  const resetsAt = isoOf(nextTehranMidnight(Date.parse(checkedAt)));
  return {
    id: ZHARF_TRIAL_DAY_WINDOW_ID,
    kind: "session",
    label: "Today",
    usedPercent: usedPercent(today.spent, today.limit),
    ...(resetsAt ? { resetsAt } : {}),
    windowDurationMins: 24 * 60,
  };
}

function wallet(balance: ZharfBalance, plan: ZharfPlan | null): ServerProviderUsageWallet {
  const apiKey = isApiKey(balance);
  return {
    available: balance.available.trim() || "0",
    unit: "ZHARF",
    ...(plan ? { plan: plan.name.trim() || plan.id } : {}),
    // The switch is the account's, but only a sign-in's key spends the plan before the wallet.
    ...(!apiKey && typeof balance.wallet_after_plan === "boolean"
      ? { paysAfterLimits: balance.wallet_after_plan }
      : {}),
    ...(apiKey ? { apiKey: true } : {}),
  };
}

/**
 * A Zharf agent's usage. With a plan that pays for the key: a bar for the plan's allowance, one
 * for a trial's day, and the wallet beside them. Without one, pay per use from the wallet, with a
 * bar only for a key's spending limit, or for an empty wallet, which the app then treats like a
 * spent subscription.
 */
export const zharfUsageLimits = (
  balance: ZharfBalance,
  checkedAt: string,
  platform: string,
): ServerProviderUsageLimits => {
  const available = Number(balance.available);
  const left = `${balance.available} ZHARF left`;
  const plan = coveringPlan(balance);
  const windows: Array<ServerProviderUsageWindow> = [];
  if (balance.key.spend_limit !== null) {
    const limit = Number(balance.key.spend_limit);
    const used = limit > 0 ? (Number(balance.key.spent) / limit) * 100 : 100;
    windows.push({
      id: "zharf-key-limit",
      kind: "other",
      label: `Key limit · ${left}`,
      usedPercent: available <= 0 ? 100 : Math.min(100, Math.max(0, used)),
    });
  } else if (plan !== null) {
    windows.push(planWindow(plan));
    if (plan.today) windows.push(trialDayWindow(plan.today, checkedAt));
  } else if (available <= 0) {
    windows.push({
      id: "zharf-balance",
      kind: "other",
      label: "Zharf balance · empty",
      usedPercent: 100,
    });
  }
  const message = !knowsPlans(balance)
    ? `Pay per use from your Zharf balance: ${left}.`
    : isApiKey(balance)
      ? `API key, paid from your Zharf wallet: ${left}.`
      : `Paid from your Zharf wallet: ${left}.`;
  return {
    checkedAt,
    windows,
    ...(knowsPlans(balance) && balance.key.spend_limit === null
      ? { wallet: wallet(balance, plan) }
      : {}),
    // Bars and a notice never go together: a notice takes the bars' place everywhere.
    ...(windows.length === 0 ? { unavailable: { reason: "unsupported" as const, message } } : {}),
    externalUsage: plan
      ? { label: "Zharf plans", url: `${platform}/plans` }
      : { label: "Zharf wallet", url: `${platform}/wallet` },
  };
};

/** A refusal as the agent reported it. */
export interface ZharfRefusal {
  readonly status: 402 | 403;
  /** The platform's own code: Claude Code passes the body on, Codex only its words. */
  readonly code: string | null;
  /** The platform's English words. */
  readonly message: string;
}

// Codex: `unexpected status 402 Payment Required: <message>, url: <url>`.
const CODEX_FORM = /unexpected status (402|403)\b[^:]*:\s*([\s\S]*)$/u;
// Claude Code: `API Error: 402 {"type":"error","error":{…}}`, cut to 500 characters.
const CLAUDE_FORM = /^API Error:\s*(402|403)\b\s*([\s\S]*)$/u;

/** Codex's words without the address it adds, and the address. */
function withoutUrl(text: string): { readonly message: string; readonly url: string | null } {
  const at = text.lastIndexOf(", url: ");
  if (at === -1) return { message: text.trim(), url: null };
  const url =
    text
      .slice(at + ", url: ".length)
      .trim()
      .split(/[\s,]/u)[0] ?? "";
  return { message: text.slice(0, at).trim(), url };
}

const jsonField = (text: string, field: string): string | null => {
  const match = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "u").exec(text);
  if (match?.[1] === undefined) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
};

/**
 * The platform's refusal in a failed turn's message, or null for any other failure. A refusal
 * names the platform's address in Codex's words; one sent elsewhere is not the platform's.
 */
export function parseZharfRefusal(
  failure: Pick<OrchestrationV2ProviderFailure, "message" | "code">,
  platform: string,
): ZharfRefusal | null {
  const text = failure.message.trim();
  const codex = CODEX_FORM.exec(text);
  if (codex?.[1] !== undefined && codex[2] !== undefined) {
    const { message, url } = withoutUrl(codex[2]);
    if (url !== null && !url.startsWith(`${platform}/`)) return null;
    const body = message.startsWith("{") ? message : null;
    return {
      status: codex[1] === "402" ? 402 : 403,
      code: body ? jsonField(body, "code") : null,
      message: body ? (jsonField(body, "message") ?? message) : message,
    };
  }
  const claude = CLAUDE_FORM.exec(text);
  const status = claude?.[1] ?? /^api_error_(402|403)$/u.exec(failure.code ?? "")?.[1] ?? null;
  if (status === null) return null;
  const body = claude?.[2] ?? text;
  return {
    status: status === "402" ? 402 : 403,
    code: jsonField(body, "code"),
    message: jsonField(body, "message") ?? body,
  };
}

const CODES: Readonly<Record<string, ZharfRefusalCode | null>> = {
  plan_tier_locked: "zharf_plan_tier_locked",
  plan_model_not_covered: "zharf_plan_model_not_covered",
  plan_allowance_used: "zharf_plan_allowance_used",
  trial_daily_used: "zharf_trial_daily_used",
  trial_allowance_used: "zharf_trial_allowance_used",
  insufficient_balance: "zharf_wallet_empty",
  // Refusals the plan does not explain: shown as the platform words them.
  key_spend_limit: null,
  suspended: null,
};

/** The platform's words for each refusal (src/plans/funding.ts, src/gateway.ts in zharf-platform). */
const PHRASES: ReadonlyArray<readonly [RegExp, ZharfRefusalCode | null]> = [
  [/spending limit|key's remaining limit|account is suspended/iu, null],
  [/ is on the \w+ plan and up/u, "zharf_plan_tier_locked"],
  [/on no plan|not on any plan|no plan covers/iu, "zharf_plan_model_not_covered"],
  [/today's trial allowance is used up/iu, "zharf_trial_daily_used"],
  [/trial allowance is used up/iu, "zharf_trial_allowance_used"],
  [
    /allowance for this month is used up|month's allowance is used up/iu,
    "zharf_plan_allowance_used",
  ],
  [
    /paid from your wallet|balance is too low|more than your (?:available balance|wallet)/iu,
    "zharf_wallet_empty",
  ],
];

/** Whether neither the platform's code nor its words say which refusal it was. */
export const needsModelTier = (refusal: ZharfRefusal): boolean =>
  !(refusal.code !== null && Object.hasOwn(CODES, refusal.code)) &&
  !PHRASES.some(([pattern]) => pattern.test(refusal.message));

/**
 * Which refusal it was. The platform's code when the agent passed it on, else its words, else
 * who pays as the balance read after the refusal tells it: the plan (as the platform decides:
 * the trial's day when it holds less than the plan) or the wallet. `modelTier`: the turn's model's
 * tier (GET /api/plans), null for a model on no plan, undefined when unknown.
 */
export function zharfRefusalCode(input: {
  readonly refusal: ZharfRefusal;
  readonly balance: ZharfBalance | null;
  readonly modelTier?: string | null | undefined;
}): ZharfRefusalCode | null {
  const { refusal, balance, modelTier } = input;
  // Another refusal the platform names (phone_required, …) is shown in its own words.
  if (refusal.code !== null)
    return Object.hasOwn(CODES, refusal.code) ? CODES[refusal.code]! : null;
  for (const [pattern, code] of PHRASES) if (pattern.test(refusal.message)) return code;
  const plan = balance ? coveringPlan(balance) : null;
  if (refusal.status === 403) {
    // A 403 is the plan's only with a plan whose tiers say so; a suspension stays as it is.
    if (plan === null || modelTier === undefined) return null;
    if (modelTier === null) return "zharf_plan_model_not_covered";
    return plan.tiers.includes(modelTier) ? null : "zharf_plan_tier_locked";
  }
  if (plan === null || balance?.wallet_after_plan === true || modelTier === null) {
    return "zharf_wallet_empty";
  }
  if (plan.today && amount(plan.today.left) < amount(plan.left)) return "zharf_trial_daily_used";
  return plan.kind === "trial" ? "zharf_trial_allowance_used" : "zharf_plan_allowance_used";
}

const MESSAGES: Record<ZharfRefusalCode, string> = {
  zharf_plan_tier_locked:
    "This model is not on your Zharf plan. Pick a model your plan covers, or turn on Continue from wallet.",
  zharf_plan_model_not_covered:
    "No Zharf plan covers this model, so only your wallet can pay for it. Turn on Continue from wallet, or pick a model your plan covers.",
  zharf_plan_allowance_used:
    "Your Zharf plan's allowance for this period is used up. Continue from your wallet, or take a bigger plan.",
  zharf_trial_daily_used:
    "Today's Zharf trial allowance is used up. It opens again at midnight, Tehran time.",
  zharf_trial_allowance_used:
    "Your Zharf trial allowance is used up. Buy a plan, or continue from your wallet.",
  zharf_wallet_empty: "Your Zharf wallet is too low for this call. Top up to continue.",
};

/**
 * The failure the app shows instead: a usage limit, so the thread stops and asks, holds its queue
 * and resumes from the composer once the person chooses, with when it opens again where known.
 */
export function zharfRefusalFailure(input: {
  readonly code: ZharfRefusalCode;
  readonly balance: ZharfBalance | null;
  readonly now: number;
}): OrchestrationV2ProviderFailure {
  const plan = input.balance ? coveringPlan(input.balance) : null;
  const resetAt =
    input.code === "zharf_trial_daily_used"
      ? isoOf(nextTehranMidnight(input.now))
      : input.code === "zharf_plan_allowance_used" && plan !== null
        ? isoOf(Date.parse(plan.ends_at))
        : undefined;
  return {
    class: "usage_limit",
    code: input.code,
    message: MESSAGES[input.code],
    retryable: false,
    resetAt: resetAt ?? null,
  };
}
