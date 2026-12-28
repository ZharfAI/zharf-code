import type {
  ServerProviderUsageWallet,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import {
  ZHARF_PLAN_WINDOW_ID,
  ZHARF_TRIAL_DAY_WINDOW_ID,
  isZharfRefusalCode,
  type ZharfRefusalCode,
} from "@t3tools/shared/zharfPlan";
import { providerErrorPresentation } from "@t3tools/client-runtime/work-log/presentation";
import { msg, mSource, type Msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

/**
 * What a Zharf plan's usage and refusals say (apps/server/src/zharf/ZharfPlan.ts sends them).
 * The server's own text stays English, so the windows and refusals are named here by their ids.
 */

/** The two ways to pay (apps/server/src/zharf/ZharfSignIn.ts), named by their method ids. */
export const ZHARF_API_KEY_METHOD = "zharf-api-key";
const AUTH_METHODS: Readonly<Record<string, string | Msg>> = {
  zharf: msg`Zharf account`,
  [ZHARF_API_KEY_METHOD]: msg({ context: "sign in to Zharf with a key made by hand" })`API key`,
};

export function zharfAuthMethodName(
  methodId: string,
  resolve: MessageResolver = mSource,
): string | undefined {
  const name = AUTH_METHODS[methodId];
  return name === undefined ? undefined : resolve(name);
}

/** The field the API-key sign-in asks for. */
export function zharfAuthFieldLabel(
  fieldName: string,
  resolve: MessageResolver = mSource,
): string | undefined {
  return fieldName === "apiKey" ? resolve(msg`Zharf API key`) : undefined;
}

/** A Zharf window's name in the reader's language; undefined for any other window. */
export function zharfWindowLabel(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
  resolve: MessageResolver = mSource,
): string | undefined {
  if (window.id === ZHARF_PLAN_WINDOW_ID) {
    return resolve(msg`${{ plan: window.label }} plan`);
  }
  if (window.id === ZHARF_TRIAL_DAY_WINDOW_ID) {
    return resolve(msg({ context: "a Zharf trial's allowance for today" })`Today`);
  }
  return undefined;
}

/** The wallet's amount, to two decimals: the platform states it to the millionth. */
export function zharfWalletAmount(wallet: Pick<ServerProviderUsageWallet, "available">): number {
  const amount = Number(wallet.available);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

/** Who pays for the agents' work: the plan and then maybe the wallet, or the wallet alone. */
export function zharfPayer(
  wallet: ServerProviderUsageWallet,
  resolve: MessageResolver = mSource,
): string {
  if (wallet.apiKey) return resolve(msg`API key, paid from your wallet.`);
  if (wallet.plan === undefined) return resolve(msg`Paid from your wallet.`);
  return wallet.paysAfterLimits
    ? resolve(msg`Paid by your ${{ plan: wallet.plan }} plan, then your wallet.`)
    : resolve(
        msg`Paid by your ${{ plan: wallet.plan }} plan. When it runs out, the agents stop and ask.`,
      );
}

const TITLES: Record<ZharfRefusalCode, string | Msg> = {
  zharf_plan_tier_locked: msg`This model is not on your plan`,
  zharf_plan_model_not_covered: msg`No plan covers this model`,
  zharf_plan_allowance_used: msg`Your plan's allowance is used up`,
  zharf_trial_daily_used: msg`Today's trial allowance is used up`,
  zharf_trial_allowance_used: msg`Your trial allowance is used up`,
  zharf_wallet_empty: msg`Your wallet is too low`,
};

export function zharfRefusalTitle(
  code: ZharfRefusalCode,
  resolve: MessageResolver = mSource,
): string {
  return resolve(TITLES[code]);
}

/** An error row's text: a Zharf plan or wallet refusal is final, whatever the agent retried before it. */
export function errorPresentation(
  ...[item, resolve = mSource, locale]: Parameters<typeof providerErrorPresentation>
): ReturnType<typeof providerErrorPresentation> {
  if (!isZharfRefusalCode(item.failure.code)) {
    return providerErrorPresentation(item, resolve, locale);
  }
  return {
    label: zharfRefusalTitle(item.failure.code, resolve),
    detail: zharfRefusalDescription(item.failure.code, null, undefined, resolve),
  };
}

/**
 * What to do next. `opensAt` is when the allowance opens again, formatted; `wallet` the agent's
 * wallet as last read, which says whether «ادامه با کیف پول» is already on.
 */
export function zharfRefusalDescription(
  code: ZharfRefusalCode,
  opensAt: string | null,
  wallet: ServerProviderUsageWallet | undefined,
  resolve: MessageResolver = mSource,
): string {
  if (wallet?.paysAfterLimits && code !== "zharf_wallet_empty") {
    return resolve(msg`Continue from wallet is on. Resume the thread to go on.`);
  }
  switch (code) {
    case "zharf_plan_tier_locked":
      return resolve(msg`Pick a model your plan covers, or continue from your wallet.`);
    case "zharf_plan_model_not_covered":
      return resolve(
        msg`Only your wallet can pay for this model. Pick a model your plan covers, or continue from your wallet.`,
      );
    case "zharf_plan_allowance_used":
      return opensAt
        ? resolve(
            msg`Continue from your wallet, or take a bigger plan. Your allowance renews ${{ time: opensAt }}.`,
          )
        : resolve(msg`Continue from your wallet, or take a bigger plan.`);
    case "zharf_trial_daily_used":
      return opensAt
        ? resolve(
            msg`It opens again ${{ time: opensAt }}. Until then, you can continue from your wallet.`,
          )
        : resolve(
            msg`It opens again at midnight, Tehran time. Until then, you can continue from your wallet.`,
          );
    case "zharf_trial_allowance_used":
      return resolve(msg`Buy a plan, or continue from your wallet.`);
    case "zharf_wallet_empty":
      return wallet
        ? resolve(
            msg`Your wallet has ${{ amount: zharfWalletAmount(wallet) }} ZHARF. Top up to continue.`,
          )
        : resolve(msg`Top up your wallet to continue.`);
  }
}
