import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId, type ProviderInstanceConfig } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ProviderAdapterV2Event } from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ZHARF_WALLET_OFF_CREDIT_ID, ZHARF_WALLET_ON_CREDIT_ID } from "@t3tools/shared/zharfPlan";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { ZHARF_CLAUDE_INSTANCE_ID, ZHARF_CODEX_INSTANCE_ID } from "./ZharfAgents.ts";
import { zharfUsageLimits } from "./ZharfPlan.ts";
import * as ZharfSignIn from "./ZharfSignIn.ts";

const PLATFORM = "http://platform.test";
const KEY = "zk-test-key";
/** A key made by hand on the platform's keys page, which the platform accepts. */
const PASTED_KEY = "zk-pasted-key";

const MODELS = [
  {
    id: "claude-opus-5.5",
    name: "Claude Opus 5.5",
    owned_by: "Anthropic",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6 Astra",
    owned_by: "OpenAI",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "gpt-6-astra-pro",
    name: "GPT-6 Astra Pro",
    owned_by: "OpenAI",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    owned_by: "OpenAI",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "gpt-5.5",
    name: "GPT-5.5",
    owned_by: "OpenAI",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "gpt-5.4-mini",
    name: "GPT-5.4 Mini",
    owned_by: "OpenAI",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "glm-5.1",
    name: "GLM 5.1",
    owned_by: "Z.ai",
    output_modalities: ["text"],
    supported_parameters: ["tools"],
  },
  {
    id: "flux-pro",
    name: "FLUX Pro",
    owned_by: "Black Forest Labs",
    output_modalities: ["image"],
    supported_parameters: [],
  },
  {
    id: "plain-chat",
    owned_by: "Acme",
    output_modalities: ["text"],
    supported_parameters: ["temperature"],
  },
];

/** The platform's sign-in and model list: the key is handed out on the second poll. */
const fakePlatform = (requests: Array<string>, models: Array<unknown> = [...MODELS]) => {
  let polls = 0;
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const path = new URL(request.url).pathname;
        requests.push(`${request.method} ${path}`);
        const reply = (status: number, body: unknown) =>
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(body), {
              status,
              headers: { "content-type": "application/json" },
            }),
          );
        if (path === "/api/cli/device") {
          return reply(200, {
            device_code: "device-1",
            user_code: "ABCD-EFGH",
            verification_uri: `${PLATFORM}/cli`,
            verification_uri_complete: `${PLATFORM}/cli?code=ABCD-EFGH`,
            interval: 1,
            expires_in: 600,
          });
        }
        if (path === "/api/cli/token") {
          polls += 1;
          return polls < 2
            ? reply(428, { error: { code: "authorization_pending" } })
            : reply(200, { api_key: KEY });
        }
        if (path === "/v1/models") return reply(200, { data: models });
        if (path === "/v1/balance") {
          return request.headers.authorization === `Bearer ${PASTED_KEY}`
            ? reply(200, {
                currency: "ZHARF",
                available: "5",
                balance: "5",
                key: { spent: "0", spend_limit: null, client: null },
                plan: null,
                wallet_after_plan: false,
              })
            : reply(401, { error: { code: "bad_key", message: "Invalid or revoked API key." } });
        }
        return reply(404, {});
      }),
    ),
  );
};

const environment = Layer.succeed(HostProcess.Environment, {
  ...process.env,
  ZHARF_CODE_PLATFORM_URL: PLATFORM,
});

const baseLayer = (instances: Record<string, ProviderInstanceConfig> = {}) =>
  Layer.mergeAll(
    ServerConfig.layerTest(process.cwd(), { prefix: "zharf-sign-in-" }),
    ServerSettingsService.layerTest({ providerInstances: instances }),
    environment,
  ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const instances = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  return (yield* settings.getSettings).providerInstances;
});

const variable = (instance: ProviderInstanceConfig | undefined, name: string) =>
  instance?.environment?.find((entry) => entry.name === name);

const modelSlugs = (instance: ProviderInstanceConfig | undefined) =>
  (
    (instance?.config as { customModels?: ReadonlyArray<string | { slug: string }> } | undefined)
      ?.customModels ?? []
  ).map((model) => (typeof model === "string" ? model : model.slug));

describe("seedZharfAgents", () => {
  effectIt.effect("adds both agents pointed at the platform, with no key", () =>
    Effect.gen(function* () {
      yield* ZharfSignIn.seedZharfAgents();
      const seeded = yield* instances;
      const claude = seeded[ZHARF_CLAUDE_INSTANCE_ID];
      const codex = seeded[ZHARF_CODEX_INSTANCE_ID];
      expect(claude?.driver).toBe("claudeAgent");
      expect(variable(claude, "ANTHROPIC_BASE_URL")?.value).toBe(`${PLATFORM}/anthropic`);
      expect(variable(claude, "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC")?.value).toBe("1");
      // A key or login in the user's shell must never reach the platform.
      expect(variable(claude, "ANTHROPIC_API_KEY")?.value).toBe("");
      expect(variable(claude, "ANTHROPIC_AUTH_TOKEN")).toEqual({
        name: "ANTHROPIC_AUTH_TOKEN",
        value: "",
        sensitive: false,
      });
      expect(codex?.driver).toBe("codex");
      expect((codex?.config as { setupMode?: string } | undefined)?.setupMode).toBe("existing");
      const launchArgs = (codex?.config as { launchArgs?: string } | undefined)?.launchArgs;
      expect(launchArgs).toContain(`model_providers.zharf.base_url="${PLATFORM}/v1"`);
      // A refusal the plan or the wallet gives is said once, not after five tries; a dropped
      // connection keeps Codex's own request retries.
      expect(launchArgs).toContain("-c model_providers.zharf.stream_max_retries=1");
      expect(launchArgs).not.toContain("request_max_retries");
      expect(variable(codex, "ZHARF_API_KEY")?.value).toBe("");
    }).pipe(Effect.provide(baseLayer())),
  );

  effectIt.effect(
    "keeps the user's own changes, resets the platform settings, keeps a removed agent removed",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        yield* ZharfSignIn.seedZharfAgents();
        const claude = (yield* instances)[ZHARF_CLAUDE_INSTANCE_ID]!;
        yield* settings.updateProviderInstance({
          operation: "upsert",
          instanceId: ZHARF_CLAUDE_INSTANCE_ID,
          instance: {
            ...claude,
            displayName: "My Zharf",
            enabled: false,
            environment: [
              ...(claude.environment ?? []).map((entry) =>
                entry.name === "ANTHROPIC_BASE_URL"
                  ? { ...entry, value: "http://proxy.test" }
                  : entry,
              ),
              { name: "MY_VAR", value: "1", sensitive: false },
            ],
          },
        });
        yield* settings.updateProviderInstance({
          operation: "remove",
          instanceId: ZHARF_CODEX_INSTANCE_ID,
        });

        yield* ZharfSignIn.seedZharfAgents();

        const after = yield* instances;
        expect(after[ZHARF_CODEX_INSTANCE_ID]).toBeUndefined();
        const kept = after[ZHARF_CLAUDE_INSTANCE_ID];
        expect(kept?.displayName).toBe("My Zharf");
        expect(kept?.enabled).toBe(false);
        expect(variable(kept, "ANTHROPIC_BASE_URL")?.value).toBe(`${PLATFORM}/anthropic`);
        expect(variable(kept, "MY_VAR")?.value).toBe("1");
      }).pipe(Effect.provide(baseLayer())),
  );

  effectIt.effect("points a removed agent added back by name alone at the platform again", () =>
    Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      yield* ZharfSignIn.seedZharfAgents();
      yield* settings.updateProviderInstance({
        operation: "remove",
        instanceId: ZHARF_CLAUDE_INSTANCE_ID,
      });
      // What Add provider saves: the id, the driver and the name.
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: ZHARF_CLAUDE_INSTANCE_ID,
        instance: {
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName: "Claude Code (Zharf)",
        },
      });

      yield* ZharfSignIn.seedZharfAgents();

      const restored = (yield* instances)[ZHARF_CLAUDE_INSTANCE_ID];
      expect(variable(restored, "ANTHROPIC_BASE_URL")?.value).toBe(`${PLATFORM}/anthropic`);
      expect(variable(restored, "ANTHROPIC_API_KEY")?.value).toBe("");
      expect((restored?.config as { homePath?: string } | undefined)?.homePath).toBeTruthy();
    }).pipe(Effect.provide(baseLayer())),
  );
});

describe("Sign in with Zharf", () => {
  const owner = "client-session";

  effectIt.live("signs both agents in with one device sign-in, then out again", () => {
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      yield* ZharfSignIn.seedZharfAgents();
      const signIn = yield* ZharfSignIn.ZharfSignIn;
      const auth = signIn.auth(ZHARF_CLAUDE_INSTANCE_ID)!;
      expect(auth.credentialBinding).toEqual({ owner: "zharf-code", key: `zharf:${PLATFORM}` });

      const states = auth.subscribe(owner);
      yield* auth.start(owner);
      const waiting = yield* states.pipe(
        Stream.filter((state) => state.phase === "waiting"),
        Stream.runHead,
        Effect.timeout("10 seconds"),
      );
      expect(Option.getOrThrow(waiting).interaction).toMatchObject({
        type: "deviceCode",
        url: `${PLATFORM}/cli?code=ABCD-EFGH`,
        userCode: "ABCD-EFGH",
      });
      const done = yield* states.pipe(
        Stream.filter((state) => state.phase === "succeeded" || state.phase === "failed"),
        Stream.runHead,
        Effect.timeout("10 seconds"),
      );
      expect(Option.getOrThrow(done).phase).toBe("succeeded");

      const signedIn = yield* instances;
      for (const [id, name] of [
        [ZHARF_CLAUDE_INSTANCE_ID, "ANTHROPIC_AUTH_TOKEN"],
        [ZHARF_CODEX_INSTANCE_ID, "ZHARF_API_KEY"],
      ] as const) {
        expect(variable(signedIn[id], name)).toMatchObject({ value: KEY, sensitive: true });
        expect(variable(signedIn[id], name)).not.toBeUndefined();
      }
      // Coding models only, without the ones the agent already lists itself.
      expect(modelSlugs(signedIn[ZHARF_CLAUDE_INSTANCE_ID])).toEqual([
        "gpt-6-astra",
        "gpt-6-astra-pro",
        "gpt-5.6-sol",
        "gpt-5.5",
        "gpt-5.4-mini",
        "glm-5.1",
      ]);
      // Codex also gets the two newest GPT generations: an older Codex does not list them.
      expect(modelSlugs(signedIn[ZHARF_CODEX_INSTANCE_ID])).toEqual([
        "claude-opus-5.5",
        "gpt-6-astra",
        "gpt-5.6-sol",
        "glm-5.1",
      ]);
      expect(requests.filter((request) => request === "POST /api/cli/device")).toHaveLength(1);

      yield* auth.logout(Effect.void);
      const signedOut = yield* instances;
      expect(variable(signedOut[ZHARF_CLAUDE_INSTANCE_ID], "ANTHROPIC_AUTH_TOKEN")).toEqual({
        name: "ANTHROPIC_AUTH_TOKEN",
        value: "",
        sensitive: false,
      });
      expect(variable(signedOut[ZHARF_CODEX_INSTANCE_ID], "ZHARF_API_KEY")?.value).toBe("");
    }).pipe(
      Effect.provide(
        ZharfSignIn.layer.pipe(
          Layer.provideMerge(baseLayer()),
          Layer.provide(fakePlatform(requests)),
        ),
      ),
      Effect.scoped,
    );
  });

  effectIt.live("offers an API key too, and saves only one the platform accepts", () => {
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      yield* ZharfSignIn.seedZharfAgents();
      const auth = (yield* ZharfSignIn.ZharfSignIn).auth(ZHARF_CODEX_INSTANCE_ID)!;
      const states = auth.subscribe(owner);
      yield* auth.start(owner, Effect.void, "zharf-api-key");
      const waiting = Option.getOrThrow(
        yield* states.pipe(
          Stream.filter((state) => state.phase === "waiting"),
          Stream.runHead,
          Effect.timeout("10 seconds"),
        ),
      );
      expect(waiting.methods?.map((method) => [method.id, method.type])).toEqual([
        ["zharf", "agent"],
        ["zharf-api-key", "credentials"],
      ]);
      expect(waiting.interaction).toMatchObject({
        type: "credentials",
        fields: [{ name: "apiKey", secret: true }],
      });
      const respond = (apiKey: string) =>
        auth.respond!(owner, {
          instanceId: ZHARF_CODEX_INSTANCE_ID,
          flowId: waiting.flowId!,
          interactionId: waiting.interaction!.id,
          response: { type: "credentials", values: { apiKey } },
        });
      // A wrong key is refused in place, so it can be fixed without starting again.
      expect((yield* Effect.flip(respond("hello"))).detail).toBe(
        "Paste a Zharf API key. It starts with zk-.",
      );
      expect((yield* Effect.flip(respond("zk-revoked"))).detail).toBe(
        `The platform does not accept this key. Check it at ${PLATFORM}/keys.`,
      );
      expect(variable((yield* instances)[ZHARF_CODEX_INSTANCE_ID], "ZHARF_API_KEY")?.value).toBe(
        "",
      );
      yield* respond(`  ${PASTED_KEY}\n`);
      const done = yield* states.pipe(
        Stream.filter((state) => state.phase === "succeeded" || state.phase === "failed"),
        Stream.runHead,
        Effect.timeout("10 seconds"),
      );
      expect(Option.getOrThrow(done).phase).toBe("succeeded");
      const signedIn = yield* instances;
      for (const [id, name] of [
        [ZHARF_CLAUDE_INSTANCE_ID, "ANTHROPIC_AUTH_TOKEN"],
        [ZHARF_CODEX_INSTANCE_ID, "ZHARF_API_KEY"],
      ] as const) {
        expect(variable(signedIn[id], name)).toMatchObject({ value: PASTED_KEY, sensitive: true });
      }
      expect(requests).not.toContain("POST /api/cli/device");
    }).pipe(
      Effect.provide(
        ZharfSignIn.layer.pipe(
          Layer.provideMerge(baseLayer()),
          Layer.provide(fakePlatform(requests)),
        ),
      ),
      Effect.scoped,
    );
  });
});

describe("the key on disk", () => {
  // The settings service upstream uses: secrets go to the secret store, not settings.json.
  const fileSettings = ServerSettingsModule.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(ManagedPolicy.layerTest()),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "zharf-sign-in-disk-" })),
    ),
    Layer.provideMerge(environment),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  const models: Array<unknown> = [...MODELS];
  effectIt.live("is kept in the secret store, never sent to a client, and survives a restart", () =>
    Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      yield* settings.start;
      yield* settings.ready;
      yield* ZharfSignIn.seedZharfAgents();
      const auth = (yield* ZharfSignIn.ZharfSignIn).auth(ZHARF_CODEX_INSTANCE_ID)!;
      const states = auth.subscribe("client");
      yield* auth.start("client");
      const done = yield* states.pipe(
        Stream.filter((state) => state.phase === "succeeded" || state.phase === "failed"),
        Stream.runHead,
        Effect.timeout("10 seconds"),
      );
      expect(Option.getOrThrow(done).phase).toBe("succeeded");

      const current = yield* settings.getSettings;
      expect(
        variable(current.providerInstances[ZHARF_CODEX_INSTANCE_ID], "ZHARF_API_KEY")?.value,
      ).toBe(KEY);
      const { settingsPath } = yield* ServerConfig.ServerConfig;
      const onDisk = yield* (yield* FileSystem.FileSystem).readFileString(settingsPath);
      expect(onDisk).toContain("ZHARF_API_KEY");
      expect(onDisk).not.toContain(KEY);
      const forClient = JSON.stringify(
        ServerSettingsModule.redactServerSettingsForClient(current, { secretReferences: true }),
      );
      expect(forClient).not.toContain(KEY);

      // A restart with the key saved: the agents are seeded again and the new model list saved.
      models.push({
        id: "kimi-k3",
        name: "Kimi K3",
        owned_by: "Moonshot",
        output_modalities: ["text"],
        supported_parameters: ["tools"],
      });
      yield* ZharfSignIn.seedZharfAgents();
      yield* ZharfSignIn.refreshZharfModels();
      const restarted = yield* settings.getSettings;
      expect(modelSlugs(restarted.providerInstances[ZHARF_CODEX_INSTANCE_ID])).toContain("kimi-k3");
      expect(
        variable(restarted.providerInstances[ZHARF_CODEX_INSTANCE_ID], "ZHARF_API_KEY"),
      ).toMatchObject({
        value: KEY,
        sensitive: true,
      });
      expect(
        variable(restarted.providerInstances[ZHARF_CLAUDE_INSTANCE_ID], "ANTHROPIC_AUTH_TOKEN")
          ?.value,
      ).toBe(KEY);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(settingsPath)).not.toContain(KEY);
      expect(
        JSON.stringify(
          ServerSettingsModule.redactServerSettingsForClient(restarted, { secretReferences: true }),
        ),
      ).not.toContain(KEY);
    }).pipe(
      Effect.provide(
        ZharfSignIn.layer.pipe(
          Layer.provideMerge(fileSettings),
          Layer.provideMerge(fakePlatform([], models)),
        ),
      ),
      Effect.scoped,
    ),
  );
});

describe("withZharfSignIn", () => {
  const provider = {
    instanceId: ZHARF_CLAUDE_INSTANCE_ID,
    auth: { status: "unauthenticated" },
    setup: { canAuthenticate: false, canInstall: true },
    // What the driver itself reports: Codex records the platform's x-codex-* headers as these.
    usageLimits: {
      checkedAt: "2026-12-09T10:00:00.000Z",
      windows: [{ id: "primary", kind: "monthly", label: "Monthly", usedPercent: 25 }],
    },
  } as unknown as ServerProvider;
  /** What the agent's session reports, turn by turn. */
  let sessionEvents: Array<ProviderAdapterV2Event> = [];
  const driver: ProviderDriver<unknown> = {
    driverKind: ProviderDriverKind.make("claudeAgent"),
    metadata: { displayName: "Claude" },
    configSchema: Schema.Unknown as never,
    defaultConfig: () => ({}),
    create: (input) =>
      Effect.succeed({
        instanceId: input.instanceId,
        snapshot: {
          getSnapshot: Effect.succeed({ ...provider, instanceId: input.instanceId }),
          refresh: Effect.succeed({ ...provider, instanceId: input.instanceId }),
          streamChanges: Stream.empty,
        },
        orchestrationAdapter: {
          openSession: () =>
            Effect.succeed({
              events: Stream.fromIterable(sessionEvents),
              startTurn: () => Effect.void,
            }),
        },
      } as unknown as ProviderInstance),
  };
  const wrapped = ZharfSignIn.withZharfSignIn(driver);
  const create = (instanceId: ProviderInstanceId, key: string) =>
    wrapped.create({
      instanceId,
      displayName: undefined,
      enabled: true,
      config: {},
      environment: [{ name: "ANTHROPIC_AUTH_TOKEN", value: key, sensitive: key !== "" }],
    });
  const signInService = Layer.sync(ZharfSignIn.ZharfSignIn, () => ({
    auth: () => undefined,
    platform: PLATFORM,
    balances: ZharfSignIn.makeBalanceChecks(),
    report: () => Effect.void,
  }));

  interface FakePlatform {
    balance: { status: number; body?: unknown };
    readonly switches: Array<unknown>;
  }
  /** The platform's GET /v1/balance (`balance`), PUT /v1/plan/tools and GET /api/plans. */
  const platformService = (platform: FakePlatform) =>
    Layer.mergeAll(
      signInService,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            const path = new URL(request.url).pathname;
            const reply = (status: number, body: unknown) =>
              HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify(body ?? {}), {
                  status,
                  headers: { "content-type": "application/json" },
                }),
              );
            if (path === "/v1/balance")
              return reply(platform.balance.status, platform.balance.body);
            if (path === "/v1/plan/tools" && request.method === "PUT") {
              const body =
                request.body._tag === "Uint8Array"
                  ? (JSON.parse(new TextDecoder().decode(request.body.body)) as {
                      wallet_after_plan: boolean;
                    })
                  : undefined;
              platform.switches.push(body);
              platform.balance = {
                ...platform.balance,
                body: {
                  ...(platform.balance.body as object),
                  wallet_after_plan: body?.wallet_after_plan,
                },
              };
              return reply(200, body);
            }
            if (path === "/api/plans") {
              return reply(200, { on: true, models: { "glm-5.1": "everyday" } });
            }
            return reply(404, {});
          }),
        ),
      ),
    );
  const balanceService = (balance: { status: number; body?: unknown }) =>
    platformService({ balance, switches: [] });
  const unlimited = {
    status: 200,
    body: {
      currency: "ZHARF",
      available: "25",
      balance: "25",
      key: { spent: "0", spend_limit: null },
    },
  };
  const withPlan = {
    status: 200,
    body: {
      currency: "ZHARF",
      available: "12",
      balance: "12",
      key: { spent: "84.5", spend_limit: null, client: "zharf-code" },
      plan: {
        id: "plus",
        name: "پلاس",
        kind: "paid",
        size: null,
        covers_key: true,
        tiers: ["fast", "everyday", "advanced"],
        allowance: "450",
        spent: "450",
        left: "0",
        starts_at: "2026-12-01T00:00:00.000Z",
        ends_at: "2026-12-31T00:00:00.000Z",
        today: null,
      },
      wallet_after_plan: false,
    },
  };

  effectIt.effect("reports a Zharf agent signed in once its key is set", () =>
    Effect.gen(function* () {
      const signedOut = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, "")).snapshot.getSnapshot;
      expect(signedOut.auth.status).toBe("unauthenticated");
      expect(signedOut.setup).toEqual({
        canAuthenticate: true,
        canInstall: true,
        documentationUrl: `${PLATFORM}/code`,
      });
      const signedIn = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
      expect(signedIn.auth).toMatchObject({
        status: "authenticated",
        label: "Zharf",
        endpoint: PLATFORM,
      });
      // Pay per use: no bar, the balance in words, and a link to top up.
      expect(signedIn.usageLimits).toMatchObject({
        windows: [],
        unavailable: {
          reason: "unsupported",
          message: "Pay per use from your Zharf balance: 25 ZHARF left.",
        },
        externalUsage: { url: `${PLATFORM}/wallet` },
      });
    }).pipe(Effect.provide(balanceService(unlimited)), Effect.scoped),
  );

  effectIt.effect(
    "shows the plan and the wallet, and never the agent's own usage beside them",
    () =>
      Effect.gen(function* () {
        const signedIn = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
        expect(signedIn.usageLimits?.windows.map((window) => window.id)).toEqual(["zharf-plan"]);
        expect(signedIn.usageLimits?.wallet).toEqual({
          available: "12",
          unit: "ZHARF",
          plan: "پلاس",
          paysAfterLimits: false,
        });
      }).pipe(Effect.provide(balanceService(withPlan)), Effect.scoped),
  );

  effectIt.effect("names an API key's sign-in, which the wallet pays for", () =>
    Effect.gen(function* () {
      const signedIn = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
      expect(signedIn.auth.label).toBe("Zharf API key");
      expect(signedIn.usageLimits?.wallet).toEqual({
        available: "12",
        unit: "ZHARF",
        apiKey: true,
      });
    }).pipe(
      Effect.provide(
        balanceService({
          status: 200,
          body: {
            ...withPlan.body,
            key: { spent: "1", spend_limit: null, client: null },
            plan: { ...withPlan.body.plan, covers_key: false },
          },
        }),
      ),
      Effect.scoped,
    ),
  );

  effectIt.effect("shows a key's spending limit, and an empty balance as spent", () =>
    Effect.gen(function* () {
      const limited = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
      expect(limited.usageLimits?.windows).toEqual([
        {
          id: "zharf-key-limit",
          kind: "other",
          label: "Key limit · 2.5 ZHARF left",
          usedPercent: 37.5,
        },
      ]);
      expect(
        zharfUsageLimits(
          {
            currency: "ZHARF",
            available: "0",
            balance: "0",
            key: { spent: "3", spend_limit: null },
          },
          "2026-11-27T00:00:00.000Z",
          PLATFORM,
        ).windows,
      ).toEqual([
        { id: "zharf-balance", kind: "other", label: "Zharf balance · empty", usedPercent: 100 },
      ]);
    }).pipe(
      Effect.provide(
        balanceService({
          status: 200,
          body: {
            currency: "ZHARF",
            available: "2.5",
            balance: null,
            key: { spent: "1.5", spend_limit: "4" },
          },
        }),
      ),
      Effect.scoped,
    ),
  );

  const terminal = (failure: OrchestrationV2ProviderFailure | null) =>
    ({
      type: "turn.terminal",
      driver: "claudeAgent",
      providerThreadId: "provider-thread-1",
      providerTurnId: "provider-turn-1",
      runOrdinal: 1,
      threadDisposition: "reusable",
      ...(failure === null
        ? { status: "completed", failure: null }
        : { status: "failed", failureItemOrdinal: 1, failure }),
    }) as unknown as ProviderAdapterV2Event;
  const failureOf = (event: ProviderAdapterV2Event | undefined) =>
    event?.type === "turn.terminal" ? event.failure : undefined;

  effectIt.effect("says plainly why the platform refused a turn, once its balance is read", () =>
    Effect.gen(function* () {
      const overloaded = {
        class: "provider_error" as const,
        message: "Claude API is overloaded (529). Try again shortly.",
        code: "api_error_529",
        retryable: true,
      };
      sessionEvents = [
        terminal({
          class: "provider_error",
          message: `unexpected status 402 Payment Required: Your plan's allowance for this month is used up. Take a bigger plan at platform.zharf.ai/plans., url: ${PLATFORM}/v1/responses`,
          code: "responseTooManyFailedAttempts",
          retryable: null,
        }),
        terminal(overloaded),
        terminal(null),
      ];
      const instance = yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY);
      const runtime = yield* instance.orchestrationAdapter.openSession(
        {} as Parameters<typeof instance.orchestrationAdapter.openSession>[0],
      );
      const [refused, other, completed] = Array.from(yield* Stream.runCollect(runtime.events));
      expect(failureOf(refused)).toEqual({
        class: "usage_limit",
        code: "zharf_plan_allowance_used",
        message:
          "Your Zharf plan's allowance for this period is used up. Continue from your wallet, or take a bigger plan.",
        retryable: false,
        resetAt: "2026-12-31T00:00:00.000Z",
      });
      expect(failureOf(other)).toEqual(overloaded);
      expect(completed).toEqual(terminal(null));
    }).pipe(Effect.provide(balanceService(withPlan)), Effect.scoped),
  );

  effectIt.effect("turns «ادامه با کیف پول» on and off with the agent's own key", () => {
    const platform: FakePlatform = { balance: withPlan, switches: [] };
    return Effect.gen(function* () {
      const instance = yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY);
      yield* instance.snapshot.refresh;
      expect(yield* instance.consumeResetCredit!(ZHARF_WALLET_ON_CREDIT_ID)).toBe("reset");
      expect(platform.switches).toEqual([{ wallet_after_plan: true }]);
      // The balance is read again at once, so the app shows the switch on.
      const on = yield* instance.snapshot.getSnapshot;
      expect(on.usageLimits?.wallet?.paysAfterLimits).toBe(true);
      expect(yield* instance.consumeResetCredit!(ZHARF_WALLET_OFF_CREDIT_ID)).toBe("reset");
      expect(platform.switches).toEqual([
        { wallet_after_plan: true },
        { wallet_after_plan: false },
      ]);
      expect((yield* instance.snapshot.getSnapshot).usageLimits?.wallet?.paysAfterLimits).toBe(
        false,
      );
      expect(yield* instance.consumeResetCredit!("weekly")).toBe("noCredit");
    }).pipe(Effect.provide(platformService(platform)), Effect.scoped);
  });

  effectIt.effect("asks for a new sign-in when the platform refuses the key", () =>
    Effect.gen(function* () {
      const refused = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
      expect(refused.auth.status).toBe("unauthenticated");
      expect(refused.message).toBe(
        "The platform no longer accepts this Zharf sign-in. Sign in again.",
      );
      expect(refused.usageLimits).toBeUndefined();
    }).pipe(Effect.provide(balanceService({ status: 401 })), Effect.scoped),
  );

  effectIt.effect("stays signed in when the platform cannot be reached", () =>
    Effect.gen(function* () {
      const offline = yield* (yield* create(ZHARF_CLAUDE_INSTANCE_ID, KEY)).snapshot.refresh;
      expect(offline.auth.status).toBe("authenticated");
      expect(offline.usageLimits).toBeUndefined();
    }).pipe(Effect.provide(balanceService({ status: 503 })), Effect.scoped),
  );

  effectIt.effect("leaves the driver's other instances alone", () =>
    Effect.gen(function* () {
      const other = yield* (yield* create(ProviderInstanceId.make("claudeAgent"), "")).snapshot
        .getSnapshot;
      expect(other.setup).toEqual({ canAuthenticate: false, canInstall: true });
      expect(other.usageLimits).toEqual(provider.usageLimits);
    }).pipe(Effect.provide(balanceService(unlimited)), Effect.scoped),
  );
});
