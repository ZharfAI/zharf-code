import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2PlanArtifact } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";

/**
 * Plan mode in the app's own window. Upstream took its switch away and sends every
 * message in build mode, but the engine and the agents still have it. The thread holds the mode, so
 * this window, the remote page and the phone apps show and change the same one.
 */
type PlanModeProvider = Pick<ServerProvider, "showInteractionModeToggle"> | null | undefined;

/** An agent offers the switch only if it says that it obeys it. */
const obeysPlanMode = (provider: PlanModeProvider): boolean =>
  provider?.showInteractionModeToggle === true;

/** The agents the next message goes to: the picked ones, or the selected one. */
export function planModeProviders<P>(
  selections: ReadonlyArray<ModelSelection> | null,
  selected: P,
  find: (instanceId: ProviderInstanceId) => P,
): ReadonlyArray<P> {
  return selections === null
    ? [selected]
    : selections.map((selection) => find(selection.instanceId));
}

/**
 * The mode the next message is sent in, and whether the switch shows. A started thread keeps the mode
 * it has, whoever set it, and shows the way out of it. A new one starts in plan mode only if every
 * agent it goes to obeys it.
 */
export function resolvePlanMode(input: {
  readonly threadMode: ProviderInteractionMode | null | undefined;
  readonly started: boolean;
  readonly providers: ReadonlyArray<PlanModeProvider>;
}): { readonly offered: boolean; readonly mode: ProviderInteractionMode } {
  const obeyed = input.providers.length > 0 && input.providers.every(obeysPlanMode);
  const on = input.threadMode === "plan" && (obeyed || input.started);
  return { offered: obeyed || on, mode: on ? "plan" : "default" };
}

export type ProposedPlan = Extract<OrchestrationV2PlanArtifact, { readonly kind: "proposed_plan" }>;

/** The plan that waits for an answer: the last run wrote it, and nothing else is going on. */
export function findReadyPlan(input: {
  readonly plans: ReadonlyArray<OrchestrationV2PlanArtifact> | undefined;
  readonly mode: ProviderInteractionMode;
  readonly latestRunId: RunId | null;
  readonly settled: boolean;
  readonly awaitingAnswer: boolean;
}): ProposedPlan | null {
  if (input.mode !== "plan" || !input.settled || input.awaitingAnswer) return null;
  if (input.latestRunId === null) return null;
  return (
    input.plans?.findLast(
      (plan): plan is ProposedPlan =>
        plan.kind === "proposed_plan" &&
        plan.status === "active" &&
        plan.runId === input.latestRunId,
    ) ?? null
  );
}
