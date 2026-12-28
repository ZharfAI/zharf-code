/**
 * "Sign in with Zharf": one platform sign-in shared by the Zharf agents (ZharfAgents.ts).
 *
 * The sign-in ends by saving the key into both agents' settings, which makes the registry build
 * them again. So the sign-in flows live here, for the server's lifetime, and each agent built
 * again is handed the same flow: what the app shows of the sign-in survives the rebuild.
 */
import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderSetupError, type ProviderAuthResponse } from "@t3tools/contracts/providerSetup";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import type { ProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import type { ProviderAuthFlowContext } from "@t3tools/provider-core/server/providerAuthFlow";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ZHARF_WALLET_OFF_CREDIT_ID, ZHARF_WALLET_ON_CREDIT_ID } from "@t3tools/shared/zharfPlan";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as Settings from "../serverSettings.ts";
import { ZHARF_AGENTS, zharfAgent, zharfInstance } from "./ZharfAgents.ts";
import {
  needsModelTier,
  parseZharfRefusal,
  zharfRefusalCode,
  zharfRefusalFailure,
  zharfUsageLimits,
} from "./ZharfPlan.ts";
import * as ZharfPlatform from "./ZharfPlatform.ts";
import { plainCode, ZharfReports, layer as layerReports } from "./ZharfReports.ts";

/** Every live Zharf agent's balance read: they share one key, so a change is read by all. */
export interface BalanceChecks {
  readonly add: (check: Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>;
  readonly refresh: Effect.Effect<void>;
}

export const makeBalanceChecks = (): BalanceChecks => {
  const checks = new Set<Effect.Effect<void>>();
  return {
    add: (check) =>
      Effect.acquireRelease(
        Effect.sync(() => checks.add(check)),
        () => Effect.sync(() => checks.delete(check)),
      ).pipe(Effect.asVoid),
    refresh: Effect.suspend(() =>
      Effect.forEach([...checks], (check) => check, { concurrency: "unbounded", discard: true }),
    ),
  };
};

export class ZharfSignIn extends Context.Service<
  ZharfSignIn,
  {
    /** The shared sign-in, as the auth controller of one Zharf agent. */
    readonly auth: (instanceId: ProviderInstanceId) => ProviderAuthController | undefined;
    readonly platform: string;
    readonly balances: BalanceChecks;
    readonly report: ZharfReports["Service"]["note"];
  }
>()("t3/zharf/ZharfSignIn") {}

/**
 * The two ways to pay, as in Claude Code: a Zharf account, whose plan pays first and the wallet
 * only once «ادامه با کیف پول» is on, or an API key made by hand, always paid from the wallet.
 * Clients name them by id in their own language.
 */
const ACCOUNT_METHOD = {
  id: "zharf",
  name: "Zharf account",
  description:
    "Approve the sign-in at platform.zharf.ai. Your plan pays for the agents' work; the wallet pays only once you turn on Continue from wallet.",
  type: "agent" as const,
};

const API_KEY_METHOD = {
  id: "zharf-api-key",
  name: "API key",
  description:
    "Paste a key made at platform.zharf.ai/keys. Every call is paid from your wallet, plan or not.",
  type: "credentials" as const,
};

const API_KEY_FIELD = "apiKey";

/** The device name the key is listed under on the platform: "Zharf Code · <computer>". */
const computerName = () =>
  NodeOS.hostname()
    .replace(/\.local$/, "")
    .slice(0, 60) || "computer";

/** The agents added once, so one the user removed is not added again. */
const SeededAgents = Schema.fromJsonString(Schema.Struct({ seeded: Schema.Array(Schema.String) }));
const readSeeded = Schema.decodeUnknownEffect(SeededAgents);
const writeSeeded = Schema.encodeEffect(SeededAgents);

/** Where each agent keeps its own config and login, apart from the user's own agents. */
const agentHomes = Effect.fn("ZharfSignIn.agentHomes")(function* () {
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return (folder: string) => path.join(baseDir, "agents", folder);
});

/**
 * Adds the Zharf agents to the settings on first start, and brings saved ones up to date. An
 * agent the user removed stays removed: the agents seeded once are listed in the state folder.
 */
export const seedZharfAgents = Effect.fn("ZharfSignIn.seedZharfAgents")(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
  const homeOf = yield* agentHomes();
  const markerPath = path.join(stateDir, "zharf-agents.json");
  const seeded = yield* fileSystem.readFileString(markerPath).pipe(
    Effect.flatMap(readSeeded),
    Effect.map((marker) => new Set<string>(marker.seeded)),
    Effect.orElseSucceed(() => new Set<string>()),
  );
  const seededBefore = seeded.size;
  const current = (yield* settings.getSettings).providerInstances;
  for (const agent of ZHARF_AGENTS) {
    const existing = current[agent.instanceId];
    if (existing === undefined && seeded.has(agent.instanceId)) continue;
    seeded.add(agent.instanceId);
    const next = zharfInstance({ agent, existing, platform, homePath: homeOf(agent.homeFolder) });
    if (existing !== undefined && NodeUtil.isDeepStrictEqual(existing, next)) continue;
    yield* fileSystem.makeDirectory(homeOf(agent.homeFolder), { recursive: true });
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: agent.instanceId,
      instance: next,
    });
  }
  if (seeded.size !== seededBefore) {
    const text = yield* writeSeeded({ seeded: [...seeded] });
    yield* fileSystem.writeFileString(markerPath, `${text}\n`);
  }
});

/** Writes the key (null: signs out) and, when given, the models into every Zharf agent. */
export const save = Effect.fn("ZharfSignIn.save")(function* (
  key: string | null | undefined,
  models?: ReadonlyArray<ZharfPlatform.PlatformModel>,
) {
  const settings = yield* Settings.ServerSettingsService;
  const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
  const homeOf = yield* agentHomes();
  const current = (yield* settings.getSettings).providerInstances;
  for (const agent of ZHARF_AGENTS) {
    const existing = current[agent.instanceId];
    // A removed agent is not brought back by a sign-in through the other one.
    if (existing === undefined) continue;
    const next = zharfInstance({
      agent,
      existing,
      platform,
      homePath: homeOf(agent.homeFolder),
      ...(key !== undefined ? { key } : {}),
      ...(models !== undefined ? { models } : {}),
    });
    if (NodeUtil.isDeepStrictEqual(existing, next)) continue;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: agent.instanceId,
      instance: next,
    });
  }
});

/** Saves the platform's current coding models into the agents; nothing when unchanged. */
export const refreshZharfModels = Effect.fn("ZharfSignIn.refreshZharfModels")(function* () {
  const platform = ZharfPlatform.platformUrl(yield* HostProcess.Environment);
  yield* save(undefined, yield* ZharfPlatform.codingModels(platform));
});

/**
 * At server start: adds or updates the Zharf agents, then refreshes their models in the
 * background. ZHARF_CODE_AGENTS=off leaves them out, as the server's own tests do: they expect
 * only upstream's agents.
 */
export const startZharfAgents = Effect.fn("ZharfSignIn.startZharfAgents")(function* () {
  if ((yield* Config.String("ZHARF_CODE_AGENTS").pipe(Config.withDefault(""))) === "off") return;
  yield* seedZharfAgents();
  yield* refreshZharfModels().pipe(
    Effect.catchCause((cause) => Effect.logInfo("Zharf models not refreshed", cause)),
    Effect.forkScoped,
  );
  // A Zharf agent added back later (Add provider) is pointed at the platform as soon as it is
  // saved; seeding again changes nothing when every agent is already up to date.
  const changes = yield* (yield* Settings.ServerSettingsService).subscribeChanges;
  yield* changes.pipe(
    Stream.runForEach(() =>
      seedZharfAgents().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Zharf agents not updated", cause)),
      ),
    ),
    Effect.forkScoped,
  );
});

const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const environment = yield* HostProcess.Environment;
  const platform = ZharfPlatform.platformUrl(environment);
  const { note } = yield* ZharfReports;
  const context = yield* Effect.context<
    Settings.ServerSettingsService | ServerConfig.ServerConfig | Path.Path
  >();
  const saveKey = (key: string | null, models?: ReadonlyArray<ZharfPlatform.PlatformModel>) =>
    save(key, models).pipe(
      Effect.provideContext(context),
      Effect.provideService(HostProcess.Environment, environment),
    );

  const isPlatformError = Schema.is(ZharfPlatform.ZharfPlatformError);
  const setupError = (instanceId: ProviderInstanceId, operation: string) => (error: unknown) =>
    new ProviderSetupError({
      instanceId,
      operation,
      detail: isPlatformError(error)
        ? error.detail
        : "Could not save the Zharf sign-in. Try again.",
    });

  /**
   * Asks for a key made by hand and takes it once the platform accepts it, so a mistyped key is
   * fixed in place. It is saved as the sign-in's key is: a secret, never in settings.json.
   */
  const pastedKey = Effect.fn("ZharfSignIn.pastedKey")(function* (
    instanceId: ProviderInstanceId,
    context: ProviderAuthFlowContext,
  ) {
    const accepted = yield* Deferred.make<string>();
    const refuse = (detail: string) =>
      new ProviderSetupError({ instanceId, operation: "respond", detail });
    const respond = Effect.fn("ZharfSignIn.respondWithKey")(function* (
      response: ProviderAuthResponse,
    ) {
      const key =
        response.type === "credentials" ? (response.values[API_KEY_FIELD] ?? "").trim() : "";
      if (!/^zk-\S+$/u.test(key)) {
        return yield* refuse("Paste a Zharf API key. It starts with zk-.");
      }
      const balance = yield* ZharfPlatform.balance(platform, key).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError(setupError(instanceId, "respond")),
      );
      if (balance === null) {
        return yield* refuse(
          `The platform does not accept this key. Check it at ${platform}/keys.`,
        );
      }
      yield* Deferred.succeed(accepted, key);
    });
    yield* context.setInteraction(
      {
        type: "credentials",
        id: context.flowId,
        fields: [{ name: API_KEY_FIELD, label: "Zharf API key", secret: true }],
      },
      respond,
    );
    return yield* Deferred.await(accepted);
  });

  const deviceKey = Effect.fn("ZharfSignIn.deviceKey")(function* (
    context: ProviderAuthFlowContext,
  ) {
    const device = yield* ZharfPlatform.startDevice(platform, computerName());
    yield* context.setInteraction({
      type: "deviceCode",
      id: context.flowId,
      url: device.verification_uri_complete ?? device.verification_uri,
      userCode: device.user_code,
    });
    return yield* ZharfPlatform.awaitDeviceKey(platform, device);
  });

  const flows = new Map<ProviderInstanceId, ProviderAuthController>();
  for (const agent of ZHARF_AGENTS) {
    const controller = yield* ProviderAuthFlow.make({
      instanceId: agent.instanceId,
      // Both agents use the one key: signing in or out through one stops the other's sessions too.
      credentialBinding: { owner: "zharf-code", key: `zharf:${platform}` },
      methods: Effect.succeed([ACCOUNT_METHOD, API_KEY_METHOD]),
      defaultMethodId: ACCOUNT_METHOD.id,
      // The platform keeps a sign-in code for ten minutes.
      timeoutMs: 600_000,
      authenticate: Effect.fn("ZharfSignIn.authenticate")(
        function* (methodId: string, context: ProviderAuthFlowContext) {
          const key =
            methodId === API_KEY_METHOD.id
              ? yield* pastedKey(agent.instanceId, context)
              : yield* deviceKey(context);
          yield* context.verifying;
          // The models are public; a failure here leaves the saved list as it was.
          const models = yield* ZharfPlatform.codingModels(platform).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          yield* saveKey(key, models);
        },
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.tapError((error) =>
          note({
            event: "sign_in_failed",
            code: plainCode(isPlatformError(error) ? error.code : "not_saved"),
          }),
        ),
        Effect.mapError(setupError(agent.instanceId, "authenticate")),
      ),
      logout: saveKey(null).pipe(Effect.mapError(setupError(agent.instanceId, "logout"))),
    });
    flows.set(agent.instanceId, controller);
  }

  return {
    auth: (instanceId) => flows.get(instanceId),
    platform,
    balances: makeBalanceChecks(),
    report: note,
  } satisfies ZharfSignIn["Service"];
});

export const layer = Layer.effect(ZharfSignIn, make).pipe(Layer.provide(layerReports));

/** What the platform last said about the key: nothing yet (or unreachable), its balance, or no. */
type KeyState =
  | { readonly kind: "unread" }
  | {
      readonly kind: "balance";
      readonly balance: ZharfPlatform.ZharfBalance;
      readonly checkedAt: string;
    }
  | { readonly kind: "refused" };

const BALANCE_INTERVAL = "5 minutes";
/** How often a payment under way is looked at; the platform closes an unpaid one after 30 minutes. */
const PAYMENT_CHECK = "15 seconds";
const PAYMENT_WAIT = "35 minutes";
/** After a turn, the balance is read again at most this often. */
const TURN_REFRESH_MS = 15_000;

/**
 * What a Zharf agent reports. Signed in when it holds a key the platform has not refused,
 * whatever the agent's own login says. Its usage is the key's plan and wallet only: the agent's
 * own usage (Codex records the platform's x-codex-* headers as rate limits) is left out, so the
 * app never shows two accounts of one plan.
 */
const withZharfAuth =
  (signedIn: boolean, platform: string, state: KeyState) =>
  <S extends ServerProvider>(snapshot: S): S => {
    const { usageLimits: _agentLimits, ...rest } = snapshot;
    const setup = {
      canInstall: snapshot.setup?.canInstall ?? false,
      canAuthenticate: true,
      documentationUrl: `${platform}/code`,
    };
    if (!signedIn || state.kind === "refused") {
      return {
        ...rest,
        auth: { status: "unauthenticated", canLogout: false },
        ...(state.kind === "refused" && signedIn
          ? { message: "The platform no longer accepts this Zharf sign-in. Sign in again." }
          : {}),
        setup,
      } as S;
    }
    return {
      ...rest,
      auth: {
        ...snapshot.auth,
        status: "authenticated",
        type: "apiKey",
        label:
          state.kind === "balance" && state.balance.key.client === null ? "Zharf API key" : "Zharf",
        endpoint: platform,
        canLogout: true,
      },
      ...(state.kind === "balance"
        ? { usageLimits: zharfUsageLimits(state.balance, state.checkedAt, platform) }
        : {}),
      setup,
    } as S;
  };

/**
 * Shows a turn the platform refused for want of a plan or a wallet as what it was, read against
 * the balance just after, instead of the agent's raw error. Other failures pass unchanged.
 */
const reviseRefusals = (
  runtime: ProviderAdapter.ProviderAdapterSessionRuntime,
  revise: (
    failure: OrchestrationV2ProviderFailure,
    model: string | undefined,
  ) => Effect.Effect<OrchestrationV2ProviderFailure>,
  afterTurn: Effect.Effect<void>,
): ProviderAdapter.ProviderAdapterSessionRuntime => {
  // The model each native thread last ran, so a refusal can be read against its plan tier.
  const models = new Map<string, string>();
  const reviseEvent = (
    event: ProviderAdapter.ProviderAdapterEvent,
  ): Effect.Effect<ProviderAdapter.ProviderAdapterEvent> => {
    if (event.type !== "turn.terminal") return Effect.succeed(event);
    if (event.status !== "failed") return Effect.as(afterTurn, event);
    return afterTurn.pipe(
      Effect.andThen(revise(event.failure, models.get(event.providerThreadId))),
      Effect.map((failure) => ({ ...event, failure })),
    );
  };
  const revised = (
    events: Stream.Stream<
      ProviderAdapter.ProviderAdapterEvent,
      ProviderAdapter.ProviderAdapterError
    >,
  ) => Stream.mapEffect(events, reviseEvent);
  const { subscribeEvents } = runtime;
  return {
    ...runtime,
    events: revised(runtime.events),
    ...(subscribeEvents
      ? {
          subscribeEvents: (accept) =>
            subscribeEvents(accept).pipe(
              Effect.map((subscription) => ({
                ...subscription,
                events: revised(subscription.events),
              })),
            ),
        }
      : {}),
    startTurn: (input) =>
      Effect.suspend(() => {
        models.set(input.providerThread.id, input.modelSelection.model);
        return runtime.startTurn(input);
      }),
  };
};

/**
 * Hands the Zharf agents the shared sign-in, the sign-in and balance they report, refusals said
 * plainly, and «ادامه با کیف پول». Other instances of the driver are left exactly as the driver
 * made them.
 */
export const withZharfSignIn = <Config, R, UsageR>(
  driver: ProviderDriver<Config, R, UsageR>,
): ProviderDriver<Config, R | ZharfSignIn | HttpClient.HttpClient, UsageR> => ({
  ...driver,
  create: Effect.fn("withZharfSignIn.create")(function* (input) {
    const instance = yield* driver.create(input);
    const agent = zharfAgent(input.instanceId);
    if (agent === undefined) return instance;
    const signIn = yield* ZharfSignIn;
    const http = yield* HttpClient.HttpClient;
    const scope = yield* Scope.Scope;
    const key =
      input.environment.find((variable) => variable.name === agent.keyVariable)?.value ?? "";
    const signedIn = key.length > 0;
    const state = yield* SubscriptionRef.make<KeyState>({ kind: "unread" });
    // An unreachable platform leaves what was last read: a network cut is not a sign-out.
    const check = ZharfPlatform.balance(signIn.platform, key).pipe(
      Effect.flatMap((balance) =>
        Effect.gen(function* () {
          const checkedAt = DateTime.formatIso(yield* DateTime.now);
          const next: KeyState =
            balance === null ? { kind: "refused" } : { kind: "balance", balance, checkedAt };
          yield* SubscriptionRef.set(state, next);
        }),
      ),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.catchCause((cause) => Effect.logDebug("Zharf balance not read", cause)),
    );
    if (signedIn) {
      yield* signIn.balances.add(check);
      yield* check.pipe(Effect.repeat(Schedule.spaced(BALANCE_INTERVAL)), Effect.forkScoped);
    }
    // Both agents' balances, read again; bounded, since a slow platform must not hold a turn.
    const refreshBalances = signIn.balances.refresh.pipe(
      Effect.timeout("8 seconds"),
      Effect.ignore,
    );
    let lastTurnRefresh = Number.NEGATIVE_INFINITY;
    const afterTurn = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (!signedIn || now - lastTurnRefresh < TURN_REFRESH_MS) return;
      lastTurnRefresh = now;
      yield* refreshBalances.pipe(Effect.forkIn(scope));
    });
    let tiers: Readonly<Record<string, string>> | undefined;
    const modelTier = Effect.fn("withZharfSignIn.modelTier")(function* (model: string | undefined) {
      if (model === undefined) return undefined;
      tiers ??= yield* ZharfPlatform.planModels(signIn.platform).pipe(
        Effect.timeout("5 seconds"),
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.orElseSucceed(() => undefined),
      );
      return tiers === undefined ? undefined : (tiers[model] ?? null);
    });
    const revise = Effect.fn("withZharfSignIn.reviseRefusal")(function* (
      failure: OrchestrationV2ProviderFailure,
      model: string | undefined,
    ) {
      const refusal = parseZharfRefusal(failure, signIn.platform);
      yield* signIn.report({
        event: "turn_failed",
        agent: agent.driver === "codex" ? "codex" : "claude",
        code: refusal === null ? plainCode(failure.code, failure.class) : "refused",
      });
      if (refusal === null || !signedIn) return failure;
      yield* refreshBalances;
      const current = yield* SubscriptionRef.get(state);
      const balance = current.kind === "balance" ? current.balance : null;
      const code = zharfRefusalCode({
        refusal,
        balance,
        modelTier: needsModelTier(refusal) ? yield* modelTier(model) : undefined,
      });
      if (code === null) return failure;
      return zharfRefusalFailure({ code, balance, now: yield* Clock.currentTimeMillis });
    });
    const onPlatform = <A>(
      call: Effect.Effect<A, ZharfPlatform.ZharfPlatformError, HttpClient.HttpClient>,
    ) =>
      call.pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.mapError(
          (error) =>
            new ProviderDriverError({
              driver: agent.driver,
              instanceId: input.instanceId,
              detail: error.detail,
              cause: error,
            }),
        ),
      );
    const toggleWallet = (on: boolean) =>
      onPlatform(ZharfPlatform.setWalletAfterPlan(signIn.platform, key, on)).pipe(
        Effect.andThen(refreshBalances),
        Effect.as("reset" as const),
      );
    const topUpStatus = (paymentId: string) =>
      onPlatform(ZharfPlatform.topUpStatus(signIn.platform, key, paymentId)).pipe(
        Effect.tap((payment) => (payment.state === "paid" ? refreshBalances : Effect.void)),
      );
    // The app may be closed while the user is at the bank: the balance is read once they have paid.
    const followPayment = (paymentId: string) =>
      topUpStatus(paymentId).pipe(
        Effect.orElseSucceed(() => null),
        Effect.repeat({
          schedule: Schedule.spaced(PAYMENT_CHECK),
          until: (payment) => payment !== null && payment.state !== "open",
        }),
        Effect.timeout(PAYMENT_WAIT),
        Effect.ignore,
      );
    const zharfTopUp: NonNullable<ProviderInstance["zharfTopUp"]> = {
      offer: onPlatform(ZharfPlatform.topUpOffer(signIn.platform, key)),
      start: (zharf, bonus) =>
        onPlatform(ZharfPlatform.startTopUp(signIn.platform, key, zharf, bonus)).pipe(
          Effect.tap(({ payment }) => followPayment(payment.id).pipe(Effect.forkIn(scope))),
        ),
      status: topUpStatus,
    };
    const patch = <S extends ServerProvider>(snapshot: S) =>
      SubscriptionRef.get(state).pipe(
        Effect.map((current) => withZharfAuth(signedIn, signIn.platform, current)(snapshot)),
      );
    const { snapshot, orchestrationAdapter } = instance;
    const auth = signIn.auth(input.instanceId);
    const patched: ProviderInstance = {
      ...instance,
      ...(auth ? { auth } : {}),
      snapshot: {
        ...snapshot,
        getSnapshot: snapshot.getSnapshot.pipe(Effect.flatMap(patch)),
        refresh: (signedIn ? check : Effect.void).pipe(
          Effect.andThen(snapshot.refresh),
          Effect.flatMap(patch),
        ),
        // A new balance is a change of the snapshot too; ends with the agent's own stream.
        streamChanges: snapshot.streamChanges.pipe(
          Stream.merge(
            SubscriptionRef.changes(state).pipe(
              Stream.drop(1),
              Stream.mapEffect(() => snapshot.getSnapshot),
            ),
            { haltStrategy: "left" },
          ),
          Stream.mapEffect(patch),
        ),
      },
      ...(instance.snapshotForCwd
        ? {
            snapshotForCwd: (cwd: string) =>
              instance.snapshotForCwd!(cwd).pipe(Effect.flatMap(patch)),
          }
        : {}),
      orchestrationAdapter: {
        ...orchestrationAdapter,
        openSession: (session) =>
          orchestrationAdapter
            .openSession(session)
            .pipe(Effect.map((runtime) => reviseRefusals(runtime, revise, afterTurn))),
      },
      // A Zharf agent banks no reset credits; the request carries «ادامه با کیف پول» instead.
      consumeResetCredit: (creditId) =>
        creditId === ZHARF_WALLET_ON_CREDIT_ID || creditId === ZHARF_WALLET_OFF_CREDIT_ID
          ? toggleWallet(creditId === ZHARF_WALLET_ON_CREDIT_ID)
          : Effect.succeed("noCredit" as const),
      ...(signedIn ? { zharfTopUp } : {}),
    };
    return patched;
  }),
});
