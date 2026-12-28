import type { ZharfTopUpOffer } from "@t3tools/contracts/zharf";
import { describe, expect, it } from "vite-plus/test";

import { topUpChoice, wholeAmount } from "./zharfTopUpAmount";

const offer: ZharfTopUpOffer = {
  open: true,
  minZharf: 100,
  maxZharf: 20_000,
  zharfToman: 1_000,
  vatBp: 1_000,
  amounts: [{ zharf: 500, totalToman: 550_000, bonusZharf: 25 }],
  walletUrl: "https://platform.zharf.ai/wallet",
};

describe("wholeAmount", () => {
  it.each([
    ["1500", 1_500],
    [" ۱٬۵۰۰ ", 1_500],
    ["١٥٠٠", 1_500],
    ["1,500", 1_500],
    ["12.5", null],
    ["-5", null],
    ["", null],
  ])("reads %j as %j", (text, amount) => {
    expect(wholeAmount(text)).toBe(amount);
  });
});

describe("topUpChoice", () => {
  it("keeps the platform's own price and bonus for a listed amount", () => {
    expect(topUpChoice(offer, 500)).toEqual(offer.amounts[0]);
  });

  it("adds VAT to any other amount", () => {
    expect(topUpChoice(offer, 333)).toEqual({ zharf: 333, totalToman: 366_300, bonusZharf: 0 });
  });

  it("offers nothing outside the limits", () => {
    expect(topUpChoice(offer, 99)).toBeNull();
    expect(topUpChoice(offer, 20_001)).toBeNull();
    expect(topUpChoice(offer, null)).toBeNull();
  });
});
