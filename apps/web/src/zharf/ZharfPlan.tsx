import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWallet,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import {
  ZHARF_WALLET_OFF_CREDIT_ID,
  ZHARF_WALLET_ON_CREDIT_ID,
  type ZharfRefusalCode,
} from "@t3tools/shared/zharfPlan";
import { mSource, useGT, useMessages } from "gt-react";
import { WalletIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { MessageResolver } from "../i18n/messages";
import { ensureLocalApi } from "../localApi";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { formatUpcomingTimestamp } from "../timestampFormat";
import { T3Wordmark } from "../components/T3Wordmark";
import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";
import { ZharfTopUpButton } from "./ZharfTopUp";
import {
  zharfPayer,
  zharfRefusalDescription,
  zharfRefusalTitle,
  zharfWalletAmount,
} from "./zharfPlanCopy";

/** The platform a Zharf agent's usage links to: its plans or wallet page, without the page. */
export function zharfPlatformOf(limits: ServerProviderUsageLimits | undefined): string | null {
  const url = limits?.externalUsage?.url;
  return url ? url.replace(/\/(?:plans|wallet)$/u, "") : null;
}

const openPage = (url: string) => void ensureLocalApi().shell.openExternal(url);

/**
 * «ادامه با کیف پول»: the wallet pays what the plan cannot, instead of the agents stopping. The
 * switch rides the reset-credit request (`@t3tools/shared/zharfPlan`).
 */
function useWalletSwitch(environmentId: EnvironmentId, instanceId: ProviderInstanceId) {
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, { reportFailure: false });
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [busy, setBusy] = useState(false);
  const gt = useGT();
  const set = async (on: boolean) => {
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setBusy(true);
    const result = await consume({
      environmentId,
      input: { instanceId, creditId: on ? ZHARF_WALLET_ON_CREDIT_ID : ZHARF_WALLET_OFF_CREDIT_ID },
    });
    setBusy(false);
    if (result._tag === "Success") return;
    const cause = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt`Could not change Continue from wallet`,
      ...(cause instanceof Error ? { description: cause.message } : {}),
    });
  };
  return { canManage, busy, set };
}

/**
 * A Zharf agent's wallet beside its plan's bars: who pays, what the wallet holds, and the switch.
 * Shown where the app lists usage limits (the /usage card).
 */
export function ZharfWalletDetails({
  environmentId,
  instanceId,
  limits,
  wallet,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly limits: ServerProviderUsageLimits;
  readonly wallet: ServerProviderUsageWallet;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { canManage, busy, set } = useWalletSwitch(environmentId, instanceId);
  const platform = zharfPlatformOf(limits);
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-xs">
      <span className="text-muted-foreground">{zharfPayer(wallet, messages)}</span>
      <span className="flex min-w-0 items-center gap-2">
        <WalletIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-muted-foreground">
          {gt({ context: "a Zharf account's prepaid balance" })`Wallet`}
        </span>
        <span className="font-medium text-foreground tabular-nums">
          {gt`${{ amount: zharfWalletAmount(wallet) }} ZHARF`}
        </span>
        {platform ? (
          <ZharfTopUpButton
            environmentId={environmentId}
            instanceId={instanceId}
            platform={platform}
            byHandMadeKey={wallet.apiKey === true}
            className="ms-auto"
          />
        ) : null}
      </span>
      {wallet.paysAfterLimits !== undefined ? (
        <label className="flex min-w-0 items-center gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="text-foreground">{gt`Continue from wallet`}</span>
            <span className="text-muted-foreground">
              {gt`When the plan can't pay, the wallet pays instead of the agents stopping.`}
            </span>
          </span>
          <Switch
            size="sm"
            className="ms-auto"
            checked={wallet.paysAfterLimits}
            disabled={busy || !canManage}
            onCheckedChange={(checked) => void set(checked)}
          />
        </label>
      ) : null}
    </div>
  );
}

function RefusalActions({
  code,
  environmentId,
  provider,
  recoveryActions,
}: {
  readonly code: ZharfRefusalCode;
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
  readonly recoveryActions: ReactNode;
}) {
  const gt = useGT();
  const { canManage, busy, set } = useWalletSwitch(environmentId, provider.instanceId);
  const wallet = provider.usageLimits?.wallet;
  const platform = zharfPlatformOf(provider.usageLimits) ?? provider.auth.endpoint ?? null;
  const walletPays = code === "zharf_wallet_empty" || wallet?.paysAfterLimits === true;
  return (
    <>
      {recoveryActions}
      {!walletPays && wallet?.paysAfterLimits === false ? (
        <Button
          size="xs"
          variant="default"
          disabled={busy || !canManage}
          onClick={() => void set(true)}
        >
          {busy ? gt`Saving...` : gt`Continue from wallet`}
        </Button>
      ) : null}
      {platform && walletPays ? (
        <ZharfTopUpButton
          environmentId={environmentId}
          instanceId={provider.instanceId}
          platform={platform}
          byHandMadeKey={wallet?.apiKey === true}
        />
      ) : null}
      {platform ? (
        <Button size="xs" variant="ghost" onClick={() => openPage(`${platform}/plans`)}>
          {gt({ context: "button, opens the Zharf plans page" })`Plans`}
        </Button>
      ) : null}
    </>
  );
}

/**
 * The card a Zharf agent's turn shows when the platform would not pay for it: what happened and
 * the ways on. The thread stops and asks; resuming it (the composer's Resume) tries again.
 */
export function zharfRefusalBannerItem(
  input: {
    readonly runId: RunId;
    readonly code: ZharfRefusalCode;
    readonly resetAt: string | null;
    readonly timestampFormat: TimestampFormat;
    readonly recoveryActions: ReactNode;
    readonly zharf: {
      readonly environmentId: EnvironmentId;
      readonly provider: ServerProvider;
    } | null;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  const opensAt =
    input.resetAt === null
      ? null
      : formatUpcomingTimestamp(
          input.resetAt,
          input.timestampFormat,
          undefined,
          undefined,
          resolve,
        );
  return {
    id: `usage-limit-recovery:${input.runId}`,
    variant: "warning",
    group: "environment",
    icon: <T3Wordmark aria-hidden />,
    title: zharfRefusalTitle(input.code, resolve),
    description: zharfRefusalDescription(
      input.code,
      opensAt,
      input.zharf?.provider.usageLimits?.wallet,
      resolve,
    ),
    actions: input.zharf ? (
      <RefusalActions
        code={input.code}
        environmentId={input.zharf.environmentId}
        provider={input.zharf.provider}
        recoveryActions={input.recoveryActions}
      />
    ) : (
      input.recoveryActions
    ),
  };
}
