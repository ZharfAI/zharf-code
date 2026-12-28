/**
 * What Zharf Code tells platform.zharf.ai of itself (docs/user/telemetry.md): its version, and what
 * failed, by short code. Built from closed lists, so an error's own text can never be sent.
 */
import type { ServerProvider } from "@t3tools/contracts/server";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveTelemetryStatus } from "@t3tools/shared/otelEnvironment";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as VendorCliInstallation from "../provider/VendorCliInstallation.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import { signedInKey, zharfAgent } from "./ZharfAgents.ts";
import * as ZharfPlatform from "./ZharfPlatform.ts";

export interface ZharfReport {
  readonly event:
    | "started"
    | "sign_in_failed"
    | "install_failed"
    | "update_failed"
    | "agent_failed"
    | "turn_failed";
  /** Lower-case words joined by `_`; anything else is sent as "other". */
  readonly code?: string | undefined;
  readonly agent?: "codex" | "claude" | undefined;
  readonly agentVersion?: string | null | undefined;
}

export class ZharfReports extends Context.Service<
  ZharfReports,
  { readonly note: (report: ZharfReport) => Effect.Effect<void> }
>()("t3/zharf/ZharfReports") {}

const CODE = /^[a-z][a-z0-9_]{0,47}$/u;
const VERSION = /\d+(?:\.\d+){1,3}/u;
const SEND_EVERY = "1 minute";
const MOST_KINDS = 20;

/** Known causes in an installer's message, which itself never leaves this computer. */
const CAUSES: ReadonlyArray<readonly [RegExp, string]> = [
  [/disk space|ENOSPC|no space/iu, "disk_space"],
  [/checksum|digest|integrity|sha-?256/iu, "checksum"],
  [/permission|EACCES|EPERM|access is denied/iu, "permission"],
  [/timed? ?out|took too long/iu, "timeout"],
  [/cannot find the CLI/iu, "cli_missing"],
  [/does not publish|not supported|unsupported/iu, "unsupported"],
  [/reach|network|connect|download|ENOTFOUND|resolve host/iu, "network"],
];
export const failureCause = (message: string | null | undefined): string => {
  const text = message ?? "";
  const cause = CAUSES.find(([pattern]) => pattern.test(text))?.[1];
  if (cause !== undefined) return cause;
  // An installer that says no more than its exit code: the code is the only lead there is.
  const exitCode = /\bexit code (-?\d{1,10})\b/u.exec(text)?.[1];
  return exitCode === undefined ? "other" : `exit_${exitCode.replace("-", "minus_")}`;
};

/** A failure's own code when it is a plain word, else its class. */
export const plainCode = (...candidates: ReadonlyArray<string | null | undefined>): string => {
  for (const candidate of candidates) {
    const code = (candidate ?? "")
      .replace(/([a-z])([A-Z])/gu, "$1_$2")
      .toLowerCase()
      .replace(/[\s.-]+/gu, "_");
    if (CODE.test(code)) return code;
  }
  return "other";
};

/** Off for tests, CI and anyone who turned telemetry off for upstream's own switches. */
const allowedHere = (environment: NodeJS.ProcessEnv) =>
  environment.ZHARF_CODE_AGENTS !== "off" &&
  resolveTelemetryStatus({ env: environment }).effectiveTier !== "off";

const wireReport = (report: ZharfReport) => ({
  event: report.event,
  ...(report.agent ? { agent: report.agent } : {}),
  ...(VERSION.test(report.agentVersion ?? "")
    ? { agent_version: VERSION.exec(report.agentVersion!)![0] }
    : {}),
  ...(report.event === "started"
    ? {}
    : { code: report.code !== undefined && CODE.test(report.code) ? report.code : "other" }),
});

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const environment = yield* HostProcess.Environment;
  const settings = yield* Settings.ServerSettingsService;
  const os = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  const platform = ZharfPlatform.platformUrl(environment);
  const allowed = allowedHere(environment) && settings.managedPolicy?.limits?.telemetry !== false;

  // Like failures are one report with a count, so a loop of them stays one line.
  const waiting = new Map<string, { report: ReturnType<typeof wireReport>; times: number }>();

  const send = Effect.gen(function* () {
    if (waiting.size === 0) return;
    const current = yield* settings.getSettings;
    if (!current.zharfProblemReports || current.telemetryTier === "off") {
      waiting.clear();
      return;
    }
    const batch = [...waiting];
    const key = signedInKey(current);
    const response = yield* http
      .execute(
        HttpClientRequest.post(`${platform}/api/app-reports`).pipe(
          ZharfPlatform.named,
          key === null ? (request) => request : HttpClientRequest.bearerToken(key),
          HttpClientRequest.bodyJsonUnsafe({
            app: "zharf-code",
            version: packageJson.version,
            os,
            arch,
            reports: batch.map(([, { report, times }]) => ({ ...report, times })),
          }),
        ),
      )
      .pipe(Effect.timeout("20 seconds"));
    // Kept only while the platform is busy: a report it does not take is not sent again.
    if (response.status === 429 || response.status >= 500) return;
    for (const [id, sent] of batch) {
      const now = waiting.get(id);
      if (now === undefined) continue;
      now.times -= sent.times;
      if (now.times <= 0) waiting.delete(id);
    }
  }).pipe(Effect.catchCause((cause) => Effect.logDebug("Zharf reports not sent", cause)));

  if (allowed) {
    yield* send.pipe(Effect.delay(SEND_EVERY), Effect.repeat(Schedule.forever), Effect.forkScoped);
  }

  return {
    note: (report) =>
      Effect.sync(() => {
        if (!allowed) return;
        const wire = wireReport(report);
        const id = Object.values(wire).join(" ");
        const known = waiting.get(id);
        if (known) known.times += 1;
        else if (waiting.size < MOST_KINDS) waiting.set(id, { report: wire, times: 1 });
      }),
  } satisfies ZharfReports["Service"];
});

export const layer = Layer.effect(ZharfReports, make);

const agentName = (driver: string) =>
  driver === "codex"
    ? ("codex" as const)
    : driver === "claudeAgent"
      ? ("claude" as const)
      : undefined;

/** Notes what the server's own services say failed: installs, updates and agents that do not start. */
export const layerWatch = Layer.effectDiscard(
  Effect.gen(function* () {
    // A build run from source is ours, not a user's.
    if ((yield* ServerConfig.ServerConfig).devUrl !== undefined) return;
    const { note } = yield* ZharfReports;
    const registry = yield* ProviderRegistry.ProviderRegistry;
    const codex = yield* CodexInstallation.CodexInstallation;
    const vendor = yield* VendorCliInstallation.VendorCliInstallation;

    yield* forkParked(note({ event: "started" }).pipe(Effect.repeat(Schedule.spaced("1 day"))));

    for (const [driver, changes] of [
      ["codex", codex.changes],
      ["codex", vendor.changes("codex")],
      ["claudeAgent", vendor.changes("claudeAgent")],
    ] as const) {
      let failed: string | null = null;
      yield* changes.pipe(
        Stream.runForEach((state) => {
          if (state.phase !== "failed" || state.operationId === failed) return Effect.void;
          failed = state.operationId;
          return note({
            event: "install_failed",
            agent: agentName(driver),
            agentVersion: state.version,
            code: failureCause(state.message),
          });
        }),
        Effect.forkScoped,
      );
    }

    // What was last said of each agent, so one failure seen in many snapshots is one report.
    const said = new Map<string, string>();
    const once = (id: string, what: string | null, report: ZharfReport) => {
      if (what === null) {
        said.delete(id);
        return Effect.void;
      }
      if (said.get(id) === what) return Effect.void;
      said.set(id, what);
      return note(report);
    };
    const look = (provider: ServerProvider) => {
      const agent = agentName(provider.driver);
      const update = provider.updateState;
      const broken =
        zharfAgent(provider.instanceId) !== undefined &&
        provider.enabled &&
        provider.installed &&
        provider.status === "error" &&
        provider.auth.status !== "unauthenticated";
      return Effect.andThen(
        once(
          `${provider.instanceId}:update`,
          update?.status === "failed" ? (update.finishedAt ?? "failed") : null,
          {
            event: "update_failed",
            agent,
            agentVersion: provider.version,
            code: failureCause(`${update?.message ?? ""} ${update?.output ?? ""}`),
          },
        ),
        once(`${provider.instanceId}:status`, broken ? (provider.message ?? "error") : null, {
          event: "agent_failed",
          agent,
          agentVersion: provider.version,
          code: failureCause(provider.message),
        }),
      );
    };
    yield* registry.streamChanges.pipe(
      Stream.runForEach((providers) =>
        Effect.forEach(
          providers.filter((provider) => agentName(provider.driver) !== undefined),
          look,
          { discard: true },
        ),
      ),
      Effect.forkScoped,
    );
  }),
).pipe(Layer.provide(layer));
