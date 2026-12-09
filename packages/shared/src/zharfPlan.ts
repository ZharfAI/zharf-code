/**
 * What the server and the clients agree on about a Zharf plan (zharf/README.md, "Plans"): the
 * ids of its usage windows, the failure codes of a turn the plan or the wallet would not pay for,
 * and the ids that turn «ادامه با کیف پول» on and off.
 */

/** The plan's allowance for its period: a month for a paid plan. */
export const ZHARF_PLAN_WINDOW_ID = "zharf-plan";
/** A trial's day, which opens again at midnight in Tehran. */
export const ZHARF_TRIAL_DAY_WINDOW_ID = "zharf-trial-day";

export function isZharfWindowId(id: string): boolean {
  return id === ZHARF_PLAN_WINDOW_ID || id === ZHARF_TRIAL_DAY_WINDOW_ID;
}

export const ZHARF_REFUSAL_CODES = [
  /** The model is on a higher plan. */
  "zharf_plan_tier_locked",
  /** The model is on no plan, so only the wallet can pay for it. */
  "zharf_plan_model_not_covered",
  "zharf_plan_allowance_used",
  "zharf_trial_daily_used",
  "zharf_trial_allowance_used",
  /** The wallet had to pay and holds too little. */
  "zharf_wallet_empty",
] as const;
export type ZharfRefusalCode = (typeof ZHARF_REFUSAL_CODES)[number];

export function isZharfRefusalCode(code: string | null | undefined): code is ZharfRefusalCode {
  return (ZHARF_REFUSAL_CODES as ReadonlyArray<string | null | undefined>).includes(code);
}

/**
 * The switch rides the reset-credit request (`provider.consumeResetCredit`): like a reset credit,
 * it lets an agent go on past its plan's limit, and it needs no request of its own.
 */
export const ZHARF_WALLET_ON_CREDIT_ID = "zharf-wallet-after-plan:on";
export const ZHARF_WALLET_OFF_CREDIT_ID = "zharf-wallet-after-plan:off";

/** Tehran keeps UTC+3:30 all year (no daylight saving since 2022). */
const TEHRAN_OFFSET_MS = 210 * 60_000;
const DAY_MS = 86_400_000;

/** When the next Tehran day begins, in epoch milliseconds: when a trial's day opens again. */
export function nextTehranMidnight(now: number): number {
  const local = now + TEHRAN_OFFSET_MS;
  return local - (((local % DAY_MS) + DAY_MS) % DAY_MS) + DAY_MS - TEHRAN_OFFSET_MS;
}
