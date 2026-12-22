/**
 * Topping up a Zharf wallet from inside the app: the amounts, the payment at the bank and how it
 * ended (docs/zharf-code.md in zharf-platform, `/v1/topup`). Money is whole Toman, VAT included.
 */
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const ZharfTopUpAmount = Schema.Struct({
  /** What the wallet receives, in ZHARF, before any bonus. */
  zharf: Schema.Number,
  totalToman: Schema.Number,
  /** Zero when no bonus is offered for this amount. */
  bonusZharf: Schema.Number,
});
export type ZharfTopUpAmount = typeof ZharfTopUpAmount.Type;

export const ZharfTopUpOffer = Schema.Struct({
  /** False while the platform takes no payments. */
  open: Schema.Boolean,
  minZharf: Schema.Number,
  maxZharf: Schema.Number,
  /** What one ZHARF costs in Toman, before VAT. */
  zharfToman: Schema.Number,
  /** VAT in hundredths of a percent: 1000 is 10%. */
  vatBp: Schema.Number,
  amounts: Schema.Array(ZharfTopUpAmount),
  walletUrl: Schema.String,
});
export type ZharfTopUpOffer = typeof ZharfTopUpOffer.Type;

export const ZharfTopUpOfferInput = Schema.Struct({ instanceId: ProviderInstanceId });
export type ZharfTopUpOfferInput = typeof ZharfTopUpOfferInput.Type;

export const ZharfTopUpStartInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  zharf: Schema.Number,
  /** Take the bonus the amount was shown with; refused, not dropped, when it is gone. */
  bonus: Schema.Boolean,
});
export type ZharfTopUpStartInput = typeof ZharfTopUpStartInput.Type;

export const ZharfTopUpStatusInput = Schema.Struct({
  instanceId: ProviderInstanceId,
  paymentId: TrimmedNonEmptyString,
});
export type ZharfTopUpStatusInput = typeof ZharfTopUpStatusInput.Type;

export const ZharfTopUpPayment = Schema.Struct({
  id: TrimmedNonEmptyString,
  zharf: Schema.Number,
  bonusZharf: Schema.Number,
  totalToman: Schema.Number,
  /** `open` until the bank answers; the platform's own finer states mean the same to a reader. */
  state: Schema.Literals(["open", "paid", "cancelled", "failed", "expired"]),
});
export type ZharfTopUpPayment = typeof ZharfTopUpPayment.Type;

export const ZharfTopUpStarted = Schema.Struct({
  payment: ZharfTopUpPayment,
  /** The bank's page, opened in the user's browser. */
  payUrl: Schema.String,
});
export type ZharfTopUpStarted = typeof ZharfTopUpStarted.Type;
