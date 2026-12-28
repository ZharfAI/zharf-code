import type { ZharfTopUpAmount, ZharfTopUpOffer } from "@t3tools/contracts/zharf";

/** A whole amount as people type one: Persian or Arabic digits, with or without separators. */
export function wholeAmount(text: string): number | null {
  const latin = text
    .trim()
    .replace(/[۰-۹]/gu, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\s,٬،]/gu, "");
  return /^\d{1,9}$/u.test(latin) ? Number(latin) : null;
}

/** What an amount costs, priced as the platform does; null outside what may be bought. */
export function topUpChoice(offer: ZharfTopUpOffer, zharf: number | null): ZharfTopUpAmount | null {
  if (zharf === null || zharf < offer.minZharf || zharf > offer.maxZharf) return null;
  const listed = offer.amounts.find((amount) => amount.zharf === zharf);
  if (listed) return listed;
  const toman = zharf * offer.zharfToman;
  return {
    zharf,
    totalToman: toman + Math.round((toman * offer.vatBp) / 10_000),
    bonusZharf: 0,
  };
}
