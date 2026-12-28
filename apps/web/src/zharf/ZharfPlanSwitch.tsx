import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import { msg, useGT } from "gt-react";
import { PencilRulerIcon } from "lucide-react";

import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import {
  ComposerControl,
  ComposerControlIcon,
  type ComposerControlSize,
} from "../components/chat/ComposerControl";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import type { MessageResolver } from "../i18n/messages";
import { useThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { resolvePlanMode } from "./zharfPlanMode";

/** The switch beside the model picker. Null where the agent does not obey plan mode. */
export function useZharfPlanSwitch(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly draftId: DraftId | null;
  readonly providers: ReadonlyArray<ServerProvider | undefined>;
}) {
  const shell = useThreadShell(
    input.threadId === null ? null : scopeThreadRef(input.environmentId, input.threadId),
  );
  const draftMode = useComposerDraftStore((store) =>
    input.draftId === null ? null : (store.getDraftSession(input.draftId)?.interactionMode ?? null),
  );
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const setThreadMode = useOrchestrationCommand(threadEnvironment.setInteractionMode);
  const started = shell !== null;
  const { offered, mode } = resolvePlanMode({
    threadMode: shell?.interactionMode ?? draftMode,
    started,
    providers: input.providers,
  });
  if (!offered || (shell === null && input.draftId === null)) return null;
  return {
    mode,
    onChange: (next: ProviderInteractionMode) => {
      if (shell !== null) {
        void setThreadMode({
          environmentId: input.environmentId,
          input: {
            threadId: shell.id,
            interactionMode: next,
            createdAt: new Date().toISOString(),
          },
        });
      } else if (input.draftId !== null) {
        setDraftThreadContext(input.draftId, { interactionMode: next });
      }
    },
  };
}

export function ZharfPlanSwitch({
  mode,
  size,
  onChange,
}: {
  readonly mode: ProviderInteractionMode;
  readonly size: ComposerControlSize;
  readonly onChange: (mode: ProviderInteractionMode) => void;
}) {
  const gt = useGT();
  const on = mode === "plan";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            type="button"
            size={size}
            aria-pressed={on}
            aria-label={gt`Plan mode`}
            data-zharf-plan-switch
            onClick={() => onChange(on ? "default" : "plan")}
          />
        }
      >
        <ComposerControlIcon
          icon={PencilRulerIcon}
          size={size}
          {...(on ? { className: "text-current" } : {})}
        />
        <span data-composer-control-label className={size === "xs" ? "sr-only" : undefined}>
          {gt({ context: "badge, noun" })`Plan`}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="top">
        {on
          ? gt`Plan mode is on: the agent writes a plan and changes nothing. Click to turn it off.`
          : gt`Plan mode: the agent writes a plan first and changes nothing until you say so.`}
      </TooltipPopup>
    </Tooltip>
  );
}

/** Above the composer once a plan is written: carry it out, or type what to change. */
export function planReadyBannerItem(
  input: {
    readonly planId: string;
    readonly disabled: boolean;
    readonly onCarryOut: () => void;
  },
  resolve: MessageResolver,
): ComposerBannerStackItem {
  return {
    id: `zharf-plan-ready:${input.planId}`,
    variant: "info",
    icon: <PencilRulerIcon />,
    title: resolve(msg("The plan is ready")),
    description: resolve(msg("Carry it out, or write what to change.")),
    actions: (
      <Button size="xs" disabled={input.disabled} onClick={input.onCarryOut}>
        {resolve(msg("Carry out the plan"))}
      </Button>
    ),
  };
}
