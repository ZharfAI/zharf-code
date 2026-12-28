/**
 * platform.zharf.ai as Zharf Code uses it: the device sign-in that yields an API key, and the
 * model list the Zharf agents offer. The platform's own docs: docs/zharf-code.md in zharf-platform.
 */
import type { ZharfTopUpOffer, ZharfTopUpPayment } from "@t3tools/contracts/zharf";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import packageJson from "../../package.json" with { type: "json" };

const ZHARF_PLATFORM_URL = "https://platform.zharf.ai";

/** The platform to use: ZHARF_CODE_PLATFORM_URL (a local platform, in development) or production. */
export const platformUrl = (environment: NodeJS.ProcessEnv): string =>
  (environment.ZHARF_CODE_PLATFORM_URL?.trim() || ZHARF_PLATFORM_URL).replace(/\/+$/, "");

export class ZharfPlatformError extends Schema.TaggedError<ZharfPlatformError>()(
  "ZharfPlatformError",
  {
    /** Safe to show: the platform's own message, or ours. Never key material. */
    detail: Schema.String,
    /** Why, as a short code for ZharfReports. */
    code: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const DeviceStart = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
  verification_uri_complete: Schema.optional(Schema.String),
  interval: Schema.Number,
  expires_in: Schema.Number,
});
export type DeviceStart = typeof DeviceStart.Type;

const PlatformFailure = Schema.Struct({
  error: Schema.optional(
    Schema.Union([Schema.String, Schema.Struct({ message: Schema.optional(Schema.String) })]),
  ),
  message: Schema.optional(Schema.String),
});

const DeviceToken = Schema.Struct({ api_key: Schema.String });

const failureDetail = (response: HttpClientResponse.HttpClientResponse, fallback: string) =>
  HttpClientResponse.schemaBodyJson(PlatformFailure)(response).pipe(
    Effect.map((body) =>
      typeof body.error === "object"
        ? (body.error.message ?? body.message ?? fallback)
        : (body.message ?? fallback),
    ),
    Effect.orElseSucceed(() => fallback),
  );

const unreachable = (cause: unknown) =>
  new ZharfPlatformError({
    detail: "Could not reach platform.zharf.ai. Check the connection and try again.",
    code: "unreachable",
    cause,
  });

/** Names this app and its version to the platform, so a refused call can be told from its source. */
const USER_AGENT = `zharf-code/${packageJson.version}`;
export const named = HttpClientRequest.setHeader("user-agent", USER_AGENT);

/**
 * Sends a request, and sends it again while no reply comes back: a connection that took longer
 * than the HTTP stack's 10 seconds to open (a busy computer, a slow link) or one that dropped.
 * A reply, whatever its status, is final. Three tries in all, one and then two seconds apart.
 */
const send = Effect.fn("ZharfPlatform.send")(function* (
  request: HttpClientRequest.HttpClientRequest,
  timeout: Duration.Input,
) {
  const client = yield* HttpClient.HttpClient;
  return yield* client
    .execute(named(request))
    .pipe(
      Effect.timeout(timeout),
      Effect.retry({ times: 2, schedule: Schedule.exponential("1 second") }),
      Effect.mapError(unreachable),
    );
});

/** Starts a device sign-in. The user approves it at `verification_uri_complete` in a browser. */
export const startDevice = Effect.fn("ZharfPlatform.startDevice")(function* (
  baseUrl: string,
  clientName: string,
) {
  // A start sent again after a lost reply only leaves an unused code behind, which expires.
  const response = yield* send(
    HttpClientRequest.post(`${baseUrl}/api/cli/device`).pipe(
      HttpClientRequest.bodyJsonUnsafe({ client_name: clientName, client: "zharf-code" }),
    ),
    "20 seconds",
  );
  if (response.status === 429) {
    return yield* new ZharfPlatformError({
      detail: "Too many sign-in attempts from this network. Wait a while and try again.",
      code: "rate_limited",
    });
  }
  if (response.status < 200 || response.status >= 300) {
    return yield* new ZharfPlatformError({
      detail: yield* failureDetail(
        response,
        `The platform refused the sign-in (${response.status}).`,
      ),
    });
  }
  return yield* HttpClientResponse.schemaBodyJson(DeviceStart)(response).pipe(
    Effect.mapError(
      (cause) =>
        new ZharfPlatformError({ detail: "The platform sent an unexpected reply.", cause }),
    ),
  );
});

/**
 * Polls until the user approves or refuses the sign-in, then returns the new API key.
 * The platform answers 428 while it waits, 403 when refused and 410 when expired or used.
 */
export const awaitDeviceKey = Effect.fn("ZharfPlatform.awaitDeviceKey")(function* (
  baseUrl: string,
  device: DeviceStart,
) {
  const client = yield* HttpClient.HttpClient;
  const interval = Duration.seconds(Math.max(1, device.interval));
  while (true) {
    yield* Effect.sleep(interval);
    const response = yield* client
      .execute(
        HttpClientRequest.post(`${baseUrl}/api/cli/token`).pipe(
          named,
          HttpClientRequest.bodyJsonUnsafe({ device_code: device.device_code }),
        ),
      )
      .pipe(
        Effect.timeout("20 seconds"),
        // A dropped request while waiting is retried on the next tick.
        Effect.orElseSucceed(() => undefined),
      );
    if (response === undefined || response.status === 428 || response.status >= 500) continue;
    if (response.status === 403) {
      return yield* new ZharfPlatformError({
        detail: "The sign-in was refused on the platform.",
        code: "refused",
      });
    }
    if (response.status === 410) {
      return yield* new ZharfPlatformError({
        detail: "The sign-in code expired or was already used. Sign in again.",
        code: "expired",
      });
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* new ZharfPlatformError({
        detail: yield* failureDetail(
          response,
          `The platform refused the sign-in (${response.status}).`,
        ),
      });
    }
    const body = yield* HttpClientResponse.schemaBodyJson(DeviceToken)(response).pipe(
      Effect.mapError(
        (cause) =>
          new ZharfPlatformError({ detail: "The platform sent an unexpected reply.", cause }),
      ),
    );
    return body.api_key;
  }
});

const PlatformModel = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  owned_by: Schema.optional(Schema.String),
  output_modalities: Schema.optional(Schema.Array(Schema.String)),
  supported_parameters: Schema.optional(Schema.Array(Schema.String)),
});
const PlatformModels = Schema.Struct({ data: Schema.Array(PlatformModel) });
export type PlatformModel = typeof PlatformModel.Type;

/** A model an agent can code with: it answers in text and calls tools. */
const isCodingModel = (model: PlatformModel): boolean =>
  model.output_modalities?.length === 1 &&
  model.output_modalities[0] === "text" &&
  (model.supported_parameters?.includes("tools") ?? false);

/** The platform's coding models, in the platform's order. The list is public. */
export const codingModels = Effect.fn("ZharfPlatform.codingModels")(function* (baseUrl: string) {
  const response = yield* send(HttpClientRequest.get(`${baseUrl}/v1/models`), "30 seconds");
  const body = yield* HttpClientResponse.filterStatusOk(response).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(PlatformModels)),
    Effect.mapError(
      (cause) => new ZharfPlatformError({ detail: "Could not read the platform's models.", cause }),
    ),
  );
  return body.data.filter(isCodingModel);
});

/**
 * The live plan as a key sees it. Kinds and tiers are plain strings, so a new one the platform
 * adds never fails the whole read, which also tells the app whether the key still works.
 */
const Plan = Schema.Struct({
  id: Schema.String,
  /** The plan's name, in Persian (پلاس). */
  name: Schema.String,
  /** paid, student, trial or grant. */
  kind: Schema.String,
  /** Whether this key's calls spend the plan: false for a key made by hand. */
  covers_key: Schema.Boolean,
  /** The model tiers it pays for; GET /api/plans names each model's tier. */
  tiers: Schema.Array(Schema.String),
  allowance: Schema.String,
  spent: Schema.String,
  left: Schema.String,
  starts_at: Schema.String,
  ends_at: Schema.String,
  /** A trial's day, in Tehran; null on a paid plan. */
  today: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ limit: Schema.String, spent: Schema.String, left: Schema.String }),
    ),
  ),
});
export type ZharfPlan = typeof Plan.Type;

/** An older platform sends neither `plan` nor `wallet_after_plan` nor `key.client`. */
const Balance = Schema.Struct({
  currency: Schema.String,
  /** What the key can spend now, as a decimal string of ZHARF. */
  available: Schema.String,
  /** The account's whole balance; null for a key with a spending limit. */
  balance: Schema.NullOr(Schema.String),
  key: Schema.Struct({
    spent: Schema.String,
    spend_limit: Schema.NullOr(Schema.String),
    /** The program a sign-in made the key for (`zharf-code`, `cli`); null for one made by hand. */
    client: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  /** Null without a live plan, and for a key with a spending limit. */
  plan: Schema.optional(Schema.NullOr(Plan)),
  /** «ادامه با کیف پول»: the wallet pays what the plan cannot. Null for a key with a limit. */
  wallet_after_plan: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
export type ZharfBalance = typeof Balance.Type;

/** What the key may still spend (GET /v1/balance), or null when the platform no longer knows it. */
export const balance = Effect.fn("ZharfPlatform.balance")(function* (baseUrl: string, key: string) {
  const response = yield* send(
    HttpClientRequest.get(`${baseUrl}/v1/balance`).pipe(HttpClientRequest.bearerToken(key)),
    "20 seconds",
  );
  // 401: unknown or revoked key; 403: a suspended account. Both need a new sign-in or support.
  if (response.status === 401 || response.status === 403) return null;
  return yield* HttpClientResponse.filterStatusOk(response).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Balance)),
    Effect.mapError(
      (cause) => new ZharfPlatformError({ detail: "Could not read the Zharf balance.", cause }),
    ),
  );
});

/**
 * Turns «ادامه با کیف پول» on or off (PUT /v1/plan/tools). Only a key a sign-in made may: the
 * platform refuses one made by hand (403 not_tool_key) in words fit to show.
 */
export const setWalletAfterPlan = Effect.fn("ZharfPlatform.setWalletAfterPlan")(function* (
  baseUrl: string,
  key: string,
  on: boolean,
) {
  // Sending the same switch twice after a lost reply leaves it as asked.
  const response = yield* send(
    HttpClientRequest.put(`${baseUrl}/v1/plan/tools`).pipe(
      HttpClientRequest.bearerToken(key),
      HttpClientRequest.bodyJsonUnsafe({ wallet_after_plan: on }),
    ),
    "20 seconds",
  );
  if (response.status < 200 || response.status >= 300) {
    return yield* new ZharfPlatformError({
      detail: yield* failureDetail(
        response,
        `The platform did not change the setting (${response.status}).`,
      ),
    });
  }
});

const PlanModels = Schema.Struct({
  on: Schema.Boolean,
  models: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

/** Each model's plan tier (GET /api/plans, public); a model left out is on no plan. */
export const planModels = Effect.fn("ZharfPlatform.planModels")(function* (baseUrl: string) {
  const response = yield* send(HttpClientRequest.get(`${baseUrl}/api/plans`), "20 seconds");
  const body = yield* HttpClientResponse.filterStatusOk(response).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(PlanModels)),
    Effect.mapError(
      (cause) => new ZharfPlatformError({ detail: "Could not read the Zharf plans.", cause }),
    ),
  );
  return body.models ?? {};
});

const unexpected = (cause: unknown) =>
  new ZharfPlatformError({ detail: "The platform sent an unexpected reply.", cause });

/** Reads a reply the platform accepted, or fails with the platform's own words. */
const accepted = <A, R>(
  response: HttpClientResponse.HttpClientResponse,
  body: Schema.Codec<A, unknown, R>,
  refused: string,
) =>
  response.status >= 200 && response.status < 300
    ? HttpClientResponse.schemaBodyJson(body)(response).pipe(Effect.mapError(unexpected))
    : failureDetail(response, `${refused} (${response.status}).`).pipe(
        Effect.flatMap((detail) => Effect.fail(new ZharfPlatformError({ detail }))),
      );

const TopUpOffer = Schema.Struct({
  open: Schema.Boolean,
  min_zharf: Schema.Number,
  max_zharf: Schema.Number,
  zharf_toman: Schema.Number,
  vat_bp: Schema.Number,
  amounts: Schema.Array(
    Schema.Struct({
      zharf: Schema.Number,
      total_toman: Schema.Number,
      bonus_zharf: Schema.Number,
    }),
  ),
  wallet_url: Schema.String,
});

/** What may be bought and for how much (GET /v1/topup), for a key a sign-in made. */
export const topUpOffer = Effect.fn("ZharfPlatform.topUpOffer")(function* (
  baseUrl: string,
  key: string,
) {
  const response = yield* send(
    HttpClientRequest.get(`${baseUrl}/v1/topup`).pipe(HttpClientRequest.bearerToken(key)),
    "20 seconds",
  );
  const offer = yield* accepted(response, TopUpOffer, "The platform did not give its prices");
  return {
    open: offer.open,
    minZharf: offer.min_zharf,
    maxZharf: offer.max_zharf,
    zharfToman: offer.zharf_toman,
    vatBp: offer.vat_bp,
    amounts: offer.amounts.map((amount) => ({
      zharf: amount.zharf,
      totalToman: amount.total_toman,
      bonusZharf: amount.bonus_zharf,
    })),
    walletUrl: offer.wallet_url,
  } satisfies ZharfTopUpOffer;
});

const Payment = Schema.Struct({
  id: Schema.String,
  zharf: Schema.Number,
  bonus_zharf: Schema.NullOr(Schema.Number),
  total_toman: Schema.Number,
  status: Schema.String,
});

const ENDED = new Set(["paid", "cancelled", "failed", "expired"]);

const paymentOf = (payment: typeof Payment.Type): ZharfTopUpPayment => ({
  id: payment.id,
  zharf: payment.zharf,
  bonusZharf: payment.bonus_zharf ?? 0,
  totalToman: payment.total_toman,
  // created, redirected and verifying: the bank has not answered yet.
  state: ENDED.has(payment.status) ? (payment.status as ZharfTopUpPayment["state"]) : "open",
});

/**
 * Starts a payment (POST /v1/topup) and gives the bank page's address. Sent once: every start is a
 * payment, so after a lost reply the user presses the button again and the unused one expires.
 */
export const startTopUp = Effect.fn("ZharfPlatform.startTopUp")(function* (
  baseUrl: string,
  key: string,
  zharf: number,
  bonus: boolean,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client
    .execute(
      HttpClientRequest.post(`${baseUrl}/v1/topup`).pipe(
        named,
        HttpClientRequest.bearerToken(key),
        HttpClientRequest.bodyJsonUnsafe({ zharf, bonus }),
      ),
    )
    .pipe(Effect.timeout("45 seconds"), Effect.mapError(unreachable));
  const started = yield* accepted(
    response,
    Schema.Struct({ payment: Payment, redirect_url: Schema.String }),
    "The platform did not start the payment",
  );
  return { payment: paymentOf(started.payment), payUrl: started.redirect_url };
});

/** How a payment stands (GET /v1/topup/:id). */
export const topUpStatus = Effect.fn("ZharfPlatform.topUpStatus")(function* (
  baseUrl: string,
  key: string,
  paymentId: string,
) {
  const response = yield* send(
    HttpClientRequest.get(`${baseUrl}/v1/topup/${encodeURIComponent(paymentId)}`).pipe(
      HttpClientRequest.bearerToken(key),
    ),
    "20 seconds",
  );
  const { payment } = yield* accepted(
    response,
    Schema.Struct({ payment: Payment }),
    "The platform did not say how the payment stands",
  );
  return paymentOf(payment);
});
