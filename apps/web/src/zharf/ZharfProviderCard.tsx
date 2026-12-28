import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../hooks/useSettings";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { ProviderAuthenticationSection } from "../components/settings/ProviderAuthenticationSection";
import { SettingsGroup } from "../components/settings/SettingsGroup";
import { T3Wordmark } from "../components/T3Wordmark";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { ZHARF_INSTANCES, zharfSignInProvider } from "./zharfAgents";

/**
 * Zharf at the top of Add provider. With the Zharf agents in place it signs them in; after the
 * user removed both it adds them back, and the server points them at the platform as they are saved.
 */
export function ZharfProviderCard({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const zharf = zharfSignInProvider(providers);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const [adding, setAdding] = useState(false);

  const addAgents = async () => {
    setAdding(true);
    for (const agent of ZHARF_INSTANCES) {
      const result = await persistProviderInstance({
        operation: "upsert",
        instanceId: agent.instanceId,
        instance: { driver: agent.driver, displayName: agent.displayName },
      });
      if (result._tag === "Failure") {
        const cause = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not add the Zharf agents`,
          ...(cause instanceof Error ? { description: cause.message } : {}),
        });
        break;
      }
    }
    setAdding(false);
  };

  return (
    <div className="rounded-lg bg-card px-3 py-3 ring-1 ring-black/5 dark:bg-white/3 dark:ring-white/5">
      <div className="flex items-center gap-3">
        <T3Wordmark aria-hidden className="size-4 shrink-0 text-foreground" />
        <div className="min-w-0 flex-1">
          {/* oxlint-disable-next-line t3code/no-untranslated-copy -- the product name stays as it is */}
          <div className="text-sm font-medium text-foreground">Zharf</div>
          <p className="text-xs text-muted-foreground">
            <T>Claude Code and Codex on Zharf's models. One sign-in covers both.</T>
          </p>
        </div>
        {zharf === undefined ? (
          <Button
            size="xs"
            variant="outline"
            disabled={adding || !canManageProviders}
            onClick={() => void addAgents()}
          >
            <T>Add Zharf agents</T>
          </Button>
        ) : null}
      </div>
      {zharf !== undefined ? (
        // Cancels the row's own padding, so it lines up with the name above.
        <SettingsGroup variant="plain" className="-mx-3 sm:-mx-4">
          <ProviderAuthenticationSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={zharf.instanceId}
            // The platform's device flow saves a key; it needs neither agent's CLI installed.
            provider={{ ...zharf, installed: true }}
            readOnly={!canManageProviders}
            openBrowserOnStart
          />
        </SettingsGroup>
      ) : null}
    </div>
  );
}
