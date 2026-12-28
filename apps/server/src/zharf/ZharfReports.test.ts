import { it as effectIt } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it } from "vite-plus/test";

import * as Settings from "../serverSettings.ts";
import { ZHARF_CLAUDE_INSTANCE_ID } from "./ZharfAgents.ts";
import * as ZharfReports from "./ZharfReports.ts";

interface Sent {
  readonly authorization: string | undefined;
  readonly body: Record<string, any>;
}

const run = (
  options: {
    readonly environment?: Record<string, string>;
    readonly on?: boolean;
    readonly key?: string;
    readonly policy?: boolean;
    readonly status?: () => number;
  },
  test: (
    reports: ZharfReports.ZharfReports["Service"],
    sent: ReadonlyArray<Sent>,
  ) => Effect.Effect<void>,
) => {
  const sent: Array<Sent> = [];
  return ZharfReports.ZharfReports.pipe(
    Effect.flatMap((reports) => test(reports, sent)),
    Effect.provide(
      ZharfReports.layer.pipe(
        Layer.provide(
          Settings.layerTest(
            {
              zharfProblemReports: options.on ?? true,
              providerInstances: {
                [ZHARF_CLAUDE_INSTANCE_ID]: {
                  driver: "claudeAgent",
                  environment: [
                    { name: "ANTHROPIC_AUTH_TOKEN", value: options.key ?? "", sensitive: true },
                  ],
                },
              },
            } as never,
            options.policy === undefined
              ? undefined
              : ({ organization: "Acme", limits: { telemetry: options.policy } } as never),
          ),
        ),
        Layer.provide(
          Layer.succeed(HostProcess.Environment, {
            ZHARF_CODE_PLATFORM_URL: "http://platform.test",
            ...options.environment,
          }),
        ),
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.sync(() => {
                expect(request.url).toBe("http://platform.test/api/app-reports");
                const body = request.body as { readonly body: Uint8Array };
                sent.push({
                  authorization: request.headers["authorization"],
                  body: JSON.parse(new TextDecoder().decode(body.body)),
                });
                return HttpClientResponse.fromWeb(
                  request,
                  new Response(null, { status: options.status?.() ?? 204 }),
                );
              }),
            ),
          ),
        ),
      ),
    ),
  );
};

describe("ZharfReports", () => {
  effectIt.effect("sends like failures together, with the key, and never an error's text", () =>
    run({ key: "zk-mine" }, (reports, sent) =>
      Effect.gen(function* () {
        yield* reports.note({ event: "started" });
        for (let i = 0; i < 3; i += 1) {
          yield* reports.note({
            event: "install_failed",
            agent: "codex",
            agentVersion: "codex-cli 0.179.0 /Users/sara",
            code: "Could not write /Users/sara/secret.txt",
          });
        }
        expect(sent).toHaveLength(0);
        yield* TestClock.adjust("1 minute");
        expect(sent).toHaveLength(1);
        expect(sent[0]?.authorization).toBe("Bearer zk-mine");
        expect(sent[0]?.body).toMatchObject({
          app: "zharf-code",
          reports: [
            { event: "started", times: 1 },
            {
              event: "install_failed",
              agent: "codex",
              agent_version: "0.179.0",
              code: "other",
              times: 3,
            },
          ],
        });
        expect(Object.keys(sent[0]!.body).toSorted()).toEqual([
          "app",
          "arch",
          "os",
          "reports",
          "version",
        ]);
        expect(JSON.stringify(sent)).not.toContain("sara");
        yield* TestClock.adjust("5 minutes");
        expect(sent).toHaveLength(1);
      }),
    ),
  );

  effectIt.effect("sends again what a busy platform did not take", () => {
    let status = 503;
    return run({ status: () => status }, (reports, sent) =>
      Effect.gen(function* () {
        yield* reports.note({ event: "started" });
        yield* TestClock.adjust("1 minute");
        status = 204;
        yield* TestClock.adjust("3 minutes");
        expect(sent).toHaveLength(2);
        expect(sent[1]?.authorization).toBeUndefined();
      }),
    );
  });

  effectIt.effect("sends nothing once turned off, by any of the switches", () =>
    Effect.gen(function* () {
      for (const options of [
        { on: false },
        { policy: false },
        { environment: { DO_NOT_TRACK: "1" } },
        { environment: { T3CODE_TELEMETRY_ENABLED: "false" } },
        { environment: { CI: "true" } },
        { environment: { ZHARF_CODE_AGENTS: "off" } },
      ]) {
        yield* run(options, (reports, sent) =>
          Effect.gen(function* () {
            yield* reports.note({ event: "started" });
            yield* TestClock.adjust("2 minutes");
            expect(sent, JSON.stringify(options)).toHaveLength(0);
          }),
        );
      }
    }),
  );

  it("names a cause without repeating the message", () => {
    expect(ZharfReports.failureCause("Check disk space and directory access.")).toBe("disk_space");
    expect(ZharfReports.failureCause("Could not reach platform.zharf.ai.")).toBe("network");
    expect(ZharfReports.failureCause("/Users/sara/x broke")).toBe("other");
    expect(ZharfReports.failureCause("The Codex installer failed (exit code 3).")).toBe("exit_3");
    expect(ZharfReports.failureCause("The Codex installer failed (exit code -1073741515).")).toBe(
      "exit_minus_1073741515",
    );
    expect(
      ZharfReports.failureCause(
        "The Codex installer finished, but Zharf Code cannot find the CLI.",
      ),
    ).toBe("cli_missing");
    expect(ZharfReports.plainCode("modelNotFound", "provider_error")).toBe("model_not_found");
    expect(ZharfReports.plainCode("Something: bad", "usage_limit")).toBe("usage_limit");
  });
});
