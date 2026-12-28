import { RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2PlanArtifact } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { findReadyPlan, resolvePlanMode } from "./zharfPlanMode";

const obeys = { showInteractionModeToggle: true };
const ignores = { showInteractionModeToggle: false };

describe("the mode the next message is sent in", () => {
  it("offers plan mode only where the agent says that it obeys it", () => {
    expect(resolvePlanMode({ threadMode: "default", started: false, providers: [obeys] })).toEqual({
      offered: true,
      mode: "default",
    });
    for (const provider of [ignores, {}, null, undefined]) {
      expect(
        resolvePlanMode({ threadMode: "default", started: true, providers: [provider] }).offered,
      ).toBe(false);
    }
  });

  it("keeps the mode a started thread has, whoever set it, and shows the way out", () => {
    expect(resolvePlanMode({ threadMode: "plan", started: true, providers: [obeys] }).mode).toBe(
      "plan",
    );
    expect(resolvePlanMode({ threadMode: "plan", started: true, providers: [ignores] })).toEqual({
      offered: true,
      mode: "plan",
    });
  });

  it("starts a new thread in plan mode only if every picked agent obeys it", () => {
    const start = (providers: ReadonlyArray<typeof obeys>) =>
      resolvePlanMode({ threadMode: "plan", started: false, providers });
    expect(start([obeys, obeys])).toEqual({ offered: true, mode: "plan" });
    expect(start([obeys, ignores])).toEqual({ offered: false, mode: "default" });
    expect(start([])).toEqual({ offered: false, mode: "default" });
  });
});

describe("the plan that waits for an answer", () => {
  const run = RunId.make("run-2");
  const plan = (over: object) =>
    ({
      id: "plan-2",
      kind: "proposed_plan",
      status: "active",
      runId: run,
      markdown: "# Plan",
      ...over,
    }) as OrchestrationV2PlanArtifact;
  const ready = (over: object = {}) =>
    findReadyPlan({
      plans: [plan({ id: "plan-1", runId: RunId.make("run-1") }), plan({})],
      mode: "plan",
      latestRunId: run,
      settled: true,
      awaitingAnswer: false,
      ...over,
    })?.id ?? null;

  it("is the one that the last run wrote", () => {
    expect(ready()).toBe("plan-2");
    expect(ready({ latestRunId: RunId.make("run-3") })).toBeNull();
    expect(ready({ plans: [plan({ status: "completed" })] })).toBeNull();
    expect(ready({ plans: [plan({ kind: "todo_list", steps: [] })] })).toBeNull();
  });

  it("waits for the run to end and for open questions, and is gone outside plan mode", () => {
    expect(ready({ settled: false })).toBeNull();
    expect(ready({ awaitingAnswer: true })).toBeNull();
    expect(ready({ mode: "default" })).toBeNull();
    expect(ready({ latestRunId: null })).toBeNull();
  });
});
